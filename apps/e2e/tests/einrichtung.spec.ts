import { expect, test } from "@playwright/test";

/**
 * Ersteinrichtung im Browser. Die Datenbank der Oberflächentests ist nie leer, daher antwortet hier der Test statt der API.
 * Den echten Weg über alle Dienste prüfen `first-run.test.ts` (API) und `scripts/smoke-compose.sh`.
 */
test.describe("Ersteinrichtung", () => {
  test("leere Installation führt von der Anmeldung zur Einrichtung: Code, Testverein, eigener Verein", async ({ page }) => {
    await page.route("**/api/first-run", (r) => r.fulfill({ json: { needed: true } }));
    await page.route("**/api/first-run/code", (r) => (r.request().postDataJSON().code === "ABCD" ? r.fulfill({ json: { ok: true } })
      : r.fulfill({ status: 403, json: { message: "Der Einrichtungscode stimmt nicht.", statusCode: 403 } })));
    const sent: any[] = [];
    await page.route("**/api/first-run/test-club", (r) => {
      sent.push(r.request().postDataJSON());
      return r.fulfill({ json: { name: "EC Datei", shiftedWeeks: 0, admins: [{ name: "Greta Beispiel", email: "greta@datei.test" }], counts: { users: 1, teams: 1, players: 0, events: 0, games: 0, measurements: 0 } } });
    });
    await page.goto("/");
    await expect(page).toHaveURL(/\/einrichtung$/);
    await page.getByLabel("Einrichtungscode").fill("falsch");
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByText("Der Einrichtungscode stimmt nicht.")).toBeVisible();
    await page.getByLabel("Einrichtungscode").fill("ABCD");
    await page.getByRole("button", { name: "Weiter" }).click();

    await page.getByRole("radio", { name: "Eigener Verein" }).click();
    await page.getByLabel("Name des Vereins").fill("EC Eigen");
    await page.getByRole("radio", { name: "Testverein" }).click();
    await page.getByLabel("Datei auswählen").setInputFiles({ name: "testverein.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    // /qa 25.12.: Umschalten verwirft weder die Eingaben noch die geprüfte Datei.
    await page.getByRole("radio", { name: "Eigener Verein" }).click();
    await expect(page.getByLabel("Name des Vereins")).toHaveValue("EC Eigen");
    await expect(page.getByLabel("Passwort für alle Testkonten")).toBeHidden();
    await page.getByRole("radio", { name: "Testverein" }).click();
    await page.getByLabel("Passwort für alle Testkonten").fill("nur-zum-testen-1");
    await page.getByRole("button", { name: "Testverein anlegen" }).click();
    await expect(page.getByRole("heading", { name: "„EC Datei“ ist angelegt" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Als Greta Beispiel anmelden/ })).toBeVisible();
    expect(sent.map((x) => [x.code, x.apply])).toEqual([["ABCD", false], ["ABCD", true]]);
  });

  test("eine eingerichtete Installation zeigt die Anmeldung, nicht die Einrichtung", async ({ page }) => {
    await page.goto("/einrichtung");
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
  });
});
