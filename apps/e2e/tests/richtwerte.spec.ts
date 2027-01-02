import { expect, test, type Page } from "@playwright/test";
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
  await expect(tests.getByText(/Jeder Testtag zeigt den Richtwert, nach dem er bewertet wurde/)).toBeVisible();
  const row = (name: string) => tests.getByRole("row").filter({ hasText: name });
  await expect(tests.getByRole("columnheader", { name: "Ziel", exact: true })).toBeVisible();
  await expect(row("Testtag 1").getByRole("cell").nth(3)).toHaveText(/^6mindestens 2U11/);
  await expect(row("Testtag 3").getByRole("cell").nth(3)).toHaveText("ohne Richtwert");
  await expect(row("Testtag 4").getByRole("cell").nth(3)).toHaveText(/^10mindestens 5U13/);
  if (process.env.SHOTS) {
    await tests.screenshot({ path: `${process.env.SHOTS}/richtwertlinie.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await tests.screenshot({ path: `${process.env.SHOTS}/richtwertlinie-handy-dunkel.png` });
  }
});

/**
 * #321 (docs/Richtwerte-Stand-Plan.md): Ein geänderter Richtwert ändert die Bewertung am Testtag nicht. Profil und Soll-Ist schalten auf den
 * heutigen Maßstab um, eine falsche Angabe wird am Testtag mit Vorschau und Grund berichtigt. Eigener Test im Katalog, nur erfundene Werte.
 */
test("Bewertung am Testtag bleibt, heutige steht daneben, falscher Richtwert wird berichtigt", async ({ page, browser }) => {
  const tag = Date.now().toString(36), key = `stand_${tag}`, name = `Standtest ${tag}`, shot = async (p: Page, file: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${file}.png`, fullPage: true }); };
  const adminPage = await (await browser.newContext()).newPage();
  await login(adminPage, users.admin);
  await login(page, users.coach);
  const call = async (p: Page, method: string, path: string, data: object) => { const r = await p.context().request.fetch(`/api${path}`, { method, data }); expect(r.status(), `${method} ${path}: ${await r.text()}`).toBeLessThan(300); return r.json().catch(() => ({})); };
  const goal = (value: number) => call(adminPage, "PUT", `/tests/catalog/${key}/targets`, { targets: [{ ageFrom: 4, ageTo: 99, value }] });
  await call(adminPage, "POST", "/tests/catalog", { key, name, short: tag.slice(-6), unit: "Treffer", valueType: "count", better: "higher", attempts: 1, decimals: 0, min: 0, max: 99, group: "athletic" });
  await goal(10);
  const me = await (await page.context().request.get("/api/me")).json();
  const team = me.teams.find((x: { name: string }) => x.name === "U11 A").id as string;
  const heldOn = new Date().toISOString().slice(0, 10);
  const { id } = await call(page, "POST", "/test-days", { teamId: team, name, heldOn, metricKeys: [key] });
  const people = (await (await page.context().request.get(`/api/test-days/${id}`)).json()).players as { id: string; firstName: string; lastName: string }[];
  const anna = people.find((p) => p.firstName === "Anna")!;
  await call(page, "PUT", `/test-days/${id}/results/${anna.id}/${key}/1`, { value: 11 });

  await page.goto(`/tests/${id}`);
  const section = page.getByRole("region", { name: "Maßstab der Bewertung" });
  await expect(section).toContainText("Bis dahin ist jede Bewertung vorläufig");
  await page.getByRole("button", { name: "Abschließen" }).click();
  await expect(section).toContainText("Festgehalten am");
  await goal(12);

  await page.goto(`/spieler/${anna.id}`);
  const tests = page.getByRole("region", { name: "Leistungstests" });
  const row = tests.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Richtwert erreicht");
  await expect(row.getByRole("cell").nth(3)).toHaveText(/^10Richtwert erreicht/);
  await tests.getByRole("radio", { name: "Mit heutigem Maßstab" }).click();
  await expect(tests).toContainText("Neubewertung");
  await expect(row).toContainText("Richtwert nicht erreicht");
  await expect(row.getByRole("cell").nth(3)).toHaveText(/^12Richtwert nicht erreicht/);

  await page.goto(`/tests/soll-ist?team=${team}`);
  const line = page.getByRole("row", { name: new RegExp(name) }).first();
  await expect(line.getByRole("cell").first()).toHaveText("1 von 1");
  await page.getByRole("radio", { name: "Mit heutigem Maßstab" }).click();
  await expect(line.getByRole("cell").first()).toHaveText("0 von 1");
  await shot(page, "soll-ist-heute");
  await page.goto(`/tests/vergleich?team=${team}`);
  await expect(page.getByRole("radio", { name: "Am Testtag" })).toBeVisible();
  await shot(page, "vergleich");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/tests/${id}`);
  await section.getByRole("button", { name: "Maßstab berichtigen" }).click();
  await section.getByLabel(/^Position/).check();
  await section.getByRole("button", { name: "Vorschau zeigen" }).click();
  await expect(section).toContainText("Mit dieser Auswahl ändert sich nichts.");
  await section.getByLabel(/^Position/).uncheck();
  await section.getByLabel(/^Richtwerte/).check();
  await section.getByRole("button", { name: "Vorschau zeigen" }).click();
  await expect(section).toContainText("bisher Ziel 10 Treffer");
  await section.getByLabel(new RegExp(`${anna.firstName} ${anna.lastName}`)).check();
  const save = section.getByRole("button", { name: "Berichtigung speichern" });
  await expect(save).toBeDisabled();
  await section.getByLabel("Grund").fill("Zahl war vertippt");
  await shot(page, "berichtigen-handy");
  // Inzwischen ändert der Admin den Richtwert: Die gezeigte Vorschau gilt nicht mehr.
  await goal(13);
  await save.click();
  await expect(section).toContainText("Bitte die Vorschau neu laden");
  await section.getByRole("button", { name: "Vorschau zeigen" }).click();
  await section.getByLabel(new RegExp(`${anna.firstName} ${anna.lastName}`)).check();
  await save.click();
  await expect(section).toContainText("Zahl war vertippt");
  await expect(section).toContainText("Festgehalten am");

  await page.goto(`/spieler/${anna.id}`);
  await expect(row).toContainText("Berichtigt am");
  await expect(row).toContainText("Zuerst: Ziel 10, Richtwert erreicht");
  await expect(tests).not.toContainText("Zahl war vertippt");
  // Der Wert steht am Handy ohne seitliches Rollen im Bild (/qa 02.01.).
  const cell = (await row.getByRole("cell").nth(2).boundingBox())!;
  expect(cell.x + cell.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOTS) await tests.screenshot({ path: `${process.env.SHOTS}/profil-handy.png` });
  await call(page, "DELETE", `/test-days/${id}`, {});
});
