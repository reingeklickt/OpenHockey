import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import de from "../../../packages/shared/messages/de.json" with { type: "json" };
import en from "../../../packages/shared/messages/en.json" with { type: "json" };
import { breakStorage, healStorage, login, users } from "../helpers";

/**
 * #426 zu #328 und #383: Der Server hat bestätigt, aber das Gerät kann seine Liste nicht aufräumen, nicht lesen oder nichts verwerfen;
 * und dasselbe Live-Ereignis in zwei Fenstern. Gegen die echte API, jede Eingabe wirkt genau einmal.
 */
type Texts = typeof de;
const english = en as Texts;
const RESULTS = "**/api/test-days/*/results/**", EVENTS = "**/api/games/*/events/*";
const teamOf = async (page: Page): Promise<string> => (await (await page.request.get("/api/me")).json()).teams.find((t: { name: string }) => t.name === "U11 A").id;
const reject = (page: Page) => page.context().route(/\/api\/(test-days\/[^/]+\/results|games\/[^/]+\/events)\/./, (r) => r.fulfill({ status: 400, json: { message: "Abgelehnt" } }), { times: 1 });
/** Zählt, was an Schreibvorgängen wirklich an den Server geht. */
function writes(page: Page, pattern: RegExp) {
  const seen: string[] = [];
  page.on("request", (r) => { if (pattern.test(r.url()) && r.method() !== "GET") seen.push(r.method()); });
  return seen;
}

test.describe("Testtag: Gerät streikt nach der Bestätigung", () => {
  let id: string;
  const field = (page: Page) => page.getByLabel("Versuch 1", { exact: true });
  const status = (page: Page) => page.getByRole("status").filter({ hasText: /gesendet|gespeichert|wartet|Netz/ });
  const enter = async (page: Page, v: string) => { await field(page).fill(v); await field(page).press("Tab"); };
  const server = async (page: Page) => (await (await page.request.get(`/api/test-days/${id}`)).json()).results.map((r: { value: number; revision: number }) => [r.value, r.revision]);

  test.beforeEach(async ({ page }) => {
    await login(page, users.coach);
    ({ id } = await (await page.request.post("/api/test-days", { data: { teamId: await teamOf(page), name: "E2E Warteschlange", heldOn: "2026-08-05", metricKeys: ["test_broad_jump"] } })).json());
    await page.goto(`/tests/${id}/erfassen`);
    await expect(status(page)).toContainText("Alles gesendet");
  });
  test.afterEach(async ({ page }) => { expect((await page.request.delete(`/api/test-days/${id}`)).ok()).toBe(true); });

  test("Aufräumen scheitert, neu laden, korrigieren (#328)", async ({ page }) => {
    const sent = writes(page, /\/results\//);
    await breakStorage(page, ["delete"]);
    await enter(page, "150");
    await expect(page.getByText(de.leistungstests.erfassen.aufraeumenGingNicht)).toBeVisible();
    await expect(page.getByText("Ohne Netz")).toHaveCount(0);
    expect(await server(page)).toEqual([[150, 1]]);
    await page.reload();
    await expect.poll(() => sent).toEqual(["PUT", "PUT"]); // das Gerät sendet noch einmal, der Server ändert nichts
    await expect(status(page)).toContainText("Alles gesendet");
    await expect(field(page)).toHaveValue("150");
    expect(await server(page)).toEqual([[150, 1]]);
    await enter(page, "155");
    await expect.poll(() => server(page)).toEqual([[155, 2]]);
    await expect(status(page)).toContainText("Alles gesendet");
  });

  test("Englisch: eine alte Ablehnung verwerfen lässt den neuen Wert des anderen Fensters stehen (#383)", async ({ page: a, context }) => {
    const m = english.leistungstests.erfassen, attempt = (p: Page) => p.getByLabel("Attempt 1", { exact: true });
    try {
      expect((await a.request.patch("/api/me/settings", { data: { locale: "en" } })).ok()).toBe(true);
      await a.reload();
      await expect(a.getByText(m.allesGesendet)).toBeVisible();
      await reject(a);
      await attempt(a).fill("150");
      await attempt(a).press("Tab");
      const discard = a.getByRole("button", { name: m.verwerfenUndNeuLaden });
      await expect(discard).toBeVisible();
      const b = await context.newPage();
      await b.goto(`/tests/${id}/erfassen`);
      await expect(b.getByRole("button", { name: m.verwerfenUndNeuLaden })).toBeVisible(); // die Ablehnung steht auch hier
      await context.route(RESULTS, (r) => r.abort());
      await attempt(b).fill("151");
      await attempt(b).press("Tab");
      await expect(b.getByText(/waiting/).first()).toBeVisible();
      await discard.click();
      await expect(a.getByText(m.inzwischenGeaendert.replace("{v1}: ", ""))).toBeVisible();
      await context.unroute(RESULTS);
      await b.reload();
      await expect.poll(() => server(a), { timeout: 15_000 }).toEqual([[151, 1]]);
      for (const p of [a, b]) await expect(attempt(p)).toHaveValue("151", { timeout: 15_000 });
      await a.reload();
      await expect(attempt(a)).toHaveValue("151");
      expect(await server(a)).toEqual([[151, 1]]);
    } finally { await a.request.patch("/api/me/settings", { data: { locale: "de" } }); }
  });

  test("Lesen gesperrt und Verwerfen gestört, mit Erholung (#328)", async ({ page }) => {
    await reject(page);
    await enter(page, "150");
    const discard = page.getByRole("button", { name: "Verwerfen und neu laden" });
    await expect(discard).toBeVisible();
    await breakStorage(page, ["delete"]);
    await discard.click();
    await expect(page.getByText(de.leistungstests.erfassen.verwerfenGingNicht)).toBeVisible();
    await healStorage(page);
    await discard.click();
    await expect(discard).toHaveCount(0);
    await expect(field(page)).toHaveValue("");
    expect(await server(page)).toEqual([]);

    await breakStorage(page, ["getAll"]);
    await enter(page, "151");
    await expect(page.getByText(de.leistungstests.erfassen.warteschlangeNichtLesbar)).toBeVisible();
    await expect(page.getByText("Alles gesendet")).toHaveCount(0);
    await healStorage(page);
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(status(page)).toContainText("Alles gesendet");
    await expect.poll(() => server(page)).toEqual([[151, 1]]);
  });
});

test.describe("Live-Spiel: Warteschlange", () => {
  let gameId: string, eventId: string;
  const board = (page: Page, score: string, m = de) => page.getByLabel(m.spiele.ereignisse.spielstand2.replace("{v1}", score), { exact: true });
  const idle = (page: Page, m = de) => page.getByText(m.spiele.live.allesGesendet);
  const server = async (page: Page) => (await (await page.request.get(`/api/games/${gameId}/events`)).json()).events
    .map((e: { revision: number; players: { role: string }[] }) => [e.revision, e.players.filter((p) => p.role === "scorer").length]);
  const goal = async (page: Page, m = de) => {
    await page.getByRole("button", { name: m.spiele.live.torFuerUns, exact: true }).click();
    await page.getByRole("form").getByRole("button", { name: m.spiele.ereignisse.speichern }).click();
  };
  /** Torschützen nachtragen oder nur unverändert speichern; `button` öffnet das Formular. */
  const edit = async (page: Page, button: string | RegExp, scorer?: string, m = de) => {
    await page.getByRole("button", { name: button }).click();
    if (scorer) await page.getByRole("form").getByLabel(m.spiele.ereignisse.torschuetze).selectOption({ label: scorer });
    await page.getByRole("form").getByRole("button", { name: /speichern|save/i }).click();
  };

  test.beforeEach(async ({ page }) => {
    await login(page, users.coach);
    const teamId = await teamOf(page), at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    expect((await page.request.post(`/api/teams/${teamId}/events`, { data: { type: "game", startsAt: at(-1), endsAt: at(1), location: "Halle Warteschlange" } })).ok()).toBe(true);
    eventId = (await (await page.request.get(`/api/teams/${teamId}/events`)).json()).find((e: { location: string }) => e.location === "Halle Warteschlange").id;
    gameId = (await (await page.request.post(`/api/events/${eventId}/games`, { data: { opponent: "EC Schlange" } })).json()).id;
    expect((await page.request.post(`/api/games/${gameId}/status`, { data: { status: "live" } })).ok()).toBe(true);
  });
  test.afterEach(async ({ page }) => {
    await page.request.patch("/api/me/settings", { data: { locale: "de" } });
    const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e" });
    await db.connect();
    await db.query("delete from events where id = $1", [eventId]);
    await db.end();
  });

  test("Aufräumen scheitert, neu laden, korrigieren: ein Tor bleibt ein Tor (#328)", async ({ page }) => {
    const sent = writes(page, /\/games\/[^/]+\/events\//);
    await page.goto(`/spiele/${gameId}/live`);
    await expect(idle(page)).toBeVisible();
    await breakStorage(page, ["delete"]);
    await goal(page);
    await expect(page.getByText(de.spiele.live.aufraeumenGingNicht)).toBeVisible();
    await expect(page.getByText("Ohne Netz")).toHaveCount(0);
    await expect(board(page, "1:0")).toBeVisible();
    await page.reload();
    await expect.poll(() => sent).toEqual(["PUT", "PUT"]);
    await expect(idle(page)).toBeVisible();
    await expect(board(page, "1:0")).toBeVisible();
    expect(await server(page)).toEqual([[1, 0]]);
    await edit(page, /^Tor.* bearbeiten/, "Carla Test");
    await expect.poll(() => server(page)).toEqual([[2, 1]]);
    await expect(idle(page)).toBeVisible();
    await expect(board(page, "1:0")).toBeVisible();
  });

  for (const [name, m, scorer] of [["gleicher Inhalt, deutsch", de, undefined], ["geänderter Inhalt, englisch", english, "Carla Test"]] as [string, Texts, string | undefined][]) {
    test(`Alte Ablehnung verwerfen lässt die Fassung des anderen Fensters stehen: ${name} (#383)`, async ({ page: a, context }) => {
      if (m !== de) expect((await a.request.patch("/api/me/settings", { data: { locale: "en" } })).ok()).toBe(true);
      const t = m.spiele.live, b = await context.newPage();
      await a.goto(`/spiele/${gameId}/live`);
      await expect(idle(a, m)).toBeVisible();
      await reject(a);
      await goal(a, m);
      const discard = a.getByRole("button", { name: t.verwerfen, exact: true });
      await expect(discard).toBeVisible();
      await b.goto(`/spiele/${gameId}/live`);
      await context.route(EVENTS, (r) => r.abort());
      await edit(b, t.korrigieren, scorer, m);
      await expect(b.getByText(/wartet|waiting/).first()).toBeVisible();
      await discard.click();
      await expect(a.getByText(t.inzwischenGeaendert)).toBeVisible();
      expect(await server(a)).toEqual([]);
      await context.unroute(EVENTS);
      await b.reload();
      for (const p of [a, b]) {
        await expect(idle(p, m)).toBeVisible({ timeout: 15_000 });
        await expect(board(p, "1:0", m)).toBeVisible({ timeout: 15_000 });
      }
      expect(await server(a)).toEqual([[1, scorer ? 1 : 0]]);
      await a.reload();
      await expect(board(a, "1:0", m)).toBeVisible();
      expect(await server(a)).toEqual([[1, scorer ? 1 : 0]]);
    });
  }

  test("Unveränderte Ablehnung bleibt verwerfbar, auch nach gestörtem Speicher (#328, #383)", async ({ page }) => {
    await page.goto(`/spiele/${gameId}/live`);
    await expect(idle(page)).toBeVisible();
    await reject(page);
    await goal(page);
    const discard = page.getByRole("button", { name: "Verwerfen", exact: true });
    await breakStorage(page, ["delete"]);
    await discard.click();
    await expect(page.getByText(de.spiele.live.verwerfenGingNicht)).toBeVisible();
    await expect(idle(page)).toHaveCount(0);
    await healStorage(page);
    await discard.click();
    await expect(idle(page)).toBeVisible();
    await expect(board(page, "0:0")).toBeVisible();
    expect(await server(page)).toEqual([]);

    await breakStorage(page, ["getAll"]);
    await goal(page);
    await expect(page.getByText(de.spiele.live.warteschlangeNichtLesbar)).toBeVisible();
    await expect(idle(page)).toHaveCount(0);
    await healStorage(page);
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(idle(page)).toBeVisible();
    await expect(board(page, "1:0")).toBeVisible();
    await expect.poll(() => server(page)).toEqual([[1, 0]]);
  });
});
