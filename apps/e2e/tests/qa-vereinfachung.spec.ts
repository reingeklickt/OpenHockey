import { expect, test } from "@playwright/test";
import pg from "pg";
import { futureLocal, login, users } from "../helpers";

// Regression: Funde aus /qa vom 22.12.2026 nach der Vereinfachung (Teile A bis F).
test.describe("QA-Funde Vereinfachung", () => {
  test("Termin verschieben: das Ende wandert mit dem Beginn mit (ISSUE-001)", async ({ page }) => {
    await login(page, users.coach);
    const me = await (await page.request.get("/api/me")).json();
    const team = me.teams.find((t: { canCreateEvents: boolean; archived: boolean }) => t.canCreateEvents && !t.archived);
    await page.goto(`/teams/${team.id}/new`);
    await page.getByLabel("Beginn").fill("2027-03-01T17:00");
    await expect(page.getByLabel("Ende")).toHaveValue("2027-03-01T18:15");
    await page.getByLabel("Ende").fill("2027-03-01T19:00");
    await page.getByLabel("Beginn").fill("2027-03-08T18:00");
    await expect(page.getByLabel("Ende")).toHaveValue("2027-03-08T20:00");

    const events = await (await page.request.get("/api/me/events")).json();
    const own = events.find((e: { teamId: string; status: string }) => e.teamId === team.id && e.status !== "cancelled");
    await page.goto(`/events/${own.id}`);
    await page.getByRole("button", { name: "Termin ändern" }).click();
    const form = page.getByRole("form", { name: "Termin ändern" });
    const minutes = async () => (Date.parse(await form.getByLabel("Ende").inputValue()) - Date.parse(await form.getByLabel("Beginn").inputValue())) / 60_000;
    const before = await minutes();
    await form.getByLabel("Beginn").fill("2027-03-10T17:30");
    await expect(form.getByLabel("Ende")).toHaveValue(/^2027-03-10T/);
    expect(await minutes()).toBe(before);
    // Ende zuerst verschoben: das eingetragene Ende gilt, der Termin wird nicht eine Woche lang (/review PR #201).
    await form.getByLabel("Ende").fill("2027-03-17T19:00");
    await form.getByLabel("Beginn").fill("2027-03-17T17:30");
    await expect(form.getByLabel("Ende")).toHaveValue("2027-03-17T19:00");
  });

  // Regression: /review 22.12., der Knopf war ein einfacher Link ohne Verein; mit mehreren Vereinen kam statt der Datei ein Fehler.
  test("„In meinen Kalender“ lädt die Datei auch bei einem Konto mit zwei Vereinen", async ({ page }) => {
    await login(page, users.parent);
    const me = await (await page.request.get("/api/me")).json();
    const events = await (await page.request.get("/api/me/events")).json();
    const own = events.find((e: { status: string }) => e.status !== "cancelled");
    const sql = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e" });
    await sql.connect();
    try {
      await sql.query("insert into club_roles (user_id, club_id, role) select $1, id, 'squad_manager' from clubs where id <> $2 limit 1", [me.user.id, me.activeClubId]);
      await page.goto(`/events/${own.id}?club=${me.activeClubId}`);
      const res = page.waitForResponse((r) => r.url().endsWith(`/api/events/${own.id}/ics`));
      await page.getByText("In meinen Kalender übernehmen").click();
      expect((await res).status()).toBe(200);
    } finally {
      await sql.query("delete from club_roles where user_id = $1", [me.user.id]);
      await sql.end();
    }
  });

  test("Englisch: Uhrzeiten ohne „Uhr“, Gruppen ohne Fehler beim Laden (ISSUE-003, ISSUE-004)", async ({ page, context, baseURL }) => {
    await login(page, users.admin);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Nur die Seite auf Englisch, das Konto bleibt deutsch: Antwort von /me anpassen, damit die Seite nicht zurückstellt.
    await context.addCookies([{ name: "oh-locale", value: "en", url: baseURL! }]);
    await page.route("**/api/me", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      return route.fulfill({ response: res, json: { ...body, user: { ...body.user, locale: "en" } } });
    });
    // Das Spiel des Dummy-Vereins liegt sieben Tage nach dem Anlegen, am Monatsende also erst im nächsten Monat.
    await page.goto(`/kalender?m=${futureLocal(7, "12:00").slice(0, 7)}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("main").getByText(/\d{2}:\d{2}–\d{2}:\d{2}/).first()).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("Uhr");
    await page.goto("/gruppen");
    await expect(page.getByRole("region", { name: "Create new group" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
