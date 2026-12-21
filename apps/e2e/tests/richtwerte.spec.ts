import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * M21 Teil A (docs/M21-Plan.md, 4.3): Übersicht „Richtwerte“ als Tabelle Test × Altersklasse. Der Admin fügt für einen Test die
 * Altersklassen ein, trägt für U11 Ziel- und Mindestwert ein und sieht beides in der Tabelle. Einstufung, Jahrgang, Position und Bereich
 * prüfen die API-Tests (m21.test.ts).
 */
test("Admin pflegt Richtwerte je Altersklasse in der Übersicht", async ({ page }) => {
  await login(page, users.admin);
  await page.goto("/tests");
  await page.getByRole("link", { name: "Richtwerte", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Richtwerte je Altersklasse" })).toBeVisible();
  await page.getByRole("button", { name: "Richtwerte für Klimmzüge" }).click();
  await page.getByRole("button", { name: "Altersklassen einfügen" }).click();
  const u11 = page.getByRole("group", { name: "U11" });
  await u11.getByLabel("Zielwert (Anzahl)").fill("6");
  await u11.getByLabel("Mindestwert (Anzahl)").fill("2");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Richtwerte gespeichert.")).toBeVisible();
  const row = page.getByRole("row", { name: /Klimmzüge/ });
  await expect(row.getByText("6 Anzahl")).toBeVisible();
  await expect(row.getByText("mind. 2")).toBeVisible();
});

/**
 * M21 Teil C: Soll-Ist je Team (Stand, Export als CSV) und Verteilung im Verein. Zahlen und Rechte prüft m21.test.ts.
 */
test("Trainer sieht Soll-Ist und lädt die CSV, Admin sieht die Verteilung im Verein", async ({ page }) => {
  await login(page, users.coach);
  await page.goto("/tests");
  await page.getByRole("link", { name: "Soll-Ist", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Soll-Ist", level: 1 })).toBeVisible();
  if (await page.getByText("Noch keine Testwerte in diesem Team.").isVisible()) return;
  await expect(page.getByRole("columnheader", { name: "Ziel erreicht" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Als CSV herunterladen" }).click();
  expect((await download).suggestedFilename()).toMatch(/^soll-ist-.*\.csv$/);

  await forgetSession(page);
  await login(page, users.admin);
  await page.goto("/tests/richtwerte");
  await expect(page.getByRole("heading", { name: "Verteilung im Verein" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Mittlere Hälfte" })).toBeVisible();
});
