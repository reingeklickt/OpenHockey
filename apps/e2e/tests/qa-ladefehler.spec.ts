import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { forgetSession, login, users } from "../helpers";

/** Funde aus /qa vom 24.12.2026: Ladefehler ohne Ausweg, falsche Statusmeldungen, Kalender und Eiszeiten. */
const dbUrl = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
const DAY = "E2E Ladefehler";
const broken = { status: 503, contentType: "application/json", body: "{}" };
const failed = "Da ist etwas schiefgelaufen. Bitte später erneut versuchen.";
const offline = "Keine Verbindung. Bitte prüfe das Internet und versuche es erneut.";

async function sql(query: string, values: unknown[]) {
  const c = new pg.Client({ connectionString: dbUrl });
  await c.connect();
  try { return (await c.query(query, values)).rows; } finally { await c.end(); }
}

async function coachTeam(page: Page) {
  const me = await (await page.request.get("/api/me")).json();
  return { clubId: me.activeClubId as string, teamId: me.teams.find((t: { canCreateEvents: boolean; archived: boolean }) => t.canCreateEvents && !t.archived).id as string };
}

/** Meldung mit Ausweg statt der Ladeanzeige; „Erneut versuchen“ lädt nach. */
async function retry(page: Page, message: string) {
  await expect(page.getByRole("main").getByText(message)).toBeVisible();
  await expect(page.getByRole("main").locator("[aria-busy=true]")).toHaveCount(0);
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("main").getByText(message)).toHaveCount(0);
}

test.describe.serial("QA Ladefehler (24.12.)", () => {
  let teamId = "", eventId = "", gameId = "", dayId = "";

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, users.coach);
    const team = await coachTeam(page);
    const clubId = team.clubId;
    teamId = team.teamId;
    const headers = { origin: new URL(page.url()).origin, "x-club-id": clubId };
    const post = async (path: string, data: object) => {
      const r = await page.request.post(`/api${path}`, { headers, data });
      expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
      return r.json();
    };
    await post(`/teams/${teamId}/events`, { type: "game", startsAt: "2027-04-10T10:00:00Z", endsAt: "2027-04-10T12:00:00Z", location: DAY });
    eventId = (await sql("select id from events where location = $1", [DAY]))[0].id;
    await post(`/events/${eventId}/games`, { opponent: "SC Ladefehler" });
    gameId = (await sql("select id from games where event_id = $1", [eventId]))[0].id;
    dayId = (await post("/test-days", { teamId, name: DAY, heldOn: "2026-11-20", metricKeys: ["test_broad_jump"] })).id;
    await page.close();
  });

  test.afterAll(async () => {
    await sql("delete from test_days where name = $1", [DAY]);
    await sql("delete from events where location = $1", [DAY]);
  });

  test("Testkatalog, Richtwerte und Testtage: Meldung statt Ladeanzeige, „Erneut versuchen“ lädt nach (#205, #206)", async ({ page }) => {
    await login(page, users.coach);
    for (const path of ["/tests", "/tests/richtwerte"]) {
      await page.route("**/api/tests/catalog", (r) => r.fulfill(broken), { times: 1 });
      await page.goto(path);
      await retry(page, failed);
      await expect(page.getByText("Standweitsprung").first()).toBeVisible();
    }
    await page.route("**/api/teams/*/test-days", (r) => r.fulfill(broken), { times: 1 });
    await page.goto("/tests");
    await retry(page, failed);
    await expect(page.getByRole("link", { name: new RegExp(DAY) })).toBeVisible();
  });

  test("Erfassen: scheitert der erste Abruf, hilft der Knopf oder die neue Verbindung (#207)", async ({ page }) => {
    await login(page, users.coach);
    const url = `**/api/test-days/${dayId}`;
    await page.route(url, (r) => r.abort(), { times: 1 });
    await page.goto(`/tests/${dayId}/erfassen`);
    await retry(page, offline);
    await expect(page.getByLabel("Versuch 1")).toBeVisible();

    await page.route(url, (r) => r.abort(), { times: 1 });
    await page.reload();
    await expect(page.getByText(offline)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByLabel("Versuch 1")).toBeVisible();
  });

  test("Abgelehnte Einträge: kein „Alles gesendet“ (#208)", async ({ page }) => {
    await login(page, users.coach);
    const reject = { status: 409, contentType: "application/json", body: JSON.stringify({ message: "Abgelehnt" }) };
    await page.goto(`/tests/${dayId}/erfassen`);
    await page.route("**/api/test-days/*/results/**", (r) => r.fulfill(reject));
    await page.getByLabel("Versuch 1").fill("180");
    await page.getByLabel("Versuch 1").press("Tab");
    await expect(page.getByRole("status").filter({ hasText: "1 Wert nicht gespeichert" })).toBeVisible();
    await expect(page.getByText("Alles gesendet")).toHaveCount(0);
    await page.getByRole("button", { name: "Verwerfen und neu laden" }).click();
    await expect(page.getByText("Alles gesendet")).toBeVisible();

    await page.goto(`/spiele/${gameId}/live`);
    await page.route("**/api/games/*/events/*", (r) => (r.request().method() === "PUT" ? r.fulfill(reject) : r.continue()));
    await page.getByRole("button", { name: "Schuss von uns", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 Eintrag nicht gespeichert" })).toBeVisible();
    await expect(page.getByText("Alles gesendet")).toHaveCount(0);
    await page.getByRole("button", { name: "Verwerfen" }).click();
    await expect(page.getByText("Alles gesendet")).toBeVisible();
  });

  test("Ausgefallenes Spiel: abgelehnter Eintrag ist zu sehen und lässt sich verwerfen (/review PR #221)", async ({ page }) => {
    await login(page, users.coach);
    await page.goto(`/spiele/${gameId}/live`);
    await page.route("**/api/games/*/events/*", (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "Das Spiel ist ausgefallen." }) }) : r.continue()));
    await page.getByRole("button", { name: "Schuss von uns", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 Eintrag nicht gespeichert" })).toBeVisible();
    await sql("update games set status = 'cancelled' where id = $1", [gameId]);
    try {
      await page.reload();
      await expect(page.getByText("Das Spiel ist ausgefallen.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Verwerfen" }).click();
      await expect(page.getByText("Alles gesendet")).toBeVisible();
    } finally { await sql("update games set status = 'scheduled' where id = $1", [gameId]); }
  });

  test("Neuer Testtag: „Erneut versuchen“ behält die von Hand gewählten Tests (/review PR #221)", async ({ page }) => {
    await login(page, users.coach);
    await page.route("**/api/teams/*/test-days", (r) => r.fulfill(broken), { times: 1 });
    await page.goto("/tests");
    await expect(page.getByRole("main").getByText(failed)).toBeVisible();
    await page.getByRole("button", { name: "Neuer Testtag" }).click();
    const pick = page.getByRole("form", { name: "Neuer Testtag" }).getByRole("checkbox", { name: /^Standweitsprung/ });
    await pick.click();
    await expect(pick).toBeChecked();
    await retry(page, failed);
    await expect(page.getByRole("link", { name: new RegExp(DAY) })).toBeVisible();
    await expect(pick).toBeChecked();
    await expect(page.getByRole("form", { name: "Neuer Testtag" }).getByRole("checkbox", { checked: true })).toHaveCount(1);
  });

  test("Erfassen: ein zweiter Abruf beim Laden löscht keine Eingabe (/review PR #221)", async ({ page }) => {
    await login(page, users.coach);
    let release = () => {};
    const gate = new Promise<void>((ok) => { release = ok; });
    let n = 0;
    await page.route(`**/api/test-days/${dayId}`, async (r) => { if (++n === 1) await gate; await r.continue(); });
    await page.goto(`/tests/${dayId}/erfassen`);
    await expect.poll(() => n).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const field = page.getByLabel("Versuch 1");
    await field.fill("181");
    const late = page.waitForResponse((r) => r.url().endsWith(`/api/test-days/${dayId}`));
    release();
    await (await late).finished();
    await page.waitForTimeout(300);
    await expect(field).toHaveValue("181");
  });

  test("Neuer Termin: Eiszeiten nennen den Tag, ein Ladefehler wird gesagt und verwirft nichts (#217, #218)", async ({ page }) => {
    await login(page, users.coach);
    const slot = (id: string, validFrom: string, validTo: string | null) => ({ id, weekday: 3, startsAt: "17:00", endsAt: "18:00", venueId: "00000000-0000-4000-8000-000000000001", venueName: "Eishalle Süd", validFrom, validTo });
    let first = true;
    await page.route("**/api/teams/*/ice-slots", (r) => {
      if (first) { first = false; return r.fulfill(broken); }
      return r.fulfill({ json: { slots: [slot("b", "2036-01-07", null), slot("a", "2036-01-01", "2036-01-05")] } });
    });
    await page.goto(`/teams/${teamId}/new`);
    await expect(page.getByText(/Eiszeiten des Teams konnten nicht geladen werden/)).toBeVisible();
    await page.locator("input[name=note]").fill("bleibt stehen");
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    const slots = page.getByRole("group", { name: "Eiszeit übernehmen" }).getByRole("button");
    await expect(slots).toHaveText([/02\.01\.2036, 17:00–18:00, Eishalle Süd$/, /09\.01\.2036, 17:00–18:00, Eishalle Süd$/]);
    await expect(page.locator("input[name=note]")).toHaveValue("bleibt stehen");
    await slots.nth(1).click();
    await expect(page.getByLabel("Beginn")).toHaveValue("2036-01-09T17:00");
  });

  test("Maßnahmen und Kader-Export: Ladefehler lassen sich wiederholen und schließen (#176, #177)", async ({ page }) => {
    await login(page, users.admin);
    await page.route("**/api/measures?*", (r) => r.fulfill(broken), { times: 1 });
    await page.goto("/massnahmen");
    await expect(page.getByText(failed)).toBeVisible();
    await page.getByRole("radio", { name: "Vergangene" }).click();
    await expect(page.getByText(failed)).toHaveCount(0);

    await page.route("**/api/roster-export/options?*", (r) => r.abort(), { times: 2 });
    await page.goto(`/kader?team=${teamId}`);
    const open = page.getByRole("button", { name: "Liste als CSV exportieren" });
    await open.click();
    await expect(page.getByText(offline)).toBeVisible();
    await page.getByRole("button", { name: "Schließen" }).click();
    await expect(page.getByText(offline)).toHaveCount(0);
    await open.click();
    await retry(page, offline);
    await expect(page.getByRole("button", { name: /herunterladen/i })).toBeVisible();
  });

  test("Monatskalender: Ausfälle stehen im Namen des Tages, Tage sind auch am schmalen Handy 44 px breit (#190, #191)", async ({ page }) => {
    await sql("update events set status = 'cancelled' where id = $1", [eventId]);
    await page.setViewportSize({ width: 320, height: 700 });
    await login(page, users.coach);
    await page.goto(`/kalender?m=2027-04&view=month&team=${teamId}`);
    const day = page.getByRole("button", { name: /10\. April: .*1 fällt aus$/ });
    await expect(day).toBeVisible();
    const box = (await day.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.9);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await sql("update events set status = 'planned' where id = $1", [eventId]);
  });

  test("Englisch: Statistik-Auswahl ohne Fehler im Browser, „Performance test“ als Vorschlag, ganze Sätze (#209, #210)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const english = async (email: string) => {
      // Sprache vor der Anmeldung im Konto setzen; die Seite lädt sich danach einmal neu, darauf warten.
      await sql("update users set locale = 'en' where email = $1", [email]);
      await login(page, email);
      await expect(page.getByRole("complementary", { name: "Main navigation" })).toBeVisible();
    };
    try {
      await english(users.admin); // den Katalog pflegt nur der Admin
      await page.goto("/statistik/katalog");
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.getByRole("button", { name: /^Hide / }).first()).toBeVisible();

      await forgetSession(page);
      await english(users.coach);
      await page.goto("/tests");
      await page.getByRole("button", { name: "New test day" }).click();
      await expect(page.locator("input[name=name]").first()).toHaveValue("Performance test");
      await page.route("**/api/games/*/events*", async (r) => {
        const res = await r.fetch();
        await r.fulfill({ response: res, json: { ...(await res.json()), others: ["Team A", "Team B"] } });
      });
      await page.goto(`/spiele/${gameId}/live`);
      await expect(page.getByText("Team A, Team B are recording right now too.")).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await sql("update users set locale = 'de' where email = any($1)", [[users.admin, users.coach]]);
    }
  });
});
