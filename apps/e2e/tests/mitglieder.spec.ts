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
