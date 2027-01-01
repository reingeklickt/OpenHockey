import { expect, test, type Page, type Route } from "@playwright/test";
import pg from "pg";
import { login, users } from "../helpers";

/**
 * Issues vor 0.13.0: Was passiert, wenn Speicher, Netz oder Server streiken oder jemand mitten im Speichern weiterklickt. Testtag und
 * Spiel sind echt (und verschwinden am Ende wieder), die übrigen Seiten bekommen ihre Antworten vom Test. Die Regeln der API prüfen
 * v090e, v090g, m13, m21b und die Warteschlange `apps/web/test/outbox.test.ts`.
 */
const teamOf = async (page: Page, name = "U11 A"): Promise<string> => (await (await page.request.get("/api/me")).json()).teams.find((t: { name: string }) => t.name === name).id;
const down = (r: Route) => r.fulfill({ status: 503, json: {} });
const retry = (page: Page) => page.getByRole("button", { name: "Erneut versuchen" });
/** Hält eine Antwort zurück, bis der Test sie freigibt. */
function hold() { let release = () => {}; const until = new Promise<void>((r) => { release = r; }); return { until, release: () => release() }; }
/** Das Gerät nimmt nichts mehr an (voll oder gesperrt); lesen geht weiter. */
const breakStorage = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { put?: IDBObjectStore["put"] };
  w.put ??= IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = () => { throw new DOMException("voll", "QuotaExceededError"); };
});
const healStorage = (page: Page) => page.evaluate(() => { IDBObjectStore.prototype.put = (window as unknown as { put: IDBObjectStore["put"] }).put; });

test.describe("Erfassen, wenn etwas streikt", () => {
  test("Testtag: voller Speicher, falsche Eingabe, zwei Ablehnungen, ohne Netz (#328, #364, #365, #392)", async ({ page, context }) => {
    test.setTimeout(90_000);
    await login(page, users.coach);
    const teamId = await teamOf(page);
    const { id } = await (await page.request.post("/api/test-days", { data: { teamId, name: "E2E Störungen", heldOn: "2026-08-03", metricKeys: ["test_broad_jump", "test_pushups"] } })).json();
    try {
      await page.goto(`/tests/${id}/erfassen`);
      const status = page.getByRole("status").filter({ hasText: /gesendet|gespeichert|korrigieren|Netz/ });
      const first = page.getByLabel("Versuch 1", { exact: true });
      await expect(status).toContainText("Alles gesendet");
      await breakStorage(page);
      await first.fill("150");
      await first.press("Tab");
      await expect(page.getByText(/1 Wert nicht gespeichert, das Gerät hat keinen Platz/)).toBeVisible();
      await expect(first).toHaveValue("150");
      await expect(page.getByText("Alles gesendet")).toHaveCount(0);
      await healStorage(page);
      await retry(page).click();
      await expect(status).toContainText("Alles gesendet");
      await expect.poll(async () => (await (await page.request.get(`/api/test-days/${id}`)).json()).results.map((r: { value: number }) => r.value)).toEqual([150]);

      // Eine falsche Eingabe bleibt mit Text und Meldung stehen, auch nach dem Wechsel zum nächsten Spieler.
      const second = page.getByLabel("Versuch 2", { exact: true });
      await second.fill("abc");
      await page.getByRole("button", { name: "Weiter" }).click();
      await expect(status).toContainText("1 Eingabe bitte korrigieren");
      await page.getByRole("button", { name: "Zurück", exact: true }).click();
      await expect(second).toHaveValue("abc");
      await expect(page.getByText("Bitte eine Zahl eingeben")).toBeVisible();
      await second.fill("");
      await second.press("Tab");
      await expect(status).toContainText("Alles gesendet");

      // Der Server lehnt zwei Werte ab: Verwerfen gilt nur dem einen.
      await page.route("**/api/test-days/*/results/**", (r) => r.fulfill({ status: 400, json: { message: "Zu weit" } }), { times: 2 });
      await second.fill("151");
      await second.press("Tab");
      await expect(page.getByText(/Nicht gespeichert \(.* 2\)/)).toBeVisible();
      const pushups = page.getByLabel("Wert", { exact: true });
      await pushups.fill("20");
      await pushups.press("Tab");
      await expect(status).toContainText("2 Werte nicht gespeichert");
      await page.getByRole("button", { name: "Verwerfen und neu laden" }).first().click();
      await expect(page.getByRole("button", { name: "Verwerfen und neu laden" })).toHaveCount(1);
      await page.getByRole("button", { name: "Verwerfen und neu laden" }).click();
      await expect(status).toContainText("Alles gesendet");

      // Ohne Netz und ohne wartende Werte: Der Zeitgeber darf den Hinweis nicht wegnehmen (er läuft alle 10 s).
      await context.setOffline(true);
      await expect(status).toContainText("Ohne Netz");
      await page.waitForTimeout(11_000);
      await expect(status).toContainText("Ohne Netz");
      await context.setOffline(false);
      await expect(page.getByText("Ohne Netz")).toHaveCount(0);
    } finally {
      await context.setOffline(false);
      expect((await page.request.delete(`/api/test-days/${id}`)).ok()).toBe(true);
    }
  });

  test("Live: Abgelehntes und nicht Gespeichertes zählt nicht, Beenden warnt (#328, #391, #393)", async ({ page, context }) => {
    test.setTimeout(90_000);
    await login(page, users.coach);
    const teamId = await teamOf(page);
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString(); // Schon begonnen: Ein künftiges Spiel lässt sich nicht beenden.
    expect((await page.request.post(`/api/teams/${teamId}/events`, { data: { type: "game", startsAt: at(-1), endsAt: at(1), location: "Halle Störungen" } })).ok()).toBe(true);
    const events: { id: string; location: string }[] = await (await page.request.get(`/api/teams/${teamId}/events`)).json();
    const eventId = events.find((e) => e.location === "Halle Störungen")!.id;
    try {
      const game = await (await page.request.post(`/api/events/${eventId}/games`, { data: { opponent: "EC Störung" } })).json();
      await page.goto(`/spiele/${game.id}/live`);
      await page.getByRole("button", { name: "Spiel starten" }).click();
      await expect(page.getByLabel("Spielstand 0:0")).toBeVisible();
      const goal = async () => {
        await page.getByRole("button", { name: "Tor für uns", exact: true }).click();
        await page.getByRole("form", { name: "Tor erfassen" }).getByRole("button", { name: "Speichern" }).click();
      };
      await page.route("**/api/games/*/events/*", (r) => r.fulfill({ status: 400, json: { message: "Torschütze fehlt" } }), { times: 1 });
      await goal();
      await expect(page.getByText(/Nicht gespeichert .*Torschütze fehlt/)).toBeVisible();
      await expect(page.getByLabel("Spielstand 0:0")).toBeVisible();
      await page.getByRole("button", { name: "Korrigieren" }).click();
      const form = page.getByRole("form", { name: "Tor erfassen" });
      await form.getByLabel("Torschütze").selectOption({ label: "Carla Test" });
      await form.getByRole("button", { name: /speichern/i }).click();
      await expect(page.getByLabel("Spielstand 1:0")).toBeVisible();
      await expect(page.getByText("Alles gesendet.")).toBeVisible();

      await breakStorage(page);
      await goal();
      await expect(page.getByText(/das Gerät hat keinen Platz oder sperrt den Speicher/)).toBeVisible();
      await expect(page.getByLabel("Spielstand 1:0")).toBeVisible();
      await healStorage(page);
      await retry(page).click();
      await expect(page.getByLabel("Spielstand 2:0")).toBeVisible();
      await expect(page.getByText("Alles gesendet.")).toBeVisible();

      // Beenden mit wartendem Eintrag: Die Rückfrage nennt ihn, der Fokusknopf führt zurück zur Erfassung.
      await context.setOffline(true);
      await goal();
      await page.getByRole("button", { name: "Spiel beenden" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText("1 Eintrag ist noch nicht beim Server.");
      await dialog.getByRole("button", { name: "Zurück zur Erfassung" }).click();
      await context.setOffline(false);
      await expect(page.getByText("Alles gesendet.")).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Spiel beenden" }).click();
      await expect(dialog).not.toContainText("noch nicht beim Server");
      await dialog.getByRole("button", { name: "Beenden", exact: true }).click();
      await expect(page.getByText("Spiel beendet.")).toBeVisible();
      expect((await (await page.request.get(`/api/games/${game.id}/events`)).json()).events).toHaveLength(3);
    } finally {
      await context.setOffline(false);
      const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e" });
      await db.connect();
      await db.query("delete from events where id = $1", [eventId]);
      await db.end();
    }
  });
});

test("Belastung: Eingaben überstehen Laden und Speichern, Fehler lassen die Tabelle stehen (#350, #351, #352)", async ({ page }) => {
  await login(page, users.coach);
  const teamId = await teamOf(page);
  let settings = { method: "ewma", zones: { low: 0.8, high: 1.3, veryHigh: 1.5 }, minDays: 21 };
  const player = { playerId: "p", name: "Ben Beispiel", enough: false, known: 21, rest: 1, knownAcute: 4, week: 300, acute: null, chronic: null, ratio: null, zone: null };
  await page.route("**/api/teams/*/load", (r) => r.fulfill({ json: { date: "2026-12-31", settings, players: [player] } }));
  await page.route("**/api/teams/*/load", down, { times: 1 });
  await page.route("**/api/teams/*/load/setup", (r) => r.fulfill({ json: { canManage: true } }));
  await page.route("**/api/teams/*/load/setup", down, { times: 1 });
  await page.goto(`/umfragen/belastung/${teamId}`);
  await expect(retry(page)).toHaveCount(2);
  await retry(page).first().click();
  await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toBeVisible();
  // Am Handy steht das Verhältnis ohne seitliches Rollen da, auch mit dem langen Grund darunter (QA 01.01.).
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.getByRole("columnheader", { name: "Verhältnis" })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(size);
  await retry(page).click();
  const high = page.getByLabel("Über diesem Wert: mehr als sonst");
  await expect(high).toHaveValue("1,3");

  const wait = hold();
  await page.route("**/api/teams/*/load/settings", async (r) => {
    const b = r.request().postDataJSON();
    await wait.until;
    settings = { method: b.method, zones: { low: b.low, high: b.high, veryHigh: b.veryHigh }, minDays: b.minDays };
    await r.fulfill({ json: settings });
  });
  await high.fill("1,2");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(high).toBeDisabled();
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await page.route("**/api/teams/*/load", down, { times: 1 }); // Das Nachladen danach scheitert.
  wait.release();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await expect(page.getByText(/Aktualisieren hat nicht geklappt/)).toBeVisible();
  await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toBeVisible();
  await high.fill("1,25");
  await expect(page.getByText("Gespeichert.")).toHaveCount(0);
  await retry(page).click();
  await expect(page.getByText(/Aktualisieren hat nicht geklappt/)).toHaveCount(0);
  await expect(high).toHaveValue("1,25"); // Der Entwurf überlebt das Neuladen.
});

test("Verlauf wechselt mit dem Farbschema die Farben (#323)", async ({ page }) => {
  await login(page, users.coach);
  const day = async (name: string, heldOn: string, value: number) => {
    const { id } = await (await page.request.post("/api/test-days", { data: { teamId: await teamOf(page), name, heldOn, metricKeys: ["test_broad_jump"] } })).json();
    const { players } = await (await page.request.get(`/api/test-days/${id}`)).json();
    const ben = players.find((p: { firstName: string }) => p.firstName === "Ben").id;
    expect((await page.request.put(`/api/test-days/${id}/results/${ben}/test_broad_jump/1`, { data: { value } })).ok()).toBe(true);
    return { id, ben };
  };
  const days = [await day("E2E Farbe 1", "2026-08-04", 150), await day("E2E Farbe 2", "2026-08-05", 155)];
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`/spieler/${days[0]!.ben}`);
    const canvas = page.getByRole("region", { name: "Leistungstests" }).locator("canvas").first();
    await canvas.scrollIntoViewIfNeeded();
    const picture = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    const light = await picture();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(picture).not.toBe(light);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(picture).toBe(light);
  } finally {
    for (const d of days) await page.request.delete(`/api/test-days/${d.id}`);
  }
});

test("Richtwerte: Entwurf übersteht den Wechsel zu einem anderen Test (#360)", async ({ page }) => {
  await login(page, users.admin);
  await page.goto("/tests/richtwerte");
  const open = (name: string) => page.getByRole("button", { name: `Richtwerte für ${name}` }).click();
  await open("Klimmzüge");
  await page.getByRole("button", { name: "Altersklassen einfügen" }).click();
  await page.getByRole("group", { name: "U13" }).getByLabel(/^Zielwert/).fill("7");
  await open("Standweitsprung");
  await expect(page.getByText("Richtwerte Standweitsprung", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Klimmzüge/ })).toContainText("nicht gespeicherter Entwurf");
  await expect(page.getByRole("row", { name: /Standweitsprung/ })).not.toContainText("Entwurf");
  await open("Klimmzüge");
  await expect(page.getByRole("group", { name: "U13" }).getByLabel(/^Zielwert/)).toHaveValue("7");
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByText("nicht gespeicherter Entwurf")).toHaveCount(0);
});

test("Teamvergleich und Soll-Ist: erneut versuchen, derselbe Testtag ist kein Vergleich (#361, #362)", async ({ page }) => {
  await login(page, users.coach);
  const teamId = await teamOf(page);
  const data = {
    complete: true, canManage: true, settings: { playerVisibility: "own" }, days: [{ id: "d1", name: "Mai", heldOn: "2026-05-01", closed: false }, { id: "d2", name: "Juni", heldOn: "2026-06-01", closed: false }],
    tests: [{ key: "k", name: "Sprint", short: "SPR", unit: "s", better: "lower", decimals: 1, valueType: "number", group: "speed", targets: [] }],
    players: [{ id: "p", firstName: "Ben", lastName: "Beispiel", number: null, mine: false }],
    results: [{ playerId: "p", key: "k", dayId: "d1", value: 5.12, verdict: null }, { playerId: "p", key: "k", dayId: "d2", value: 5.1, verdict: null }],
  };
  await page.route("**/api/teams/*/tests", (r) => r.fulfill({ json: data }));
  for (const path of ["soll-ist", "vergleich"]) {
    await page.route("**/api/teams/*/tests", down, { times: 1 });
    await page.goto(`/tests/${path}?team=${teamId}`);
    await retry(page).click();
    await expect(retry(page)).toHaveCount(0);
    await expect(page.getByRole("table").first()).toBeVisible();
  }
  await page.getByText("Zwei Testtage", { exact: true }).click();
  await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toContainText("−0,02"); // feiner als eine Nachkommastelle (#359)
  await page.getByLabel("Von Testtag").selectOption("d2");
  await expect(page.getByText(/Bitte zwei verschiedene Testtage wählen/)).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.getByLabel("Von Testtag").selectOption("d1");
  await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toBeVisible();
});

test("Testsets: Ladefehler, doppeltes Senden, Auswahl beim Testtag, ausgeblendeter Test (#366 bis #369)", async ({ page }) => {
  await login(page, users.admin);
  await page.route("**/api/tests/programs", down, { times: 1 });
  await page.goto("/tests");
  const section = page.getByRole("region", { name: "Testsets je Altersklasse" });
  await expect(section.getByRole("button", { name: "Neues Testset" })).toHaveCount(0);
  await retry(page).click();
  await section.getByRole("button", { name: "Neues Testset" }).click();
  // „Neuer Testtag“ ist schon offen und eine Auswahl getroffen: Das neue Testset kommt dazu, die Auswahl bleibt.
  await page.getByRole("button", { name: "Neuer Testtag" }).click();
  const day = page.getByRole("form", { name: "Neuer Testtag" });
  await day.getByLabel("Testset").selectOption({ label: "Eigene Auswahl" });
  await day.getByRole("checkbox", { name: /^Klimmzüge/ }).check();

  const form = page.getByRole("form", { name: "Neues Testset" });
  await form.getByLabel("Name").fill("E2E Set");
  await form.getByRole("checkbox", { name: /^Standweitsprung/ }).check();
  await form.getByRole("checkbox", { name: /^Liegestütze in 60/ }).check();
  let posts = 0;
  const wait = hold();
  await page.route("**/api/tests/programs", async (r) => { if (r.request().method() === "POST") { posts++; await wait.until; } await r.fallback(); });
  await form.getByLabel("Name").press("Enter");
  await expect(form.getByLabel("Name")).toBeDisabled();
  await expect(form.getByRole("button", { name: "Wird gespeichert …" })).toBeDisabled();
  await form.evaluate((f: HTMLFormElement) => f.requestSubmit()); // zweites Enter
  wait.release();
  await expect(page.getByText("Testset gespeichert.")).toBeVisible();
  expect(posts).toBe(1);
  const { programs } = await (await page.request.get("/api/tests/programs")).json();
  const mine = programs.filter((p: { name: string }) => p.name === "E2E Set");
  expect(mine).toHaveLength(1);
  try {
    await expect(day.getByLabel("Testset").locator("option", { hasText: "E2E Set" })).toHaveCount(1);
    await expect(day.getByRole("checkbox", { name: /^Klimmzüge/ })).toBeChecked();

    // Im Katalog ausgeblendet: Der Test bleibt im Testset, auch wenn man es umbenennt.
    expect((await page.request.patch("/api/tests/catalog/test_pushups", { data: { archived: true } })).ok()).toBe(true);
    await page.reload();
    await section.getByRole("button", { name: "E2E Set bearbeiten" }).click();
    const edit = page.getByRole("form", { name: "Bearbeiten" });
    await expect(edit.getByRole("checkbox", { name: /^Liegestütze in 60.*bleibt im Testset/ })).toBeChecked();
    await edit.getByLabel("Name").fill("E2E Set 2");
    await edit.getByRole("button", { name: "Speichern" }).click();
    await expect(section.getByRole("listitem").filter({ hasText: "E2E Set 2" })).toContainText("(ausgeblendet)");
  } finally {
    await page.request.patch("/api/tests/catalog/test_pushups", { data: { archived: false } });
    await page.request.delete(`/api/tests/programs/${mine[0].id}`);
  }
});

test.describe("Training", () => {
  const ev = (n: number, over: object = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, type: "training", startsAt: new Date(Date.now() + n * 86_400_000).toISOString(), endsAt: new Date(Date.now() + n * 86_400_000 + 3600_000).toISOString(), location: `Halle ${n}`, status: "planned", ...over });

  test("Plan: Termine nachladen, 41. und abgesagter Termin, Übung 201, Dauer aus dem Katalog, Sperre (#370 bis #372, #374, #376)", async ({ page }) => {
    await login(page, users.coach);
    const teamId = await teamOf(page);
    const events = Array.from({ length: 45 }, (_, i) => ev(i + 1, i === 1 ? { status: "cancelled" } : {}));
    await page.route("**/api/teams/*/events", (r) => r.fulfill({ json: events }));
    await page.route("**/api/teams/*/events", down, { times: 1 });
    const exercise = (n: number) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`, title: `Übung ${n}`, durationMin: n === 201 ? 25 : null, tags: [], visibility: "club", hasImage: false, authorName: "X", mine: true, archived: false });
    await page.route("**/api/exercises?*", (r) => {
      const q = new URL(r.request().url()).searchParams.get("q");
      return r.fulfill({ json: q ? { items: [exercise(201)], total: 1, tags: [] } : { items: Array.from({ length: 200 }, (_, i) => exercise(i + 1)), total: 201, tags: [] } });
    });
    await page.goto(`/training/plan/neu?team=${teamId}&event=${events[1]!.id}`);
    const form = page.getByRole("form", { name: "Neuer Plan" });
    await expect(form.getByText(/Die Termine ließen sich nicht laden/)).toBeVisible();
    await retry(page).click();
    const pick = form.getByLabel(/^Termin/);
    // Der vorgewählte, inzwischen abgesagte Termin bleibt sichtbar; sonst stehen nur stattfindende zur Wahl, auch der 45.
    await expect(pick).toHaveValue(events[1]!.id);
    await expect(form.getByText("Dieser Termin ist abgesagt.")).toBeVisible();
    await pick.selectOption(events[44]!.id);
    await expect(pick.locator("option")).toHaveCount(1 + 44);

    await form.getByLabel("Titel", { exact: true }).fill("E2E Sperre");
    await form.getByRole("button", { name: "Punkt hinzufügen" }).click();
    await form.getByLabel("Übungen für die Auswahl suchen").fill("201");
    await form.getByLabel("Übung", { exact: true }).selectOption({ label: "Übung 201" });
    await expect(form.getByLabel("Minuten")).toHaveValue("25");
    await form.getByLabel("Minuten").fill("");
    await expect(form.getByText("leer = 25 Min. aus dem Katalog")).toBeVisible();
    await expect(form.getByText("Ablauf (25 Min.)")).toBeVisible();

    // Verzögerte Antwort: Alles ist gesperrt, eine Wiederholung nach einem Fehler schickt dieselbe Kennung.
    const wait = hold();
    const ids: string[] = [];
    await page.route("**/api/training-plans", async (r) => { ids.push(r.request().postDataJSON().id); await wait.until; await r.fulfill({ status: 503, json: {} }); });
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(form.getByLabel("Titel", { exact: true }).first()).toBeDisabled();
    await expect(form.getByRole("button", { name: "Wird gespeichert …" })).toBeDisabled();
    wait.release();
    await expect(form.getByLabel("Titel", { exact: true }).first()).toBeEnabled();
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect.poll(() => ids.length).toBe(2);
    expect(ids[0]).toBe(ids[1]);
  });

  test("Vereinsvorlage bleibt beim Ändern eine Vereinsvorlage (#378)", async ({ page }) => {
    await login(page, users.coach);
    const teamId = await teamOf(page);
    const made = await page.request.post("/api/training-plans", { data: { teamId: null, title: "E2E Vereinsvorlage", note: "", isTemplate: true, eventId: null, playerIds: [], visibleToPlayers: false, items: [] } });
    const { id } = await made.json();
    try {
      await page.goto(`/training/plan/${id}?team=${teamId}`);
      await page.getByRole("button", { name: "Ändern" }).click();
      const form = page.getByRole("form", { name: "Plan ändern" });
      await expect(form.getByText(/Vorlage für alle Teams im Verein, das bleibt sie auch/)).toBeVisible();
      await expect(form.getByRole("checkbox")).toHaveCount(0);
      await form.getByLabel("Titel", { exact: true }).fill("E2E Vereinsvorlage 2");
      await form.getByRole("button", { name: "Speichern" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "E2E Vereinsvorlage 2" })).toBeVisible();
      expect(await (await page.request.get(`/api/training-plans/${id}`)).json()).toMatchObject({ teamId: null, isTemplate: true });
    } finally { await page.request.delete(`/api/training-plans/${id}`); }
  });

  test("Katalog: Schlagworte je Bestand, gescheiterter Wechsel zeigt keine fremden Treffer, Quote ist erklärt (#373, #380, #381)", async ({ page }) => {
    await login(page, users.coach);
    const row = (title: string, archived: boolean) => ({ id: title, title, durationMin: null, tags: [], visibility: "club", hasImage: false, authorName: "X", mine: true, archived });
    let fail = false;
    await page.route(/\/api\/exercises\?/, (r) => {
      const p = new URL(r.request().url()).searchParams;
      if (fail) return down(r);
      return r.fulfill({ json: p.get("archived") ? { items: [row("Alte Übung", true)], total: 1, tags: [{ tag: "Archivwort", n: 1 }] } : { items: [row("Neue Übung", false)], total: 1, tags: [{ tag: "Aktuellwort", n: 1 }] } });
    });
    await page.goto(`/training?team=${await teamOf(page)}&ansicht=uebungen`);
    const tag = page.getByRole("button", { name: "Aktuellwort (1)" });
    await tag.click();
    await expect(tag).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("radio", { name: "Archiv" }).click();
    await expect(page.getByText("Alte Übung")).toBeVisible();
    await expect(page.getByRole("button", { name: "Archivwort (1)" })).toHaveAttribute("aria-pressed", "false");
    await expect(tag).toHaveCount(0);
    fail = true;
    await page.getByRole("radio", { name: "Aktuell" }).click();
    await expect(retry(page)).toBeVisible();
    await expect(page.getByText("Alte Übung")).toHaveCount(0);
    fail = false;
    await retry(page).click();
    await expect(page.getByText("Neue Übung", { exact: true }).last()).toBeVisible();

    await page.route("**/api/teams/*/training-report?*", (r) => r.fulfill({ json: {
      team: { id: "t", name: "U11 A" }, from: "2026-12-01", to: "2026-12-31", events: [],
      summary: { trainings: 1, recorded: 1, notRecorded: 0, plannedMinutes: 0, cancelled: 0 },
      players: [{ playerId: "p", name: "Ben Beispiel", present: 1, excused: 0, unexcused: 0, notRecorded: 0, asGuest: 0, rate: 1 }],
    } }));
    await page.getByRole("radio", { name: "Bericht" }).click();
    await expect(page.getByText(/Quote = anwesend geteilt durch alle Termine mit erfasster Anwesenheit/)).toBeVisible();
  });
});
