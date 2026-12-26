import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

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
});
