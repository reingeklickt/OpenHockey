import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * M29 Teil A: Admin schaltet Finanzen und Rechnungen ein, pflegt die Angaben des Vereins, schreibt eine Rechnung bis zum PDF, trägt eine
 * Zahlung ein und storniert. Zwei Klicks auf „Ausstellen“ geben eine Rechnung. Fristen, Sperre nach einer Sicherung, Mandantentrennung
 * und Datenschutz prüft apps/api/src/m29.test.ts.
 */
const LONG = "Verein zur Förderung des Nachwuchssports in Musterstadt und Umgebung gemeinnützige GmbH & Co. KG";
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

test("M29: Angaben pflegen, Rechnung ausstellen, bezahlen und stornieren", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
  await login(page, users.admin);
  await page.goto("/verwaltung/module");
  for (const name of [/^Finanzen Kern/, /^Rechnungen Rechnungen/]) { const mod = page.getByRole("checkbox", { name }); await mod.click(); await expect(mod).toBeChecked(); }
  await page.reload();
  // In der Seitenleiste heißt der erste Eintrag im Abschnitt „Finanzen“ kurz „Überblick“.
  await page.getByRole("complementary", { name: "Hauptnavigation" }).locator('a[href="/finanzen"]').click();
  await expect(page.getByRole("heading", { level: 1, name: "Finanzen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bis zur ersten Rechnung" })).toBeVisible();

  // Fehlende Pflichtangaben nennt das Formular, statt still nichts zu tun.
  await page.goto("/finanzen/rechnungen/neu");
  await page.getByRole("button", { name: "Ausstellen", exact: true }).click();
  await expect(alert(page).filter({ hasText: "Der Empfänger fehlt." })).toBeVisible();
  await expect(alert(page).filter({ hasText: "Die Anschrift des Vereins fehlt." })).toBeVisible();

  await page.goto("/finanzen/einstellungen");
  await page.getByRole("region", { name: "Angaben des Vereins" }).getByRole("button", { name: "Ändern" }).click();
  const club = page.getByRole("form", { name: "Angaben des Vereins" });
  await club.getByLabel("Name des Vereins").fill("Dummy e. V.");
  await club.getByLabel("Straße und Hausnummer").fill("Eisweg 1");
  await club.getByLabel("Postleitzahl").fill("12345");
  await club.getByLabel("Ort").fill("Musterstadt");
  await club.getByLabel("Steuernummer").fill("27/123/45678");
  await club.getByRole("button", { name: "Speichern" }).click();
  await expect(club).toBeHidden();
  await page.getByRole("button", { name: "Umsatzsteuer festlegen" }).click();
  const tax = page.getByRole("form", { name: "Umsatzsteuer festlegen" });
  await tax.getByLabel("Gilt ab").fill("2020-01-01");
  await tax.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gilt jetzt")).toBeVisible();
  await page.getByRole("button", { name: "Bankkonto hinzufügen" }).click();
  const bank = page.getByRole("form", { name: "Bankkonto hinzufügen" });
  await bank.getByLabel("IBAN").fill("DE89 3704 0044 0532 0130 01");
  await bank.getByRole("button", { name: "Speichern" }).click();
  await expect(alert(page)).toBeVisible();
  await bank.getByLabel("IBAN").fill("DE89 3704 0044 0532 0130 00");
  await bank.getByRole("button", { name: "Speichern" }).click();
  await expect(bank).toBeHidden();
  await shot("einstellungen");

  await page.goto("/finanzen/rechnungen/neu");
  await page.getByLabel("Empfänger").fill(LONG);
  await page.getByRole("button", { name: "Neu anlegen" }).click();
  const party = page.getByRole("form", { name: "Neu anlegen" });
  await expect(party.getByLabel("Name")).toHaveValue(LONG); // nicht auf die Länge der Suche gekürzt (#502)
  await party.getByLabel("Name").fill("Muster Werbung GmbH");
  await party.getByLabel("Straße und Hausnummer").fill("Hauptstraße 5");
  await party.getByLabel("Postleitzahl").fill("54321");
  await party.getByLabel("Ort").fill("Beispielstadt");
  await party.getByRole("button", { name: "Anlegen" }).click();
  await expect(party).toBeHidden();
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  await page.getByLabel("Leistung von").fill(day);
  await page.getByLabel("Wofür").fill("Bandenwerbung");
  const price = page.getByLabel("Einzelpreis netto");
  await price.pressSequentially("-5");
  await price.blur();
  await expect(price).toHaveValue("-5");
  await expect(page.getByText("Der Preis kann nicht negativ sein")).toBeVisible();
  await price.fill("1.000,00");
  await expect(page.getByText("1.190,00 €")).toBeVisible();
  await shot("entwurf");
  let issues = 0;
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/issue")) issues++; });
  await page.getByRole("button", { name: "Ausstellen", exact: true }).click();
  await page.getByRole("button", { name: "Rechnung ausstellen" }).dblclick();
  const number = `${day.slice(0, 4)}-0001`;
  await expect(page.getByRole("heading", { level: 1, name: `Rechnung ${number}` })).toBeVisible();
  expect(issues).toBe(1);
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PDF laden" }).click()]);
  expect(pdf.suggestedFilename()).toBe(`Rechnung-${number}.pdf`);
  expect(readFileSync(await pdf.path()).subarray(0, 5).toString()).toBe("%PDF-");
  if (process.env.SHOTS) await pdf.saveAs(`${process.env.SHOTS}/rechnung.pdf`);
  await shot("rechnung");

  await page.getByRole("button", { name: "Zahlung eintragen" }).click();
  const pay = page.getByRole("form", { name: "Zahlung eintragen" });
  await pay.getByLabel("Betrag").fill("190,00");
  await pay.getByRole("button", { name: "Eintragen" }).click();
  await expect(page.getByText("Teilweise bezahlt")).toBeVisible();
  await page.goto("/finanzen");
  await expect(page.getByText("1.000,00 €").first()).toBeVisible();
  await shot("ueberblick");

  await page.goto("/finanzen/rechnungen");
  await expect(page.getByRole("link", { name: number }).first()).toBeVisible();
  await shot("rechnungen");
  await page.getByRole("link", { name: number }).first().click();
  await page.getByRole("button", { name: "Rechnung stornieren" }).click();
  const cancel = page.getByRole("form", { name: "Rechnung stornieren" });
  await cancel.getByLabel("Grund").fill("Falscher Empfänger");
  await cancel.getByRole("button", { name: "Rechnung stornieren" }).click();
  await expect(page.getByText("Storniert", { exact: true }).first()).toBeVisible();
  await shot("storniert");
  await page.goto("/finanzen");
  await page.getByRole("link", { name: /Zahler mit Guthaben/ }).click();
  await expect(page.getByRole("link", { name: /Muster Werbung GmbH/ })).toContainText("190,00 €");

  // Am Handy schiebt sich nichts zur Seite.
  await page.setViewportSize({ width: 320, height: 720 });
  for (const path of ["/finanzen", "/finanzen/rechnungen", "/finanzen/rechnungen/neu", "/finanzen/einstellungen", "/finanzen/zahler"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 }).or(page.getByRole("main").getByRole("searchbox")).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
    await shot(`handy${path.replaceAll("/", "-")}`);
  }

  // Ohne das Recht gibt es weder den Menüpunkt noch die Seite.
  await forgetSession(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, users.coach);
  await page.goto("/finanzen");
  await expect(page.getByText(/nur mit dem passenden Recht/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("M29: nach einer eingespielten Sicherung erst prüfen, dann wieder ausstellen", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  await login(page, users.admin);
  // Entwurf, der der verlorenen Rechnung entspricht.
  await page.goto("/finanzen/rechnungen");
  await page.getByRole("link", { name: /-0001$/ }).first().click();
  await page.getByRole("button", { name: "Als Vorlage nehmen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Entwurf einer Rechnung" })).toBeVisible();
  // Den Zeitraum übernimmt die Vorlage nicht.
  await page.getByLabel("Leistung von").fill(today);
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Der Entwurf ist gespeichert.")).toBeVisible();

  const DB = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  const { rows: [club] } = await client.query("select club_id as id from finance_settings limit 1");
  await client.end();
  const year = Number(today.slice(0, 4)), lost = `${year}-0003`;
  const list = [{ type: "begin" }, { type: "club", id: club.id, payments: 1 }, { type: "series", clubId: club.id, kind: "invoice", year, last: 3 }, { type: "invoice", clubId: club.id, year, seq: 3, issuedOn: today, gross: 119_000, cancels: null }, { type: "end" }];
  execFileSync("pnpm", ["exec", "tsx", "src/finance-hold.ts"], { cwd: join(import.meta.dirname, "../../api"), env: { ...process.env, DATABASE_URL: DB }, input: list.map((x) => JSON.stringify(x)).join("\n") + "\n" });

  await page.reload();
  await expect(page.getByRole("button", { name: "Ausstellen", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Jetzt prüfen" }).click();
  await expect(page.getByText("Letzte bekannte Nummer")).toBeVisible();
  const finish = page.getByRole("button", { name: "Prüfung abschließen" });
  await expect(finish).toBeDisabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pruefen.png`, fullPage: true });
  await page.getByRole("button", { name: `${lost} neu erfassen` }).click();
  const again = page.getByRole("form", { name: "Neu erfassen" });
  await expect(again.getByLabel("Entwurf")).toBeVisible();
  await again.getByRole("button", { name: "Neu erfassen" }).click();
  await expect(page.getByRole("heading", { name: "Diese Rechnungen fehlen" })).toBeHidden();
  await finish.click();
  await expect(page.getByRole("heading", { level: 1, name: "Finanzen", exact: true })).toBeVisible();
  await page.goto("/finanzen/rechnungen");
  await expect(page.getByRole("link", { name: lost }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
