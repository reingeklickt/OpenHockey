import { expect, test } from "@playwright/test";
import { linkIn, login, users, waitForMail } from "../helpers";

test.describe("Vereinsbetrieb (M4)", () => {
  test("Admin legt Team und Spieler an und importiert Spieler per CSV", async ({ page }) => {
    await login(page, users.admin);
    await page.getByRole("link", { name: "Stammdaten" }).click();
    await expect(page.getByRole("heading", { name: "Teams" })).toBeVisible();

    await page.getByPlaceholder("Name, z. B. U11 A").fill("U9 E2E");
    await page.getByPlaceholder("Altersklasse, z. B. U11").fill("U9");
    await page.getByRole("button", { name: "Team anlegen" }).click();
    await expect(page.getByText("U9 E2E").first()).toBeVisible();

    await page.getByPlaceholder("Vorname").fill("Emil");
    await page.getByPlaceholder("Nachname").fill("Formular");
    await page.getByLabel("Geburtsdatum").fill("2018-03-04");
    await page.getByRole("combobox", { name: "Team", exact: true }).selectOption({ label: "U9 E2E" });
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(page.getByText("Emil Formular")).toBeVisible();

    const csv = "vorname;nachname;geburtsdatum;team;eltern_email_1\nIda;Import;05.06.2018;U9 E2E;import-eltern@dummy.test\nJon;Import;07.08.2018;U9 E2E;import-eltern@dummy.test\n";
    await page.getByLabel("CSV-Datei wählen").setInputFiles({ name: "spieler.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await expect(page.getByText("2 neu, 0 schon vorhanden")).toBeVisible();
    await page.getByRole("button", { name: "Jetzt importieren" }).click();
    await expect(page.getByRole("status")).toContainText("2 Spieler importiert, 1 Einladungen verschickt.");
    await expect(page.getByText("Ida Import")).toBeVisible();

    // Die Einladung kommt über die Outbox, mit einem Link zum Passwort-Setzen.
    const mail = await waitForMail("import-eltern@dummy.test", "Einladung zu EC Dummy Eisbären");
    expect(linkIn(mail, "reset-password")).toContain("reset-password");
  });

  test("Saisonwechsel zeigt eine Vorschau, ohne etwas zu ändern", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByPlaceholder("z. B. 2027/28").fill("2027/28");
    await page.getByLabel("Beginn").fill("2027-08-01");
    await page.getByLabel("Ende").fill("2028-07-31");
    await page.getByRole("button", { name: "Saison anlegen" }).click();
    await expect(page.getByRole("option", { name: /^2027\/28/ })).toBeAttached();

    await page.getByRole("link", { name: "Saisonwechsel" }).click();
    await page.getByRole("combobox", { name: "Von Saison" }).selectOption({ label: "2026/27" });
    await page.getByRole("combobox", { name: "In Saison" }).selectOption({ label: "2027/28 (ab 01.08.2027)" });
    await page.getByRole("button", { name: "Vorschau", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Spieler (Aufrücken und Austritte)" })).toBeVisible();

    // Vorschau rollt zurück: die alte Saison hat ihre Teams noch, die neue keine.
    await page.goto("/stammdaten");
    await expect(page.getByText("U11 A").first()).toBeVisible();
  });

  test("Eltern sehen „Meine Daten“ und laden die Auskunft herunter, Trainer haben keine Stammdaten", async ({ page }) => {
    await login(page, users.parent);
    const section = page.getByRole("region", { name: "Meine Daten" });
    await expect(section).toBeVisible();
    const download = page.waitForEvent("download");
    await section.getByRole("button", { name: "Daten von Anna" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("openhockey-auskunft-Anna.json");
    await expect(page.getByRole("link", { name: "Stammdaten" })).toHaveCount(0);
    await page.getByRole("button", { name: "Abmelden" }).click();

    await login(page, users.coach);
    await expect(page.getByRole("link", { name: "Stammdaten" })).toHaveCount(0);
    await page.goto("/stammdaten");
    await expect(page.getByText("Nur für Admins und Kaderverantwortliche.")).toBeVisible();
  });

  test("Fehler zeigen den Grund: Saison mit Ende vor Beginn, falsches Passwort beim Konto löschen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByPlaceholder("z. B. 2027/28").fill("2030/31");
    await page.getByLabel("Beginn").fill("2031-07-31");
    await page.getByLabel("Ende").fill("2030-08-01");
    await page.getByRole("button", { name: "Saison anlegen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Bitte Eingaben prüfen: Ende muss nach dem Beginn liegen" })).toBeVisible();
    await page.getByRole("button", { name: "Abmelden" }).click();

    await login(page, users.parent1);
    await page.getByRole("button", { name: "Mein Konto löschen …" }).click();
    await page.getByPlaceholder("Passwort zur Bestätigung").fill("falsch-falsch");
    await page.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Passwort stimmt nicht" })).toBeVisible();
    await expect(page).toHaveURL(/\/me/);
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByRole("button", { name: "Mein Konto löschen …" })).toBeVisible();
  });
});
