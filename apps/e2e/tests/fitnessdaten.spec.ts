import { expect, test, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * v0.9.0 Teil I: Admin schaltet Belastung und Fitnessdaten ein, ein Elternteil willigt für Ben in „Fitnessdaten aus Dateien“ ein,
 * lädt eine CSV hoch, sieht die Vorschau und übernimmt; ein zweites Mal ist alles „schon da“. Danach lange Dateien und Ladefehler. Am Ende schaltet der Admin beide
 * Bereiche wieder aus (gemeinsame Datenbank, wellness.spec.ts erwartet nur seine eigene Einwilligung).
 */
// Nur Spalten der Belastung: Wellness ist hier aus (Ruhepuls und Schlaf prüft apps/api/src/v090i.test.ts).
const CSV = "datum;minuten;anstrengung\n01.12.2026;60;5\n02.12.2026;45;6\n";

const failed = "Da ist etwas schiefgelaufen. Bitte später erneut versuchen.";
const day = (i: number) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
const box = (page: Page) => page.getByRole("region", { name: /^(Fitnessdaten von|Fitness data of) Ben$/ });
const choose = (page: Page, csv: string) => box(page).locator('input[type="file"]').setInputFiles({ name: "uhr.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

test.describe.serial("v0.9.0 Teil I: Fitnessdaten", () => {
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, users.admin);
    await page.goto("/einstellungen");
    for (const name of [/^Belastung Nach Training/, /^Fitnessdaten Werte von Uhr/]) {
      const mod = page.getByRole("checkbox", { name });
      if (!(await mod.isChecked())) await mod.click();
      await expect(mod).toBeChecked();
    }
    await page.reload();
    const minors = page.getByRole("checkbox", { name: /auch für Minderjährige/ });
    await expect(minors).toBeVisible();
    if (!(await minors.isChecked())) {
      await minors.click();
      await expect(page.getByText("Gespeichert.").first()).toBeVisible();
    }
    await page.close();
  });

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, users.admin);
    await page.goto("/einstellungen");
    for (const name of [/^Fitnessdaten Werte von Uhr/, /^Belastung Nach Training/]) {
      await page.getByRole("checkbox", { name }).click();
      await expect(page.getByRole("checkbox", { name })).not.toBeChecked();
    }
    await page.close();
  });

  test("einwilligen, Datei prüfen, übernehmen, doppelte überspringen", async ({ page }) => {
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    const consent = page.getByRole("region", { name: "Einwilligung Fitnessdaten aus Dateien" });
    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(consent.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    await choose(page, CSV);
    await expect(box(page).getByText("2 neue Zeilen, 0 schon da")).toBeVisible();
    await expect(box(page).getByRole("table")).toContainText("Belastung der Einheit");
    await box(page).getByRole("button", { name: "Übernehmen" }).click();
    await expect(box(page).getByText("Übernommen: 6 Werte.")).toBeVisible();
    await choose(page, CSV);
    await expect(box(page).getByText("0 neue Zeilen, 2 schon da")).toBeVisible();
    await expect(box(page).getByRole("button", { name: "Übernehmen" })).toBeDisabled();
  });

  test("lange Dateien: Ausschnitt nennen, Rest per Tastatur erreichbar (#235)", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    await choose(page, `datum;minuten\n${Array.from({ length: 51 }, (_, i) => `${day(i)};30`).join("\n")}\n`);
    await expect(box(page).getByText("50 von 51 Zeilen angezeigt.")).toBeVisible();
    await expect(box(page).getByRole("rowheader")).toHaveCount(50);
    await box(page).getByRole("button", { name: "Mehr anzeigen" }).press("Enter");
    await expect(box(page).getByRole("rowheader")).toHaveCount(51);
    await expect(box(page).getByRole("rowheader").last()).toBeFocused();
    await expect(box(page).getByRole("button", { name: "Mehr anzeigen" })).toHaveCount(0);

    // Eine neue Datei beginnt wieder vorn.
    await choose(page, `datum;minuten\n${Array.from({ length: 21 }, (_, i) => `${day(i)};999`).join("\n")}\n`);
    await expect(box(page).getByText("20 von 21 Fehlern angezeigt.")).toBeVisible();
    await expect(box(page).getByRole("listitem")).toHaveCount(20);
    await box(page).getByRole("button", { name: "Mehr anzeigen" }).press("Enter");
    await expect(box(page).getByRole("listitem").last()).toContainText("Zeile 22: minuten: Wert zwischen 0 und 600 angeben");
    await expect(box(page).getByRole("listitem").last()).toBeFocused();
  });

  for (const [locale, message, again] of [["de", failed, "Erneut versuchen"], ["en", "Something went wrong. Please try again later.", "Try again"]] as const) {
    test(`Ladezustand, Ladefehler und Wiederholen (${locale}, #233)`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 800 });
      await login(page, users.parent1);
      await page.context().addCookies([{ name: "oh-locale", value: locale, url: page.url() }]);
      // Die Sprache des Kontos geht vor das Cookie.
      await page.route("**/api/me", async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        return route.fulfill({ response: res, json: { ...body, user: { ...body.user, locale } } });
      });
      let calls = 0;
      let release = () => {};
      const held = new Promise<void>((r) => { release = r; });
      await page.route(/\/api\/players\/[^/]+\/fitness$/, async (route) => {
        if (++calls > 1) return route.continue();
        await held;
        await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      });
      await page.goto("/konto/wellness");
      await expect(box(page).locator("[aria-busy=true]")).toBeVisible();
      release();
      await expect(box(page).getByText(message)).toBeVisible();
      const url = page.url();
      await box(page).getByRole("button", { name: again }).press("Enter");
      await expect(box(page).locator('input[type="file"]')).toBeAttached();
      await expect(box(page).getByText(message)).toHaveCount(0);
      expect(page.url()).toBe(url);
    });
  }

  test("Konto beim Anbieter: einrichten, verbinden, abrufen, widerrufen, entfernen (#171)", async ({ page, browser }) => {
    const setup = async (admin: Page, clientId: string) => {
      const form = admin.getByRole("form", { name: "Polar Flow" });
      await form.getByLabel("Client-ID").fill(clientId);
      await form.getByLabel("Client-Geheimnis").fill("nur-fuer-den-test");
      await form.getByRole("button", { name: "Speichern" }).click();
      await expect(form.getByText(/^Eingerichtet am/)).toBeVisible();
      await expect(form.getByLabel("Client-Geheimnis")).toHaveValue("");
    };
      // QA ISSUE-004: Beim zweiten Speichern am selben Tag änderte sich sonst nichts Sichtbares.
      const done = admin.getByRole("region", { name: "Meldungen" });
      await expect(done.getByText("Gespeichert.")).toBeVisible();
      await done.getByRole("button", { name: "Meldung schließen" }).click();
      await expect(done.getByText("Gespeichert.")).toHaveCount(0);
    const admin = await browser.newPage();
    await login(admin, users.admin);
    await admin.goto("/einstellungen");
    await expect(admin.getByLabel("Rücksprungadresse")).toHaveValue(/\/konto\/verbinden$/);
    await setup(admin, "ablehnen");

    await page.setViewportSize({ width: 375, height: 800 });
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    const consent = page.getByRole("region", { name: "Einwilligung Fitnessdaten von Polar Flow" });
    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    const cloud = page.getByRole("region", { name: "Polar Flow: Werte von Ben" });
    await expect(cloud.getByText(/^Noch nicht verbunden/)).toBeVisible();

    // Beim Anbieter abgebrochen: nichts verbunden, und die Adresse enthält keine Schlüssel mehr.
    await cloud.getByRole("button", { name: "Mit Polar Flow verbinden" }).click();
    await expect(page.getByText("Die Anmeldung beim Anbieter wurde abgebrochen. Es ist nichts verbunden.")).toBeVisible();
    await setup(admin, "verein");
    await page.getByRole("link", { name: "Zu Wellness und Belastung" }).click();
    await cloud.getByRole("button", { name: "Mit Polar Flow verbinden" }).click();
    await expect(page.getByText("Polar Flow ist verbunden. 3 Werte übernommen.")).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await page.getByRole("link", { name: "Zu Wellness und Belastung" }).click();

    // QA ISSUE-003: Ein Fehler beim Anbieter ist kein Abbruch durch die Person.
    await setup(admin, "stoerung");
    await page.getByRole("link", { name: "Zu Wellness und Belastung" }).click();
    await cloud.getByRole("button", { name: "Mit Polar Flow verbinden" }).click();
    await expect(page.getByText("Der Anbieter hat die Verbindung mit einem Fehler abgelehnt. Es ist nichts verbunden.")).toBeVisible();
    await expect(page.getByText(/abgebrochen/)).toHaveCount(0);

    await expect(cloud.getByText(/^3 Werte aus Polar Flow/)).toBeVisible();
    await cloud.getByRole("button", { name: "Jetzt abrufen" }).click();
    await expect(cloud.getByText("Eben erst abgerufen. Bitte in ein paar Minuten erneut versuchen.")).toBeVisible();
    if (process.env.SHOTS) { await page.screenshot({ path: `${process.env.SHOTS}/konto.png`, fullPage: true }); await admin.screenshot({ path: `${process.env.SHOTS}/einstellungen.png`, fullPage: true }); }

    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
    await expect(page.getByText(/3 Werte gelöscht/)).toBeVisible();
    await expect(cloud).toHaveCount(0);

    await admin.getByRole("button", { name: "Anbieter entfernen" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Anbieter entfernen" }).click();
    await expect(admin.getByRole("form", { name: "Polar Flow" }).getByText("Nicht eingerichtet.")).toBeVisible();
    await admin.close();
    await page.reload();
    await expect(page.getByRole("region", { name: "Einwilligung Fitnessdaten aus Dateien" })).toBeVisible();
    await expect(consent).toHaveCount(0);

    if (process.env.SHOTS) { await page.screenshot({ path: `${process.env.SHOTS}/konto.png`, fullPage: true }); await admin.screenshot({ path: `${process.env.SHOTS}/einstellungen.png`, fullPage: true }); }

    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
    await expect(page.getByText(/3 Werte gelöscht/)).toBeVisible();
    await expect(cloud).toHaveCount(0);

    await admin.getByRole("button", { name: "Anbieter entfernen" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Anbieter entfernen" }).click();
    await expect(admin.getByRole("form", { name: "Polar Flow" }).getByText("Nicht eingerichtet.")).toBeVisible();
    await expect(admin.getByText("Entfernt.", { exact: true })).toBeVisible();
    await admin.close();
    await page.reload();
    await expect(page.getByRole("region", { name: "Einwilligung Fitnessdaten aus Dateien" })).toBeVisible();
    await expect(consent).toHaveCount(0);
    // QA ISSUE-002: Ist die Freigabe erloschen, steht der Hinweis einmal da und nicht neben einer zweiten Meldung.
    const reauth = "Die Freigabe beim Anbieter gilt nicht mehr. Bitte neu verbinden.";
    await page.route(/\/fitness\/polar\/sync$/, (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: reauth }) }));
    await page.route(/\/api\/players\/[^/]+\/fitness$/, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      for (const a of body.adapters) if (a.cloud) a.cloud.error = "reauth";
      await route.fulfill({ response: res, json: body });
    });
    await cloud.getByRole("button", { name: "Jetzt abrufen" }).click();
    await expect(cloud.getByRole("button", { name: "Neu verbinden" })).toBeEnabled();
    await expect(cloud.getByText(reauth)).toHaveCount(1);
    await page.unrouteAll({ behavior: "wait" });
  });
});
