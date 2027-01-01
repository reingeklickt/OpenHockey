import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * Testverein aus einer Datei (docs/Testverein-Datei.md): Admin lädt eine kleine Datei hoch, sieht die Vorschau, legt den Verein an
 * und meldet sich als Testperson an. Den großen Testverein und alle Ablehnungen prüft `club-file.test.ts`.
 */
const PASSWORD = "nur-zum-testen-1";
const name = `EC Dateiheim ${Date.now()}`;
const mail = `chef${Date.now()}@datei.test`;
const content = {
  format: "openhockey-testverein", version: 1, referenceDate: "2026-12-01",
  tables: {
    users: { columns: ["id", "email", "name"], rows: [[1, mail, "Greta Beispiel"]] },
    clubs: { columns: ["id", "name"], rows: [[2, name]] },
    club_roles: { columns: ["userId", "clubId", "role"], rows: [[1, 2, "admin"]] },
    seasons: { columns: ["id", "clubId", "name", "startDate", "endDate"], rows: [[3, 2, "2026/27", "2026-08-01", "2027-07-31"]] },
    teams: { columns: ["id", "clubId", "seasonId", "name", "ageGroup"], rows: [[4, 2, 3, "U12 Datei", "U12"]] },
  },
};
const upload = (value: unknown) => ({ name: "testverein.json", mimeType: "application/json", buffer: Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8") });

test.describe.serial("Testverein aus einer Datei", () => {
  test("Admin prüft die Datei, legt den Testverein an, die Testperson meldet sich an", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/testverein");
    const box = page.getByRole("region", { name: "Testverein" });
    const input = box.getByLabel("Datei auswählen");

    await input.setInputFiles(upload("kein json"));
    await expect(box.getByText("Das ist keine Testverein-Datei.")).toBeVisible();
    const real = structuredClone(content);
    real.tables.users.rows[0]![1] = "person@verein.de";
    await input.setInputFiles(upload(real));
    await expect(box.getByText(/Nur erfundene Konten/)).toBeVisible();
    await expect(box.getByRole("button", { name: "Testverein anlegen" })).toHaveCount(0);

    await input.setInputFiles(upload(content));
    await expect(box.getByRole("heading", { name })).toBeVisible();
    await expect(box.getByText("1 Team, 0 Athleten, 1 Konto")).toBeVisible();
    await box.getByLabel("Passwort für alle Testkonten").fill(PASSWORD);
    await box.getByRole("button", { name: "Testverein anlegen" }).click();
    await expect(box.getByText(`„${name}“ ist angelegt.`)).toBeVisible();
    await expect(box.getByText(mail)).toBeVisible();

    await input.setInputFiles(upload(content));
    await expect(box.getByText(/gibt es hier schon/)).toBeVisible();

    await forgetSession(page);
    await login(page, mail, PASSWORD);
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test("Trainer sehen die Einstellungen nicht", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/verwaltung/testverein");
    await expect(page.getByText("Nur für Admins.")).toBeVisible();
    await expect(page.getByText("Testverein anlegen")).toHaveCount(0);
  });
});
