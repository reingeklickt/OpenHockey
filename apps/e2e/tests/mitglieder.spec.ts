import { expect, test } from "@playwright/test";
import { forgetSession, login, openClubArea, users } from "../helpers";

/**
 * M27 Teil A: Admin schaltet „Mitglieder und Adressen“ ein, legt ein Kind mit Mitgliedschaft und eine sorgeberechtigte Person an, trägt den
 * Austritt ein und findet das Kind unter den Ehemaligen. Rechte, Zeiträume und Löschlauf prüft apps/api/src/m27.test.ts.
 */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test("M27: Mitglied anlegen, Sorgeberechtigte ergänzen, Austritt eintragen", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, users.admin);
  await page.goto("/mitglieder");
  await expect(page.getByText(/Mitglieder ist in deinem Verein ausgeschaltet/)).toBeVisible();
  await page.goto("/verwaltung/module");
  const mod = page.getByRole("checkbox", { name: /^Mitglieder und Adressen/ });
  await mod.click();
  await expect(mod).toBeChecked();

  await page.reload();
  await openClubArea(page, "Mitglieder");
  await expect(page.getByText("Noch keine Mitglieder.")).toBeVisible();
  await page.getByRole("button", { name: "Eintrag anlegen" }).click();
  const form = page.getByRole("form", { name: "Eintrag anlegen" });
  await form.getByLabel("Vorname").fill("Mia");
  await form.getByLabel("Nachname").fill("Mitglied");
  await form.getByLabel("Geburtsdatum", { exact: true }).fill(day(-10 * 365));
  await form.getByLabel("Straße und Hausnummer").fill("Eisweg 4");
  await form.getByLabel("Ort", { exact: true }).fill("Musterstadt");
  await form.getByRole("button", { name: "Anlegen" }).click();
  // Ohne Grund für die Speicherung nimmt OpenHockey den Eintrag nicht an, die Eingaben bleiben stehen.
  await expect(form.getByText(/Wofür ist die Adresse gespeichert/)).toBeVisible();
  await expect(form.getByLabel("Vorname")).toHaveValue("Mia");
  await form.getByLabel("Mitgliedschaft", { exact: true }).selectOption({ label: "Aktiv" });
  await form.getByLabel("Eintritt").fill(day(-400));
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mia Mitglied" })).toBeVisible();
  const url = page.url();

  await page.getByRole("button", { name: "Neue sorgeberechtigte Person" }).click();
  const parent = page.getByRole("form", { name: "Sorgeberechtigte Person für Mia Mitglied" });
  await parent.getByLabel("Vorname").fill("Max");
  await parent.getByLabel("Nachname").fill("Mitglied");
  await parent.getByRole("button", { name: "Anschrift von Mia Mitglied übernehmen" }).click();
  await expect(parent.getByLabel("Straße und Hausnummer")).toHaveValue("Eisweg 4");
  await parent.getByRole("button", { name: "Anlegen" }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("region", { name: "Sorgeberechtigte" }).getByRole("link", { name: "Max Mitglied" })).toBeVisible();

  await page.getByRole("button", { name: /^Austritt eintragen/ }).click();
  const exit = page.getByRole("form", { name: "Austritt eintragen" });
  await exit.getByLabel("Letzter Tag").fill(day(-2));
  await exit.getByRole("button", { name: "Austritt eintragen" }).click();
  await expect(page.getByText(/Dieser Eintrag hat keinen Grund mehr/)).toBeVisible();

  await page.goto("/mitglieder");
  await expect(page.getByText("Noch keine Mitglieder.")).toBeVisible();
  await page.getByLabel("Wer", { exact: true }).selectOption({ label: "Ehemalige Mitglieder" });
  await expect(page.getByRole("link", { name: /Mia Mitglied/ })).toBeVisible();
  await expect(page).toHaveURL(/status=former/);
  await page.goto("/suche?q=Mitglied");
  await expect(page.getByRole("link", { name: /Max Mitglied/ })).toBeVisible();

  // Eigenes Feld anlegen und am Eintrag ausfüllen.
  await page.goto("/verwaltung/module/members");
  await page.getByRole("button", { name: "Feld hinzufügen" }).click();
  const field = page.getByRole("form", { name: "Feld hinzufügen" });
  await field.getByLabel("Name").fill("Trikotgröße");
  await field.getByLabel("Art des Felds").selectOption({ label: "Auswahl" });
  await field.getByLabel("Auswahl", { exact: true }).fill("S\nM");
  await field.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Trikotgröße")).toBeVisible();
  await page.goto(url);
  await page.getByRole("button", { name: "Angaben bearbeiten" }).click();
  const edit = page.getByRole("form", { name: "Angaben bearbeiten" });
  await edit.getByLabel("Trikotgröße").selectOption({ label: "M" });
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Trikotgröße")).toBeVisible();
  await expect(edit).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 720 });

  await forgetSession(page);
  await login(page, users.coach);
  await page.goto("/mitglieder");
  await expect(page.getByText(/denen eine Gruppe das Recht dazu gibt/)).toBeVisible();

  // Aufräumen für die folgenden Tests.
  await forgetSession(page);
  await login(page, users.admin);
  const all = await (await page.request.get("/api/address-entries?status=all")).json() as { entries: { id: string }[] };
  for (const x of all.entries) expect((await page.request.delete(`/api/address-entries/${x.id}`)).ok()).toBe(true);
  await page.goto("/verwaltung/module");
  await mod.click();
  await expect(mod).not.toBeChecked();
  expect(errors).toEqual([]);
});

test("M27 B: einlesen, Liste herunterladen und speichern, mehrere ändern, Doppelte zusammenführen, aus dem Kader übernehmen", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, users.admin);
  expect((await page.request.put("/api/club/modules/members", { data: { enabled: true } })).ok()).toBe(true);
  /** Am Handy darf keine Seite seitlich laufen. */
  const fitsPhone = async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.setViewportSize({ width: 1280, height: 720 });
  };

  await page.goto("/mitglieder");
  await page.getByRole("link", { name: /Aus einer Tabelle einlesen/ }).click();
  await expect(page.getByLabel("Was möchtest du einlesen?")).toHaveValue("members");
  const csv = `mitgliedsnummer;vorname;nachname;geburtsdatum;telefon;mitgliedsart;eintritt;austritt;familie;ort
41;Tilda;Eisbach;02.03.1980;+49 000 11;Aktiv;01.02.2020;;Eisbach;Talsee
;Tilda;Eisbach;;;Passiv;01.02.2015;31.12.2018;;Altstadt
;Ole;Eisbach;05.06.2011;;Aktiv;01.02.2020;;Eisbach;Talsee
;Uwe;Ehemals;05.06.1971;;Aktiv;01.02.2001;31.12.2005;;Talsee\n`;
  const file = (body: string) => page.locator('input[type="file"]').setInputFiles({ name: "kartei.csv", mimeType: "text/csv", buffer: Buffer.from(body) });
  await file(csv);
  await expect(page.getByText(/Uwe Ehemals ist seit 31.12.2005 ausgetreten und wird übersprungen/)).toBeVisible();
  await expect(page.getByText(/2 neu, 0 ergänzt/)).toBeVisible();
  // Zweite Tilda: auch seit Jahren ausgetreten. Für das Zusammenführen unten kommt sie mit laufender Mitgliedschaft.
  await file(csv.replace("31.12.2018", ""));
  await expect(page.getByText(/3 neu, 0 ergänzt/)).toBeVisible();
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText(/Übernommen: 3 neu/)).toBeVisible();

  await page.goto("/mitglieder");
  await expect(page.getByText("3 Einträge", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Liste herunterladen" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "3 Einträge herunterladen" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^mitglieder-\d{4}-\d\d-\d\d\.csv$/);
  await page.getByLabel("Wer", { exact: true }).selectOption({ label: "Alle Einträge" });
  await page.getByLabel("Name der Liste").fill("Alle mit Nummer");
  await page.getByRole("button", { name: "Als Liste speichern" }).click();
  await expect(page.getByLabel("Gespeicherte Liste")).toBeVisible();
  await fitsPhone();
  await page.goto("/mitglieder");
  await page.getByLabel("Gespeicherte Liste").selectOption({ label: "Alle mit Nummer" });
  await expect(page.getByLabel("Wer", { exact: true })).toHaveValue("all");

  await page.getByRole("button", { name: "Mehrere ändern" }).click();
  const bulk = page.getByRole("form", { name: "Mehrere Einträge ändern" });
  await bulk.getByLabel("Was soll sich ändern?").selectOption({ label: "Kennzeichen setzen" });
  await bulk.getByLabel("Kennzeichen", { exact: true }).selectOption({ label: "Spender" });
  await bulk.getByRole("button", { name: "Vorschau" }).click();
  await expect(bulk.getByText(/3 von 3 Einträgen werden geändert/)).toBeVisible();
  await fitsPhone();
  await bulk.getByRole("button", { name: "3 Einträge ändern" }).click();
  await expect(bulk).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Spender/ })).toHaveCount(3);

  await page.getByRole("link", { name: /Doppelte Einträge/ }).click();
  const pair = page.getByRole("region", { name: "Tilda Eisbach" });
  await expect(pair.getByRole("definition").filter({ hasText: "Altstadt" })).toBeVisible();
  await fitsPhone();
  await pair.getByLabel("Mitgliedsnummer").selectOption({ label: "41" });
  await pair.getByRole("button", { name: "Zusammenführen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zusammenführen" }).click();
  await expect(page.getByText("Keine doppelten Einträge gefunden.")).toBeVisible();

  await page.goto("/mitglieder");
  await page.getByRole("link", { name: /Aus dem Kader übernehmen/ }).click();
  const adopt = page.getByRole("form", { name: "Aus dem Kader übernehmen" });
  await expect(adopt.getByRole("button", { name: /Athleten übernehmen/ })).toBeVisible();
  await fitsPhone();
  const all = adopt.getByLabel(/^Alle \d+ auswählen/);
  await all.check();
  await adopt.getByLabel("Eintritt (optional)").fill(day(-30));
  await adopt.getByRole("button", { name: /Athleten übernehmen/ }).click();
  await expect(page.getByText("Alle Athleten haben einen Eintrag.")).toBeVisible();

  // Aufräumen für die folgenden Tests.
  for (let left = true; left;) {
    const { entries } = await (await page.request.get("/api/address-entries?status=all")).json() as { entries: { id: string }[] };
    for (const x of entries) expect((await page.request.delete(`/api/address-entries/${x.id}`)).ok()).toBe(true);
    left = entries.length > 0;
  }
  for (const x of await (await page.request.get("/api/entry-lists")).json() as { id: string }[]) await page.request.delete(`/api/entry-lists/${x.id}`);
  expect((await page.request.put("/api/club/modules/members", { data: { enabled: false } })).ok()).toBe(true);
  expect(errors).toEqual([]);
});
