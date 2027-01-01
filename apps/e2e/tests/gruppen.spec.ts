import { expect, test } from "@playwright/test";
import { forgetSession, linkIn, login, users, waitForMail, openTeamArea, openInvite } from "../helpers";

/** M11 Module und Gruppen: Bereiche schalten, Gruppe aus Vorlage, Person aufnehmen, „Wer ist wer“, Betreuer im Trainerstab. */

test.describe("M11: Module und Gruppen", () => {
  test("Admin legt den Vorstand aus der Vorlage an, nimmt ein Elternteil auf; es sieht sich in „Wer ist wer“", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/gruppen");
    const form = page.getByRole("region", { name: "Neue Gruppe anlegen" });
    await form.getByLabel("Vorlage").selectOption({ label: "Vorstand" });
    await expect(form.getByLabel("Name")).toHaveValue("Vorstand");
    await form.getByRole("button", { name: "Gruppe anlegen" }).click();
    await expect(page.getByRole("heading", { level: 3, name: "Vorstand" })).toBeVisible();

    await page.getByRole("button", { name: "Bearbeiten" }).first().click();
    // Nach E-Mail suchen ist eindeutig (Personensuche der Verwaltung).
    await page.getByLabel("Person aus dem Verein aufnehmen").fill("eltern1@");
    await page.getByRole("list", { name: "Treffer" }).getByRole("button", { name: "Auswählen" }).first().click();
    await page.getByLabel("Funktion", { exact: true }).selectOption({ label: "Kasse" });
    await page.getByRole("button", { name: "Aufnehmen" }).click();
    await expect(page.getByText(/Kasse, seit/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await openTeamArea(page, "Wer ist wer");
    await expect(page).toHaveURL(/\/verein$/);
    await expect(page.getByRole("heading", { name: "Vorstand" })).toBeVisible();
    await expect(page.getByText("Kasse")).toBeVisible();
    // Eltern pflegen keine Gruppen
    await expect(page.getByRole("link", { name: "Gruppen" })).toHaveCount(0);
  });

  test("Bereich „Gruppen und Organigramm“ aus: Menü und Seite weg, wieder an: alles wieder da", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const area = page.getByRole("region", { name: "Module des Vereins" });
    await area.getByRole("checkbox", { name: /Gruppen und Organigramm/ }).click();
    await expect(area.getByText(/Gespeichert/)).toBeVisible();
    await page.goto("/gruppen");
    await expect(page.getByText(/Gruppen sind im Verein ausgeschaltet/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Wer ist wer" })).toHaveCount(0);

    await page.goto("/verwaltung/module");
    await page.getByRole("region", { name: "Module des Vereins" }).getByRole("checkbox", { name: /Gruppen und Organigramm/ }).click();
    await expect(page.getByRole("region", { name: "Module des Vereins" }).getByText(/Gespeichert/)).toBeVisible();
    await page.goto("/gruppen");
    await expect(page.getByRole("heading", { level: 3, name: "Vorstand" })).toBeVisible();
  });

  test("Trainerstab kennt die Funktion Betreuer", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await openInvite(page);
    const invite = page.getByRole("form", { name: "Person einladen" });
    await invite.getByLabel("Rolle", { exact: true }).selectOption({ label: "Trainerstab" });
    await expect(invite.getByText("Trainer, Co-Trainer, Teammanager oder Betreuer eines Teams.")).toBeVisible();
    await expect(invite.getByLabel("Aufgabe").locator("option", { hasText: "Betreuer" })).toHaveCount(1);
    await expect(invite.getByLabel("Aufgabe").locator("option", { hasText: "Teammanager" })).toHaveCount(1);
  });

  test("Einladung mit Gruppe: Funktion samt Gruppe auswählen, nach dem Annehmen steht die Person in der Gruppe", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await openInvite(page);
    const invite = page.getByRole("form", { name: "Person einladen" });
    await invite.getByLabel("Name", { exact: true }).fill("Sabine Schrift");
    await invite.getByLabel("E-Mail", { exact: true }).fill("schrift-e2e@dummy.test");
    await invite.getByLabel("Rolle", { exact: true }).selectOption({ label: "Nur Gruppe oder Amt" });
    // Zugeklappt sichtbar: Funktion und Gruppe stehen beide im Text der Option.
    const group = invite.getByLabel("Gruppe oder Amt");
    await group.selectOption({ label: "Schriftführung (Vorstand)" });
    await expect(group.locator("option:checked")).toHaveText("Schriftführung (Vorstand)");
    await invite.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(invite.getByText(/Einladung per E-Mail verschickt/)).toBeVisible();

    // Neues Konto: Passwort über den Link setzen, dann zeigt „Wer ist wer“ die Funktion.
    const mail = await waitForMail("schrift-e2e@dummy.test", "Einladung zu EC Dummy Eisbären");
    await forgetSession(page);
    await page.goto(linkIn(mail, "reset-password"));
    await page.getByLabel("Neues Passwort").fill("schrift-passwort-123");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page).toHaveURL(/\/$/);
    await login(page, "schrift-e2e@dummy.test", "schrift-passwort-123");
    await page.goto("/verein");
    await expect(page.getByRole("heading", { name: "Vorstand" })).toBeVisible();
    await expect(page.getByRole("main").getByText("Schriftführung", { exact: true })).toBeVisible();
  });
});
