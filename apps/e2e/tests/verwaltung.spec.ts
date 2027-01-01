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

  test("Datenschutz: Stand folgt dem Speichern, das Formular ist solange gesperrt, Eingaben im anderen Formular bleiben", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/datenschutz");
    const main = page.getByRole("main");
    const months = page.getByLabel(/Zur Löschung vormerken/), text = page.locator("#consent-text");
    const before = { months: await months.inputValue(), text: await text.inputValue() };
    const form = page.locator("form").filter({ has: months });
    const save = form.getByRole("button", { name: "Speichern" });
    const pick = async (v: string) => { await months.selectOption(v); await save.click(); };
    await expect(main.getByText("In der Regel 365 Tage")).toBeVisible();
    await expect(main.getByText(/bis zum Ende des 3\. Folgejahres/)).toBeVisible();

    // Antwort zurückhalten: Solange sie aussteht, lässt sich nichts ändern.
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route("**/api/club/former-review", async (route) => { if (route.request().method() === "PUT") await held; await route.continue(); });
    await text.fill("Nicht gespeicherter Entwurf");
    await pick("24");
    await expect(months).toBeDisabled();
    await expect(save).toBeDisabled();
    await expect(text).toBeEnabled();
    release();
    await expect(main.getByText("24 Monate", { exact: true })).toBeVisible();
    await expect(months).toBeEnabled();
    await expect(text).toHaveValue("Nicht gespeicherter Entwurf");
    await page.unroute("**/api/club/former-review");

    // Abgelehnt: Stand und Eingabe bleiben, noch einmal speichern geht.
    await page.route("**/api/club/former-review", (route) => route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { message: "Fehler" } }) : route.continue());
    await pick("36");
    await expect(save).toBeEnabled();
    await expect(months).toHaveValue("36");
    await expect(main.getByText("24 Monate", { exact: true })).toBeVisible();
    await page.unroute("**/api/club/former-review");

    // Gespeichert, aber der Stand lädt nicht: eigene Meldung mit Wiederholen.
    await page.route("**/api/admin/status", (route) => route.fulfill({ status: 500, json: { message: "Fehler" } }));
    await save.click();
    await expect(main.getByText(/Der Stand konnte nicht aktualisiert werden/)).toBeVisible();
    await expect(main.getByText("Gespeichert.")).toBeVisible();
    await page.unroute("**/api/admin/status");
    await main.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(main.getByText("36 Monate", { exact: true })).toBeVisible();

    await pick(before.months);
    await expect(main.getByText("36 Monate", { exact: true })).toHaveCount(0);
    await text.fill(before.text);
  });

  test("Einwilligungstext und Erinnerungen: während des Speicherns gesperrt, danach steht der versendete Wert da", async ({ page }) => {
    await login(page, users.admin);
    const main = page.getByRole("main");
    /** Speichert mit zurückgehaltener Antwort und prüft die Sperre. */
    const saveHeld = async (path: string, field: ReturnType<Page["locator"]>, value: string, button: string) => {
      let release = () => {};
      const held = new Promise<void>((r) => { release = r; });
      await page.route(path, async (route) => { if (route.request().method() === "PUT") await held; await route.continue(); });
      await field.fill(value);
      await main.getByRole("button", { name: button }).first().click();
      await expect(field).toBeDisabled();
      release();
      await expect(main.getByText("Gespeichert.")).toBeVisible();
      await expect(field).toBeEnabled();
      await page.unroute(path);
    };
    await page.goto("/verwaltung/datenschutz");
    const text = page.locator("#consent-text");
    const oldText = await text.inputValue();
    await saveHeld("**/api/club/consent-text", text, "Erfundener Text für den Test", "Text speichern");
    await expect(main.getByText("Hinterlegt", { exact: true })).toBeVisible();
    await saveHeld("**/api/club/consent-text", text, "", "Text speichern");
    await expect(main.getByText("Fehlt", { exact: true })).toBeVisible();
    await page.reload();
    await expect(text).toHaveValue("");
    if (oldText) await saveHeld("**/api/club/consent-text", text, oldText, "Text speichern");

    await page.goto("/verwaltung/module/core");
    const hours = page.getByLabel(/Zusage fehlt/);
    const oldHours = await hours.inputValue();
    await saveHeld("**/api/club/reminders", hours, "50", "Speichern");
    await page.reload();
    await expect(hours).toHaveValue("50");
    await saveHeld("**/api/club/reminders", hours, oldHours, "Speichern");
  });

  test("Modul: Schalter gespeichert, Liste lädt nicht neu: Seite bleibt stehen und sagt es", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const rides = page.getByRole("checkbox", { name: /^Fahrgemeinschaften/ });
    await expect(rides).toBeChecked();
    await page.route("**/api/club/modules", (route) => route.fulfill({ status: 500, json: { message: "Fehler" } }));
    await rides.click();
    await expect(page.getByText(/Die Liste ließ sich nicht neu laden/)).toBeVisible();
    await expect(rides).not.toBeChecked();
    await page.unroute("**/api/club/modules");
    await rides.click();
    await expect(rides).toBeChecked();
  });

  test("Protokoll nennt, was geändert wurde", async ({ page }) => {
    await login(page, users.admin);
    const r = await page.request.post("/api/venues", { headers: { Origin: new URL(page.url()).origin }, data: { name: "Probehalle Protokoll", kind: "ice" } });
    expect(r.status()).toBe(201);
    await page.goto("/verwaltung/protokoll");
    await expect(page.getByRole("main").getByText("Halle angelegt: Probehalle Protokoll")).toBeVisible();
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
