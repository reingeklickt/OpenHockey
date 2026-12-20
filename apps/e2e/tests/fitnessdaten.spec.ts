import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * v0.9.0 Teil I: Admin schaltet Belastung und Fitnessdaten ein, ein Elternteil willigt für Ben in „Fitnessdaten aus Dateien“ ein,
 * lädt eine CSV hoch, sieht die Vorschau und übernimmt; ein zweites Mal ist alles „schon da“. Am Ende schaltet der Admin beide
 * Bereiche wieder aus (gemeinsame Datenbank, wellness.spec.ts erwartet nur seine eigene Einwilligung).
 */
// Nur Spalten der Belastung: Wellness ist hier aus (Ruhepuls und Schlaf prüft apps/api/src/v090i.test.ts).
const CSV = "datum;minuten;anstrengung\n01.12.2026;60;5\n02.12.2026;45;6\n";

test.describe("v0.9.0 Teil I: Fitnessdaten", () => {
  test("einwilligen, Datei prüfen, übernehmen, doppelte überspringen", async ({ page }) => {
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

    await page.context().clearCookies();
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    const consent = page.getByRole("region", { name: "Einwilligung Fitnessdaten aus Dateien" });
    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(consent.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    const box = page.getByRole("region", { name: "Fitnessdaten von Ben" });
    await box.locator('input[type="file"]').setInputFiles({ name: "uhr.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await expect(box.getByText("2 neue Tage, 0 schon da")).toBeVisible();
    await expect(box.getByRole("table")).toContainText("Belastung der Einheit");
    await box.getByRole("button", { name: "Übernehmen" }).click();
    await expect(box.getByText("Übernommen: 6 Werte.")).toBeVisible();
    await box.locator('input[type="file"]').setInputFiles({ name: "uhr.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await expect(box.getByText("0 neue Tage, 2 schon da")).toBeVisible();
    await expect(box.getByRole("button", { name: "Übernehmen" })).toBeDisabled();

    await page.context().clearCookies();
    await login(page, users.admin);
    await page.goto("/einstellungen");
    for (const name of [/^Fitnessdaten Werte von Uhr/, /^Belastung Nach Training/]) {
      await page.getByRole("checkbox", { name }).click();
      await expect(page.getByRole("checkbox", { name })).not.toBeChecked();
    }
  });
});
