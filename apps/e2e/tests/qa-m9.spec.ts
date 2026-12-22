import { expect, test } from "@playwright/test";
import { login, users, openInvite } from "../helpers";

/** /qa M9 (14.12.): Meldungen stehen dort, wo man gerade ist, und sind deutsch. */
test.describe("QA M9: Meldungen", () => {
  test("ISSUE-001: ohne Verbindung kommt eine deutsche Meldung statt „Failed to fetch“, die Antwort bleibt offen", async ({ page }) => {
    await login(page, users.parent1);
    await page.route("**/api/events/*/rsvp*", (r) => r.abort());
    const card = page.locator("main section").filter({ has: page.getByRole("button", { name: "Nein" }) }).first();
    await card.getByRole("button", { name: "Nein" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Keine Verbindung. Bitte prüfe das Internet und versuche es erneut." })).toBeVisible();
    await expect(page.getByText("Failed to fetch")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Nein", pressed: true })).toHaveCount(0);
  });

  test("ISSUE-003: Einladen ohne Kind meldet den Fehler am Formular", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await openInvite(page);
    const form = page.getByRole("form", { name: "Person einladen" });
    await form.getByLabel("Name", { exact: true }).fill("Ohne Kind");
    await form.getByLabel("E-Mail", { exact: true }).fill("ohne-kind@dummy.test");
    await form.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(form.getByRole("alert")).toHaveText("Bitte mindestens ein Kind auswählen.");
  });

  test("ISSUE-002: Neuer Spieler meldet den Erfolg im Formular, das zum Weitererfassen offen bleibt", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("button", { name: "Neuer Spieler" }).click();
    const form = page.getByRole("form", { name: "Spieler anlegen" });
    await form.getByLabel("Vorname").fill("Quentin");
    await form.getByLabel("Nachname").fill("Erfasst");
    await form.getByLabel("Geburtsdatum").fill("2015-03-03");
    await form.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(form.getByRole("status")).toContainText("Quentin Erfasst angelegt.");
    await expect(form.getByLabel("Vorname")).toBeFocused();
    await expect(form.getByLabel("Vorname")).toHaveValue("");
    await form.getByRole("button", { name: "Fertig" }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Quentin Erfasst/ })).toBeVisible();
  });
});
