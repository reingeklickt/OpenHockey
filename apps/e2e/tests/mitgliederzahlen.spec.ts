import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** M27 Teil E: Nummern eintragen, Zahlen zum Stichtag ansehen, Lücke finden, Bestandsmeldung herunterladen. Zählregeln, Rechte und festgehaltene Zahlen prüft apps/api/src/m27e.test.ts. */
test("M27 E: Zahlen und Bestandsmeldung", async ({ page }) => {
  const errors: string[] = [], year = new Date().getFullYear();
  page.on("pageerror", (e) => errors.push(e.message));
  const fitsPhone = async (shot: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-handy.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await login(page, users.admin);
  for (const m of ["members", "member_reports"]) expect((await page.request.put(`/api/club/modules/${m}`, { data: { enabled: true } })).ok()).toBe(true);
  const type = (await (await page.request.get("/api/member-settings")).json()).types[0].id as string;
  for (const [lastName, birthDate, gender] of [["Zahlenfrau", `${year - 50}-06-01`, "f"], ["Zahlenlos", "1990-02-02", null]] as const) {
    const made = await page.request.post("/api/address-entries", { data: { kind: "person", firstName: "Zoe", lastName, birthDate, gender, membership: { typeId: type, validFrom: `${year - 25}-01-01`, validTo: null } } });
    expect(made.ok(), await made.text()).toBe(true);
  }

  await page.goto("/verwaltung/module/member_reports");
  const form = page.getByRole("form", { name: "Nummern für die Bestandsmeldung" });
  await form.getByLabel("Nummer des Vereins beim Landessportbund").fill("123456");
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  await fitsPhone("nummern");

  await page.goto("/mitglieder");
  await page.getByRole("link", { name: /^Zahlen und Bestandsmeldung/ }).click();
  await page.getByLabel("Stichtag").fill(`${year}-01-01`);
  await expect(page.getByRole("heading", { name: `Bestand am 01.01.${year}` })).toBeVisible();
  await expect(page.getByRole("table", { name: "Nach Alter" })).toBeVisible();
  await expect(page.getByRole("region", { name: `Runde Geburtstage ${year}` }).getByRole("link", { name: /Zoe Zahlenfrau/ })).toContainText("50 Jahre");
  await expect(page.getByRole("region", { name: `Jubiläen ${year}` }).getByRole("link", { name: /Zoe Zahlenlos/ })).toContainText("25 Jahre dabei");
  const report = page.getByRole("region", { name: "Bestandsmeldung", exact: true });
  await report.getByText(/ohne Geschlecht$/).click();
  await expect(report.getByRole("link", { name: "Zoe Zahlenlos" }).first()).toBeVisible();
  await fitsPhone("zahlen");

  await report.getByLabel(/^Ansprechperson/).fill("Kai Muster");
  await report.getByLabel(/^Ich habe die fehlenden Angaben gesehen/).check();
  const file = page.waitForEvent("download");
  await report.getByRole("button", { name: "Datei herunterladen" }).click();
  const download = await file;
  expect(download.suggestedFilename()).toBe(`bestandsmeldung-${year}-01-01.xml`);
  const xml = readFileSync(await download.path(), "utf8");
  expect(xml).toContain("<Nummer>123456</Nummer>");
  expect(xml).toContain("<Ansprechpartner>Kai Muster</Ansprechpartner>");
  expect(xml).toMatch(/<Jahrgang>1990<\/Jahrgang>\s*<AnzahlM>0<\/AnzahlM>\s*<AnzahlW>0<\/AnzahlW>\s*<AnzahlD>0<\/AnzahlD>\s*<AnzahlO>1<\/AnzahlO>/);
  expect(xml).not.toContain("Zahlenlos");

  await login(page, users.coach);
  await page.goto("/mitglieder/zahlen");
  await expect(page.getByText(/sehen nur Admins und Personen mit dem Recht dazu/)).toBeVisible();
  expect(errors).toEqual([]);
});
