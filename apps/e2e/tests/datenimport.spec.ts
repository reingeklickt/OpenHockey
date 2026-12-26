import { expect, test } from "@playwright/test";
import { login, openClubArea, users } from "../helpers";

/**
 * „Daten importieren“ (docs/Datenimport.md) in einem eigenen kleinen Testverein, damit die Zahlen der übrigen Tests stimmen:
 * Vorlage laden, Fehler in der Datei, Vorschau, Übernehmen, zweiter Lauf, Vereinswechsel im Profil. Alle Bereiche mit dem
 * großen Testverein prüft `apps/api/src/data-import.test.ts`.
 */
const PASSWORD = "nur-zum-testen-1";
const mail = `import${Date.now()}@datei.test`;
const club = {
  format: "openhockey-testverein", version: 1, referenceDate: "2026-12-01",
  tables: {
    users: { columns: ["id", "email", "name"], rows: [[1, mail, "Greta Beispiel"]] },
    clubs: { columns: ["id", "name"], rows: [[2, `EC Importheim ${Date.now()}`]] },
    club_roles: { columns: ["userId", "clubId", "role"], rows: [[1, 2, "admin"]] },
  },
};
const csv = (text: string) => ({ name: "datei.csv", mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });

test("Admin liest Teams, Kader und Vereinswechsel aus CSV-Dateien ein", async ({ page }) => {
  await login(page, users.admin);
  const made = await page.request.post("/api/club/test-club-import", { data: { file: club, apply: true, password: PASSWORD } });
  expect(made.ok()).toBe(true);
  await login(page, mail, PASSWORD);
  await openClubArea(page, "Daten importieren");
  const kind = page.getByLabel("Was möchtest du einlesen?");
  const file = page.getByLabel("Datei auswählen");
  await expect(kind).toHaveValue("teams");
  const loaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Vorlage herunterladen" }).click();
  expect((await loaded).suggestedFilename()).toBe("vorlage-teams.csv");

  await file.setInputFiles(csv("saison;saison_beginn;saison_ende;team\n2026/27;1. August;31.07.2027;U15\n"));
  await expect(page.getByText("Ein Fehler in der Datei. Es wird nichts übernommen.")).toBeVisible();
  await expect(page.getByText("Zeile 2: Spalte saison_beginn: Datum als TT.MM.JJJJ angeben")).toBeVisible();
  await expect(page.getByRole("button", { name: "Übernehmen" })).toBeDisabled();

  const teams = csv("saison;saison_beginn;saison_ende;wechselfrist_von;wechselfrist_bis;team;altersklasse\n2026/27;01.08.2026;31.07.2027;01.06.2026;31.08.2026;U15;U15\n");
  await file.setInputFiles(teams);
  await expect(page.getByText("Vorschau für datei.csv: 1 neu, 0 ergänzt, 0 schon vorhanden.")).toBeVisible();
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("Übernommen: 1 neu, 0 ergänzt, 0 schon vorhanden.")).toBeVisible();
  await file.setInputFiles(teams);
  await expect(page.getByText("0 neu, 0 ergänzt, 1 schon vorhanden.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Übernehmen" })).toBeDisabled();

  await kind.selectOption("players");
  await file.setInputFiles(csv("vorname;nachname;geburtsdatum;saison;team;nummer\nIda;Musterkind;14.03.2013;2026/27;U15;17\n"));
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText(/^Übernommen: 1 neu/)).toBeVisible();

  await kind.selectOption("transfers");
  await file.setInputFiles(csv("vorname;nachname;geburtsdatum;richtung;verein;datum\nIda;Musterkind;14.03.2013;Zugang;EHC Musterberg;15.10.2026\n"));
  await expect(page.getByText("Ida Musterkind: Der 15.10.2026 liegt in keiner Wechselfrist")).toBeVisible();
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText(/^Übernommen: 1 neu/)).toBeVisible();

  await page.goto("/stammdaten");
  await page.getByRole("button", { name: "Saisons" }).or(page.getByRole("radio", { name: "Saisons" })).or(page.getByRole("tab", { name: "Saisons" })).first().click();
  await expect(page.getByText(/Wechselfrist .* bis .*2026/)).toBeVisible();
  await page.goto("/kader");
  await page.getByRole("link", { name: /Ida Musterkind/ }).first().click();
  await expect(page.getByText("Zugang von EHC Musterberg")).toBeVisible();
  await page.getByRole("button", { name: "Vereinswechsel EHC Musterberg entfernen" }).click();
  await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Entfernen" }).click();
  await expect(page.getByText("Kein Vereinswechsel eingetragen.")).toBeVisible();
  await page.getByRole("button", { name: "Vereinswechsel eintragen" }).click();
  const form = page.getByRole("form", { name: "Vereinswechsel eintragen" });
  await form.getByLabel("Richtung").selectOption("out");
  await form.getByLabel("Anderer Verein").fill("SC Wolkenstadt");
  await form.getByLabel("Datum").fill("2026-08-10");
  await form.getByRole("button", { name: "Eintragen" }).click();
  await expect(page.getByText("Abgang zu SC Wolkenstadt")).toBeVisible();
});

test("Trainer finden den Import nicht", async ({ page }) => {
  await login(page, users.coach);
  await page.goto("/import");
  await expect(page.getByText("Nur für Admins.")).toBeVisible();
});
