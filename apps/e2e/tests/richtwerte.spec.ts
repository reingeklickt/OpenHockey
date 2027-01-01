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

/** #320: Die Richtwertlinie gilt je Testtag. Welcher Richtwert an welchem Testtag gilt, prüft m21.test.ts. */
test("Verlauf im Profil: Richtwert je Testtag in Diagramm, Legende und Tabelle", async ({ page }) => {
  const point = (i: number, heldOn: string, value: number, target: object | null, verdict: string | null) => ({ dayId: `d${i}`, dayName: `Testtag ${i}`, heldOn, teamName: "U11 A", closed: true, attempts: [value], value, target, verdict });
  await page.route(/\/api\/players\/[^/]+\/tests(\?|$)/, (r) => r.fulfill({ json: { tests: [{
    key: "test_pullups", name: "Klimmzüge", short: "Klimm", unit: "Anzahl", valueType: "number", better: "higher", decimals: 0, points: [
      point(1, "2025-09-01", 5, { value: 6, minValue: 2, label: "U11" }, "on_track"), point(2, "2026-01-15", 7, { value: 6, minValue: 2, label: "U11" }, "reached"),
      point(3, "2026-05-01", 7, null, null), point(4, "2026-09-01", 8, { value: 10, minValue: 5, label: "U13" }, "on_track"),
    ] }] } }));
  await login(page, users.coach);
  await page.goto("/kader");
  await page.getByRole("link", { name: /Anna/ }).first().click();
  const tests = page.getByRole("region", { name: "Leistungstests" });
  await expect(tests.getByRole("img", { name: /Klimmzüge/ }).locator("canvas")).toBeVisible();
  await expect(tests.getByText(/Richtwerte gelten für Altersklasse und Team am jeweiligen Testtag/)).toBeVisible();
  const row = (name: string) => tests.getByRole("row").filter({ hasText: name });
  await expect(tests.getByRole("columnheader", { name: "Ziel", exact: true })).toBeVisible();
  await expect(row("Testtag 1").getByRole("cell").nth(3)).toHaveText("6mindestens 2U11");
  await expect(row("Testtag 3").getByRole("cell").nth(3)).toHaveText("ohne Richtwert");
  await expect(row("Testtag 4").getByRole("cell").nth(3)).toHaveText("10mindestens 5U13");
  if (process.env.SHOTS) {
    await tests.screenshot({ path: `${process.env.SHOTS}/richtwertlinie.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await tests.screenshot({ path: `${process.env.SHOTS}/richtwertlinie-handy-dunkel.png` });
  }
});
