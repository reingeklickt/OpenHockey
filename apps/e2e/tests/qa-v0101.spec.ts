import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { login, users } from "../helpers";

/** Funde aus /qa vom 25.12.2026 (v0.10.1): Teamsuche, verschwiegene Ladefehler, verlorene Terminänderung, Meldungen am Handy. */
const dbUrl = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
const PLACE = "E2E Verlorene Änderung";
const broken = { status: 503, contentType: "application/json", body: "{}" };
const failed = "Da ist etwas schiefgelaufen. Bitte später erneut versuchen.";

async function sql(query: string, values: unknown[]) {
  const c = new pg.Client({ connectionString: dbUrl });
  await c.connect();
  try { return (await c.query(query, values)).rows; } finally { await c.end(); }
}

/** Abschnitt meldet den Ladefehler, „Erneut versuchen“ holt den Inhalt nach. */
async function sectionRetry(page: Page, name: string) {
  const section = page.getByRole("region", { name, exact: true });
  await expect(section.getByText(failed)).toBeVisible();
  await section.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("main").getByText(failed)).toHaveCount(0);
  await expect(section).toBeVisible();
}

test.describe.serial("QA v0.10.1 (25.12.)", () => {
  let teamId = "", teamName = "", eventId = "", clubId = "";

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, users.coach);
    const me = await (await page.request.get("/api/me")).json();
    const team = me.teams.find((t: { canCreateEvents: boolean; archived: boolean }) => t.canCreateEvents && !t.archived);
    clubId = me.activeClubId; teamId = team.id; teamName = team.name;
    const r = await page.request.post(`/api/teams/${teamId}/events`, {
      headers: { origin: new URL(page.url()).origin, "x-club-id": clubId },
      data: { type: "training", startsAt: "2027-05-10T16:00:00Z", endsAt: "2027-05-10T17:00:00Z", location: PLACE },
    });
    expect(r.ok(), await r.text()).toBe(true);
    eventId = (await sql("select id from events where location = $1", [PLACE]))[0].id;
    await page.close();
  });

  test.afterAll(async () => { await sql("delete from events where id = $1", [eventId]); });

  test("Suche: ein Team führt zu seinem Kader, bei Eltern zur Seite „Team“ (ISSUE-001)", async ({ page }) => {
    for (const [user, target] of [[users.coach, `/kader?team=${teamId}`], [users.parent, "/team"]] as const) {
      await login(page, user);
      await page.goto(`/suche?q=${encodeURIComponent(teamName)}`);
      await page.getByRole("region", { name: "Teams" }).or(page.getByRole("main")).first().getByRole("link", { name: teamName, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${target.replace("?", "\\?")}$`));
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/nicht gefunden/);
    }
  });

  test("Terminseite: scheitert ein Teil, sagt es die Seite und lädt auf Wunsch nach (ISSUE-002)", async ({ page }) => {
    await login(page, users.coach);
    await page.route(`**/api/events/${eventId}/rsvps`, (r) => r.fulfill(broken), { times: 1 });
    await page.goto(`/events/${eventId}`);
    await expect(page.getByText(failed)).toBeVisible();
    await expect(page.getByRole("main").locator("[aria-busy=true]")).toHaveCount(0);
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(page.getByRole("region", { name: "Zusagen", exact: true })).toBeVisible();

    await page.route(`**/api/events/${eventId}/helpers`, (r) => r.fulfill(broken), { times: 1 });
    await page.reload();
    await sectionRetry(page, "Helferdienste");

    await page.route(`**/api/events/${eventId}/carpools`, (r) => r.fulfill(broken), { times: 1 });
    await page.reload();
    await sectionRetry(page, "Fahrgemeinschaften");
  });

  test("Terminseite: eine alte Fehlermeldung verschwindet, sobald die nächste Antwort klappt (/review PR 251)", async ({ page }) => {
    await login(page, users.parent);
    await page.goto(`/events/${eventId}`);
    const answers = page.getByRole("group", { name: /^Zusage für/ }).first();
    await expect(answers).toBeVisible();
    await page.route(`**/api/events/${eventId}/rsvps`, (r) => r.fulfill(broken), { times: 1 });
    await answers.getByRole("button", { name: "Vielleicht", exact: true }).click();
    await expect(page.getByText(failed)).toBeVisible();
    await answers.getByRole("button", { name: "Ja", exact: true }).click();
    await expect(page.getByText(failed)).toHaveCount(0);
  });

  test("Einstellungen: ein Abschnitt verschwindet bei einem Ladefehler nicht, 403 und 404 blenden ihn weiter aus (ISSUE-002)", async ({ page }) => {
    await login(page, users.admin);
    await page.route("**/api/club/reminders", (r) => r.fulfill(broken), { times: 1 });
    await page.goto("/verwaltung/module/core");
    await sectionRetry(page, "Erinnerungen");

    await page.route("**/api/club/reminders", (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
    await page.reload();
    await expect(page.getByRole("main").getByRole("link", { name: "Kalender" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Erinnerungen", exact: true })).toHaveCount(0);
  });

  test("Termin ändern: ein alter Stand setzt nicht zurück, was jemand anderes gespeichert hat (ISSUE-003)", async ({ page }) => {
    await login(page, users.coach);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Ändern" }).click();
    const form = page.getByRole("form", { name: "Ändern" });
    await sql("update events set location = 'Ausweichhalle' where id = $1", [eventId]);
    await form.getByLabel("Hinweis").fill("Bitte Trinkflasche mitbringen");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(form).toHaveCount(0);
    expect(await sql("select location, note from events where id = $1", [eventId])).toEqual([{ location: "Ausweichhalle", note: "Bitte Trinkflasche mitbringen" }]);
    await expect(page.getByRole("main").getByText("Ausweichhalle").first()).toBeVisible();
  });

  test("Termin ändern: Ort und Halle bleiben zusammen, auch wenn jemand anderes die Halle gewechselt hat (/review PR 251)", async ({ page }) => {
    const hall = async (name: string) => (await sql("insert into venues (club_id, name, kind) values ($1, $2, 'ice') returning id", [clubId, name]))[0].id as string;
    const [a, b] = [await hall("E2E Halle A"), await hall("E2E Halle B")];
    try {
      await sql("update events set venue_id = $2, location = 'E2E Halle A' where id = $1", [eventId, a]);
      await login(page, users.coach);
      await page.goto(`/events/${eventId}`);
      await page.getByRole("button", { name: "Ändern" }).click();
      const form = page.getByRole("form", { name: "Ändern" });
      await sql("update events set venue_id = $2, location = 'E2E Halle B' where id = $1", [eventId, b]);
      await form.getByLabel("Ort").fill("E2E Halle A, Kabine 3");
      await form.getByRole("button", { name: "Speichern" }).click();
      await expect(form).toHaveCount(0);
      expect(await sql("select venue_id, location from events where id = $1", [eventId])).toEqual([{ venue_id: a, location: "E2E Halle A, Kabine 3" }]);
    } finally {
      await sql("update events set venue_id = null where id = $1", [eventId]);
      await sql("delete from venues where id = any($1)", [[a, b]]);
    }
  });

  test("Handy: Fehlermeldungen stehen dort, wo getippt wurde (ISSUE-004)", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await login(page, users.coach);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Ändern" }).click();
    const form = page.getByRole("form", { name: "Ändern" });
    await form.getByLabel("Ende").fill("2027-05-10T10:00");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Das Ende muss nach dem Beginn liegen.")).toBeInViewport();

    // Antwort auf „Termine“ für den letzten Termin der Liste ablehnen lassen.
    await login(page, users.parent);
    await page.goto("/me");
    await page.route("**/api/events/*/rsvp?*", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "Termin ist abgesagt" }) }));
    const last = page.getByRole("radiogroup").last();
    await last.scrollIntoViewIfNeeded();
    await last.getByRole("radio", { name: "Vielleicht" }).click();
    await expect(page.getByText("Termin ist abgesagt")).toBeInViewport();
  });
});
