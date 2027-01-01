import { expect, test, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/** Verwaltung des Vereins (docs/Verwaltung-Plan.md): Überblick, Module mit Untermodulen, Person, Protokoll, alte Adressen, Handy. */
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe("Verwaltung des Vereins", () => {
  test("Überblick, Untermodul erst mit Hauptmodul, Änderung steht im Protokoll", async ({ page }) => {
    await login(page, users.admin);
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    const main = page.getByRole("main");
    await side.getByRole("link", { name: "Verwaltung", exact: true }).click();
    await expect(main.getByRole("region", { name: "Zu erledigen" })).toBeVisible();
    await expect(main.getByRole("link", { name: /^Protokoll/ })).toBeVisible();

    await side.getByRole("link", { name: "Module", exact: true }).click();
    const games = page.getByRole("checkbox", { name: /^Spiele und Statistik/ }), video = page.getByRole("checkbox", { name: /^Video/ });
    await expect(games).toBeVisible();
    if (await video.isChecked()) { await video.click(); await expect(video).not.toBeChecked(); }
    const wasOn = await games.isChecked();
    if (wasOn) { await games.click(); await expect(games).not.toBeChecked(); }
    await expect(video).toBeDisabled();
    await expect(page.getByText(/Erst „Spiele und Statistik“ einschalten/).first()).toBeVisible();
    await games.click();
    await expect(games).toBeChecked();
    await expect(video).toBeEnabled();

    // Seite des Hauptmoduls zeigt die Untermodule und die Seiten, die es mitbringt.
    await page.getByRole("link", { name: "Spiele und Statistik: Einstellungen und Seiten" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Spiele und Statistik" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Untermodule" }).getByRole("checkbox", { name: /^Video/ })).toBeVisible();
    await expect(main.getByRole("link", { name: "Statistik" })).toBeVisible();

    await side.getByRole("link", { name: "Protokoll", exact: true }).click();
    await expect(main.getByText("Modul Spiele und Statistik eingeschaltet").first()).toBeVisible();
    await page.getByLabel("Bereich", { exact: true }).selectOption({ label: "Datenschutz" });
    await expect(main.getByText("Modul Spiele und Statistik eingeschaltet")).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Als CSV herunterladen" }).click();
    expect((await download).suggestedFilename()).toBe("openhockey-protokoll.csv");

    if (!wasOn) { await page.goto("/verwaltung/module"); await games.click(); await expect(games).not.toBeChecked(); }
  });

  test("Grundmodule stehen oben ohne Schalter; Helferdienste aus: kein Abschnitt am Termin, kein Feld bei den Erinnerungen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 }).first()).toHaveText("Grundmodule");
    await expect(page.getByRole("checkbox", { name: /^Termine und Zusagen/ })).toHaveCount(0);
    const event = await page.request.get("/api/me/events").then(async (r) => ((await r.json()) as { id: string }[])[0]!.id);
    const duties = page.getByRole("checkbox", { name: /^Helferdienste/ });
    await duties.click();
    await expect(page.getByText("Gespeichert.", { exact: false })).toBeVisible();
    await page.goto(`/events/${event}`);
    await expect(page.getByRole("heading", { name: "Fahrgemeinschaften" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Helferdienste" })).toHaveCount(0);
    await page.goto("/verwaltung/module/core");
    await expect(page.getByLabel(/Zusage fehlt/)).toBeVisible();
    await expect(page.getByLabel(/Offene Dienste/)).toHaveCount(0);
    await duties.click();
    await expect(duties).toBeChecked();
    await page.goto(`/events/${event}`);
    await expect(page.getByRole("heading", { name: "Helferdienste" })).toBeVisible();
  });

  test("Person: Name führt zur eigenen Seite mit Rollen und Teams", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await page.getByRole("link", { name: "Tom Trainer" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Tom Trainer" })).toBeVisible();
    await expect(page.getByText(users.coach)).toBeVisible();
    await expect(page.getByRole("main").getByText("U11 A").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Rollen ändern" })).toBeVisible();
  });

  test("Alte Adressen führen weiter, auch mit Anker", async ({ page }) => {
    await login(page, users.admin);
    for (const [from, to] of [["/einstellungen", /\/verwaltung$/], ["/einstellungen#anschluesse", /\/verwaltung\/module\/connections$/], ["/vereinsbereich", /\/verwaltung$/]] as const) {
      await page.goto(from);
      await expect(page).toHaveURL(to);
    }
  });

  test("Handy: alle Bereiche von der Übersicht aus erreichbar, nichts schiebt sich zur Seite", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await login(page, users.admin);
    await page.goto("/verwaltung");
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: /^Protokoll/ })).toBeVisible();
    await noSideScroll(page);
    for (const path of ["/verwaltung/module", "/verwaltung/rollen", "/verwaltung/protokoll", "/verwaltung/datenschutz", "/verwaltung/auftritt", "/verwaltung/regeln"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(main.locator("[aria-busy=true]")).toHaveCount(0);
      await noSideScroll(page);
    }
  });

  test("Kaderverantwortliche behalten die Seite „Verein“ und kommen nicht in die Verwaltung", async ({ page }) => {
    await login(page, "kader@dummy.test");
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    await expect(side.getByRole("link", { name: "Verein", exact: true })).toBeVisible();
    await expect(side.getByRole("link", { name: "Verwaltung", exact: true })).toHaveCount(0);
    for (const path of ["/verwaltung", "/verwaltung/protokoll", "/verwaltung/module"]) {
      await page.goto(path);
      await expect(page.getByText("Nur für Admins.")).toBeVisible();
    }
  });
});
