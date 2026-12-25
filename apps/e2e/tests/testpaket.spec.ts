import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * Testpaket (docs/Testpakete.md): Der Admin liest eine Datei mit Tests, Testset und Richtwerten ein, sieht erst die Vorschau und dann die
 * Werte in der Tabelle. Beim neuen Testtag filtert die Altersklasse Tests und Testsets. Ersetzen, Rechte und Fehler prüft test-packages.test.ts.
 */
const paket = {
  format: "openhockey-testpaket", version: 1, name: "E2E-Paket", source: "erfunden",
  tests: [
    { key: "verband_e2e_lauf", name: "E2E Kinderlauf", short: "E2EK", unit: "s", valueType: "time", better: "lower", decimals: 1, group: "ice", prescribed: true, ageFrom: 6, ageTo: 10 },
    { key: "verband_e2e_alt", name: "E2E Jugendlauf", short: "E2EJ", unit: "s", valueType: "time", better: "lower", decimals: 1, group: "ice", prescribed: true, ageFrom: 15, ageTo: 19 },
  ],
  // Breite Spanne: Der Vorschlag beim neuen Testtag (den andere Tests prüfen) soll sich dadurch nicht ändern.
  programs: [{ key: "e2e", name: "E2E Kinderset", ageFrom: 4, ageTo: 12, keys: ["verband_e2e_lauf"], prescribed: true }],
  targets: [{ test: "verband_e2e_lauf", ageFrom: 9, ageTo: 10, value: 7.5, minValue: 9 }],
};

test("Admin liest ein Testpaket ein, Testtag wählt nach Altersklasse", async ({ page }) => {
  await login(page, users.admin);
  await page.goto("/tests/richtwerte");
  await expect(page.getByRole("heading", { name: "Testpaket einlesen" })).toBeVisible();
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({ name: "kaputt.json", mimeType: "application/json", buffer: Buffer.from("kein json") });
  await expect(page.getByText("Diese Datei ist kein Testpaket.")).toBeVisible();

  await file.setInputFiles({ name: "paket.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(paket)) });
  await expect(page.getByRole("heading", { name: "E2E-Paket" })).toBeVisible();
  await expect(page.getByRole("row", { name: /E2E Kinderlauf/ })).toHaveCount(0); // Vorschau ändert nichts
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("Testpaket übernommen.")).toBeVisible();
  const row = page.getByRole("row", { name: /E2E Kinderlauf/ });
  await expect(row.getByText("7,5 s")).toBeVisible();
  await expect(row.getByText("Vorgabe Verband")).toBeVisible();

  await page.goto("/tests");
  await page.getByRole("button", { name: "Neuer Testtag" }).click();
  const form = page.getByRole("form", { name: "Neuer Testtag" });
  await form.getByLabel("Altersklasse").selectOption("U11");
  await form.getByLabel("Testset").selectOption({ label: "E2E Kinderset (4–12 Jahre)" });
  await expect(form.getByRole("switch", { name: /E2E Kinderlauf/ }).or(form.getByRole("checkbox", { name: /E2E Kinderlauf/ }))).toBeChecked();
  await expect(form.getByText("E2E Jugendlauf")).toHaveCount(0);
  await form.getByLabel("Altersklasse").selectOption("U17");
  await expect(form.getByText("E2E Jugendlauf")).toBeVisible();
  await expect(form.getByText("E2E Kinderlauf")).toBeVisible(); // Gewähltes bleibt sichtbar
});

test("Fehler stehen dort, wo man arbeitet, und nennen den Eintrag (QA 25.12.)", async ({ page }) => {
  await login(page, users.admin);
  await page.goto("/tests/richtwerte");
  const file = page.locator('input[type="file"]');
  const upload = (x: unknown) => file.setInputFiles({ name: "datei.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(x)) });
  await upload({ format: "etwas-anderes", version: 1 });
  await expect(page.getByText("Diese Datei ist kein Testpaket.")).toBeVisible();
  await upload({ ...paket, targets: [{ test: "verband_e2e_lauf", ageFrom: 9, ageTo: 10, value: 7.5, minValue: 6 }] });
  await expect(page.getByText(/E2E Kinderlauf: Richtwert 9–10: Mindestwert muss über dem Zielwert liegen/)).toBeVisible();

  // Ein Test weit unten im Katalog: Der Grund steht am Formular, nicht am Seitenanfang.
  await page.goto("/tests");
  await page.getByRole("button", { name: /Standweitsprung.*bearbeiten|bearbeiten.*Standweitsprung/i }).click();
  await page.getByLabel("Alter von").first().fill("9");
  await page.getByLabel("Alter bis").first().fill("");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await expect(page.getByText(/Alter von und Alter bis gehören zusammen/)).toBeInViewport();
});
