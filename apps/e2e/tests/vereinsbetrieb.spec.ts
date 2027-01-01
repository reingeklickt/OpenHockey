import { expect, test } from "@playwright/test";
import { linkIn, login, PASSWORD, users, waitForMail, openClubArea } from "../helpers";

test.describe("Vereinsbetrieb (M4)", () => {
  test("Admin legt Team und Spieler an und importiert Spieler per CSV", async ({ page }) => {
    await login(page, users.admin);
    await openClubArea(page, "Stammdaten");
    // M9: Spieler, Teams und Saisons per Segmentschalter
    await page.getByRole("radio", { name: "Teams" }).click();
    await expect(page.getByRole("heading", { name: "Teams", exact: true })).toBeVisible();

    await page.getByLabel("Teamname").fill("U9 E2E");
    await page.getByLabel("Altersklasse").fill("U9");
    await page.getByRole("button", { name: "Team anlegen" }).click();
    await expect(page.getByText("U9 E2E").first()).toBeVisible();

    await page.getByRole("radio", { name: "Athleten" }).click();
    await page.getByRole("button", { name: "Neuer Athlet" }).click();
    await page.getByLabel("Vorname").fill("Emil");
    await page.getByLabel("Nachname").fill("Formular");
    await page.getByLabel("Geburtsdatum").fill("2018-03-04");
    await page.getByRole("combobox", { name: "Team", exact: true }).selectOption({ label: "U9 E2E" });
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    // Meldung („Emil Formular angelegt …“) und Listeneintrag enthalten beide den Namen: den Eintrag in der Liste prüfen.
    await expect(page.getByRole("button", { name: /^Emil Formular\b/ })).toBeVisible();

    await page.getByRole("button", { name: "Aus CSV importieren" }).click();
    const csv = "vorname;nachname;geburtsdatum;team;eltern_email_1\nIda;Import;05.06.2018;U9 E2E;import-eltern@dummy.test\nJon;Import;07.08.2018;U9 E2E;import-eltern@dummy.test\n";
    await page.getByLabel("CSV-Datei wählen").setInputFiles({ name: "spieler.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await expect(page.getByText("2 neu, 0 schon vorhanden")).toBeVisible();
    await page.getByRole("button", { name: "Jetzt importieren" }).click();
    await expect(page.getByRole("status")).toContainText("2 Athleten importiert, 1 Einladung verschickt.");
    await expect(page.getByText("Ida Import")).toBeVisible();

    // Die Einladung kommt über die Outbox, mit einem Link zum Passwort-Setzen.
    const mail = await waitForMail("import-eltern@dummy.test", "Einladung zu EC Dummy Eisbären");
    expect(linkIn(mail, "reset-password")).toContain("reset-password");
  });

  test("Saisonwechsel zeigt eine Vorschau, ohne etwas zu ändern", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Saisons" }).click();
    await page.getByLabel("Name", { exact: true }).fill("2027/28");
    await page.getByLabel("Beginn").fill("2027-08-01");
    await page.getByLabel("Ende").fill("2028-07-31");
    await page.getByRole("button", { name: "Saison anlegen" }).click();
    await expect(page.getByRole("option", { name: /^2027\/28/ })).toBeAttached();

    await openClubArea(page, "Saisonwechsel");
    await page.getByRole("combobox", { name: "Von Saison" }).selectOption({ label: "2026/27" });
    await page.getByRole("combobox", { name: "In Saison" }).selectOption({ label: "2027/28 (ab 01.08.2027)" });
    await page.getByRole("button", { name: "Vorschau", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Athleten (Aufrücken und Austritte)" })).toBeVisible();

    // Vorschau rollt zurück: die alte Saison hat ihre Teams noch, die neue keine.
    await page.goto("/stammdaten");
    await expect(page.getByText("U11 A").first()).toBeVisible();
  });

  test("Eltern sehen „Meine Daten“ und laden die Auskunft herunter, Trainer haben keine Stammdaten", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/daten");
    const section = page.getByRole("region", { name: "Meine Daten" });
    await expect(section).toBeVisible();
    const download = page.waitForEvent("download");
    await section.getByRole("button", { name: "Daten von Anna" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("openhockey-auskunft-Anna.json");
    await expect(page.getByRole("link", { name: "Verein", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Abmelden" }).click();
    // Abmelden leitet selbst auf die Anmeldung weiter; erst danach neu laden, sonst bricht page.goto die laufende Weiterleitung ab.
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();

    await login(page, users.coach);
    await page.goto("/vereinsbereich");
    await expect(page.getByRole("main").getByRole("link", { name: /^Stammdaten/ })).toHaveCount(0);
    await page.goto("/stammdaten");
    await expect(page.getByText("Nur für Admins und Kaderverantwortliche.")).toBeVisible();
  });

  test("Fehler zeigen den Grund: Saison mit Ende vor Beginn, falsches Passwort beim Konto löschen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Saisons" }).click();
    await page.getByLabel("Name", { exact: true }).fill("2030/31");
    await page.getByLabel("Beginn").fill("2031-07-31");
    await page.getByLabel("Ende").fill("2030-08-01");
    await page.getByRole("button", { name: "Saison anlegen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Bitte Eingaben prüfen: Ende muss nach dem Beginn liegen" })).toBeVisible();
    await page.getByRole("button", { name: "Abmelden" }).click();
    // Abmelden leitet selbst auf die Anmeldung weiter; erst danach neu laden, sonst bricht page.goto die laufende Weiterleitung ab.
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();

    await login(page, users.parent1);
    await page.goto("/konto/daten");
    await page.getByRole("button", { name: "Mein Konto löschen …" }).click();
    await page.getByLabel("Passwort zur Bestätigung").fill("falsch-falsch");
    await page.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Passwort stimmt nicht" })).toBeVisible();
    await expect(page).toHaveURL(/\/konto/);
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByRole("button", { name: "Mein Konto löschen …" })).toBeVisible();
  });

  // #67: Nach dem Löschen keine Anfrage mehr mit der alten Sitzung (vorher 401 und Umweg über ?next=), sondern eine Bestätigung.
  test("Konto löschen führt ohne Fehler zur Anmeldung mit Bestätigung", async ({ page }) => {
    await login(page, "eltern8@dummy.test");
    await page.goto("/konto/daten");
    const unauthorized: string[] = [];
    page.on("response", (r) => { if (r.status() === 401) unauthorized.push(r.url()); });
    await page.getByRole("button", { name: "Mein Konto löschen …" }).click();
    await page.getByLabel("Passwort zur Bestätigung").fill(PASSWORD);
    await page.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(page.getByText("Dein Konto ist gelöscht.")).toBeVisible();
    await expect(page).not.toHaveURL(/next=/);
    expect(unauthorized).toEqual([]);
  });
});
