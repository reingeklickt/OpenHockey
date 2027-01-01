import { expect, test } from "@playwright/test";
import { forgetSession, linkIn, login, openClubArea, users, waitForMail } from "../helpers";

/**
 * M22: Admin schaltet „Partner“ ein, legt eine Praxis mit Ansprechperson und Absprache an, verknüpft die Gruppe „Physiotherapie“, lädt
 * ein und beendet die Zusammenarbeit. Danach sieht das Konto der Praxis die Gesundheitsseite nicht mehr. Rechte, Mandantentrennung
 * und Löschlauf prüft apps/api/src/m22.test.ts.
 */
const MAIL = "praxis-e2e@dummy.test", PASSWORT = "praxis-passwort-123";
const NAV = { name: "Hauptnavigation" };

test("M22: Partner anlegen, verknüpfen, einladen und mit Zugang beenden", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, users.admin);
  await page.goto("/partner");
  await expect(page.getByText(/Partner ist in deinem Verein ausgeschaltet/)).toBeVisible();
  await page.goto("/verwaltung/module");
  const mods = [page.getByRole("checkbox", { name: /^Partner Externe/ }), page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ })];
  for (const mod of mods) { await mod.click(); await expect(mod).toBeChecked(); }

  await page.reload();
  await openClubArea(page, "Partner");
  await page.getByRole("button", { name: "Partner anlegen" }).click();
  const form = page.getByRole("form", { name: "Partner anlegen" });
  await form.getByLabel("Name").fill("Praxis am Eis");
  await form.getByLabel("Webseite").fill("https://praxis.example");
  await form.getByLabel("Wer sieht den Partner?").selectOption({ label: "Alle im Verein (in „Wer ist wer“)" });
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Praxis am Eis" })).toBeVisible();
  const url = page.url();

  await page.getByRole("button", { name: "Ansprechperson hinzufügen" }).click();
  const person = page.getByRole("form", { name: "Ansprechperson hinzufügen" });
  await person.getByLabel("Name").fill("Pia Praxis");
  await person.getByLabel("Funktion").fill("Praxisleitung");
  await person.getByLabel("E-Mail").fill(MAIL);
  await person.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Praxisleitung")).toBeVisible();

  await page.getByRole("button", { name: "Absprache hinzufügen" }).click();
  const deal = page.getByRole("form", { name: "Absprache hinzufügen" });
  await deal.getByLabel("Titel").fill("Umgang mit Einträgen");
  await deal.getByLabel("Art", { exact: true }).selectOption({ label: "Datenschutz-Absprache" });
  await deal.getByLabel("Wo liegt das Original?").fill("Ordner Vorstand");
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await deal.getByLabel("Gültig bis").fill(soon);
  await deal.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("läuft bald ab")).toBeVisible();

  // Gruppe aus der Vorlage, gleich mit dem Partner verknüpft.
  await page.goto("/gruppen");
  const group = page.getByRole("region", { name: "Neue Gruppe anlegen" });
  await group.getByLabel("Vorlage").selectOption({ label: "Physiotherapie" });
  await group.getByLabel("Partner", { exact: true }).selectOption({ label: "Praxis am Eis" });
  await group.getByRole("button", { name: "Gruppe anlegen" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Physiotherapie" })).toBeVisible();
  await expect(group.getByLabel("Partner", { exact: true })).toHaveValue("");

  await page.goto(url);
  await page.getByRole("button", { name: "Einladen", exact: true }).click();
  await page.getByRole("form", { name: "Pia Praxis einladen" }).getByRole("button", { name: "Einladung senden" }).click();
  await expect(page.getByText("hat ein Konto")).toBeVisible();

  // Die Praxis setzt ihr Passwort und sieht die Gesundheit, aber keine Partner.
  const mail = await waitForMail(MAIL, "Einladung zu EC Dummy Eisbären");
  await forgetSession(page);
  await page.goto(linkIn(mail, "reset-password"));
  await page.getByLabel("Neues Passwort").fill(PASSWORT);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page).toHaveURL(/\/$/);
  await login(page, MAIL, PASSWORT);
  await expect(page.getByRole("complementary", NAV).getByRole("link", { name: "Leistung", exact: true })).toBeVisible();
  await page.goto("/gesundheit");
  await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toBeVisible();
  await page.goto("/partner");
  await expect(page.getByText(/denen eine Gruppe das Recht dazu gibt/)).toBeVisible();
  await page.goto("/verein");
  await expect(page.getByRole("heading", { name: "Partner: Praxis am Eis" })).toBeVisible();
  await expect(page.getByText("Umgang mit Einträgen")).toHaveCount(0);

  // Beenden nennt vorher, wer den Zugang verliert.
  await forgetSession(page);
  await login(page, users.admin);
  await page.goto(url);
  await page.getByRole("button", { name: "Zusammenarbeit beenden" }).click();
  const end = page.getByRole("form", { name: "Zusammenarbeit beenden" });
  await expect(end.getByText("Pia Praxis (Physiotherapie)")).toBeVisible();
  await end.getByRole("button", { name: "Zusammenarbeit beenden" }).click();
  await expect(page.getByText(/Die Zusammenarbeit ist seit dem .* beendet/)).toBeVisible();
  await expect(page.getByText("Gruppe, niemand eingetragen")).toBeVisible();

  await forgetSession(page);
  // Ohne Gruppe gehört das Konto zu keinem Verein mehr.
  await login(page, MAIL, PASSWORT);
  await expect(page.getByRole("complementary", NAV).getByRole("link", { name: "Leistung", exact: true })).toHaveCount(0);
  await page.goto("/gesundheit");
  await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toHaveCount(0);

  // Aufräumen für die folgenden Tests: Partner und Gruppe weg, Bereiche aus.
  await forgetSession(page);
  await login(page, users.admin);
  await page.goto(url);
  await page.getByRole("button", { name: "Löschen", exact: true }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  await expect(page).toHaveURL(/\/partner$/);
  await expect(page.getByText("Noch keine Partner eingetragen.")).toBeVisible();
  const groups = await (await page.request.get("/api/groups")).json() as { groups: { id: string; name: string }[] };
  const physio = groups.groups.find((g) => g.name === "Physiotherapie")!;
  expect((await page.request.delete(`/api/groups/${physio.id}`)).ok()).toBe(true);
  await page.goto("/verwaltung/module");
  for (const mod of mods) { await mod.click(); await expect(mod).not.toBeChecked(); }
  expect(errors).toEqual([]);
});
