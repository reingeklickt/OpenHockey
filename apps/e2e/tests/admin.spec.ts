import { expect, test } from "@playwright/test";
import { forgetSession, linkIn, login, users, waitForMail, openClubArea, openInvite } from "../helpers";

test.describe("Verwaltung", () => {
  test("Admin lädt ein Elternteil ein, die Person legt ein Passwort fest und sieht das Kind", async ({ page }) => {
    const email = "neu-eltern@dummy.test";
    await login(page, users.admin);
    await openClubArea(page, "Verwaltung");
    await openInvite(page);
    await page.getByLabel("Name", { exact: true }).fill("Nora Neu");
    await page.getByLabel("E-Mail", { exact: true }).fill(email);
    await page.getByRole("checkbox", { name: "Greta Test" }).check(); // U11
    await page.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Einladung per E-Mail verschickt.");
    await expect(page.getByText("Nora Neu").first()).toBeVisible();
    await expect(page.getByText(/eingeladen/).first()).toBeVisible();

    const mail = await waitForMail(email, "Einladung zu EC Dummy Eisbären");
    await forgetSession(page);
    await page.goto(linkIn(mail, "reset-password"));
    await expect(page).toHaveURL(/\/reset\?token=/);
    await page.getByLabel("Neues Passwort").fill("einladung-passwort-1");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page).toHaveURL(/\/$/);

    await login(page, email, "einladung-passwort-1");
    await expect(page.getByText("Hallo Nora Neu.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Verein", exact: true })).toHaveCount(0);
  });

  test("Eltern und Trainer haben keinen Zugang zur Verwaltung", async ({ page }) => {
    for (const email of [users.parent, users.coach]) {
      await login(page, email);
      await page.goto("/vereinsbereich");
      await expect(page.getByRole("main").getByRole("link", { name: /^Verwaltung/ })).toHaveCount(0);
      await page.goto("/admin");
      await expect(page.getByText("Nur für Admins.")).toBeVisible();
      await page.getByRole("button", { name: "Abmelden" }).click();
      await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible(); // Weiterleitung abwarten
    }
  });

  test("Admin eines anderen Vereins sieht keine Personen dieses Vereins", async ({ page }) => {
    await login(page, users.foreignAdmin);
    await page.goto("/admin");
    await expect(page.getByText("Admin Fremdverein")).toBeVisible();
    await expect(page.getByText("Petra Elternteil")).toHaveCount(0);
    await expect(page.getByText("Tom Trainer")).toHaveCount(0);
  });

  test("Admin gibt der Teammanagerin die Rolle Kaderverantwortlich und entzieht sie wieder", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    const card = page.getByRole("group", { name: "Maria Manager", exact: true });
    await card.getByRole("button", { name: "Rollen ändern" }).click();
    await card.getByLabel("Vereinsrolle").selectOption({ label: "Kaderverantwortlich" }); // steht oben, Admin fragt zusätzlich nach
    await card.getByRole("button", { name: "Rolle geben" }).click();
    const toasts = page.getByRole("region", { name: "Meldungen" });
    await expect(toasts).toContainText("Maria Manager ist jetzt Kaderverantwortlich.");
    await expect(card).toContainText("Kaderverantwortlich");
    await card.getByRole("button", { name: "Rollen ändern" }).click();
    await card.getByRole("button", { name: "Kaderverantwortlich entziehen" }).click();
    await expect(toasts).toContainText("Maria Manager ist nicht mehr Kaderverantwortlich.");
    await expect(card).not.toContainText("Kaderverantwortlich");
    // Entziehen lässt sich in der Meldung zurücknehmen.
    await toasts.getByRole("button", { name: "Rückgängig" }).click();
    await expect(card).toContainText("Kaderverantwortlich");
    // Admin vergeben fragt nach; Abbrechen ändert nichts.
    await card.getByRole("button", { name: "Rollen ändern" }).click();
    await card.getByLabel("Vereinsrolle").selectOption({ label: "Admin" });
    await card.getByRole("button", { name: "Rolle geben" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Abbrechen" }).click();
    await card.getByRole("button", { name: "Kaderverantwortlich entziehen" }).click();
    await expect(card).not.toContainText("Admin");
    // Die eigene Person lässt sich nicht aus dem Verein entfernen (dafür gibt es „Konto löschen“).
    const self = page.getByRole("group", { name: "Alex Admin", exact: true });
    await self.getByRole("button", { name: "Rollen ändern" }).click();
    await expect(self.getByRole("button", { name: "Aus dem Verein entfernen" })).toHaveCount(0);
  });

  test("Personen suchen, filtern und mehreren auf einmal eine Rolle geben (mit Rückgängig)", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    const filters = page.getByRole("search", { name: "Personen filtern" });
    await expect(page.getByText(/\d+ Personen, \d+ eingeladen/)).toBeVisible();
    await filters.getByLabel("Personen suchen").fill("trainer");
    await expect(page.getByRole("group", { name: "Tom Trainer", exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Alex Admin", exact: true })).toHaveCount(0);
    await filters.getByLabel("Personen suchen").fill("");
    await filters.getByLabel("Team").selectOption({ label: "U13 A" });
    await expect(page.getByRole("group", { name: "Petra Elternteil", exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Tom Trainer", exact: true })).toHaveCount(0);
    await filters.getByLabel("Team").selectOption({ label: "Alle Teams" });

    const e1 = page.getByRole("group", { name: "Elternteil 1", exact: true });
    const e2 = page.getByRole("group", { name: "Elternteil 2", exact: true });
    await e1.getByRole("checkbox", { name: "Elternteil 1 auswählen" }).check();
    await e2.getByRole("checkbox", { name: "Elternteil 2 auswählen" }).check();
    const bar = page.getByRole("group", { name: "Sammelaktion" });
    await expect(bar).toContainText("2 Personen ausgewählt");
    await bar.getByLabel("Aktion").selectOption({ label: "Kaderverantwortlich geben" });
    await bar.getByRole("button", { name: "Ausführen" }).click();
    const toasts = page.getByRole("region", { name: "Meldungen" });
    await expect(toasts).toContainText("Kaderverantwortlich geben: 2 Personen geändert.");
    await expect(e1).toContainText("Kaderverantwortlich");
    await expect(e2).toContainText("Kaderverantwortlich");
    await toasts.getByRole("button", { name: "Rückgängig" }).click();
    await expect(e1).not.toContainText("Kaderverantwortlich");
    await expect(e2).not.toContainText("Kaderverantwortlich");
  });

  test("Sammelaktion Einladung erneut senden fragt nach, weil Mails rausgehen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    // Nur Personen mit offener Einladung bekommen die Mail (/qa Verwaltung ISSUE-001): erst jemanden einladen.
    await openInvite(page);
    await page.getByLabel("Name", { exact: true }).fill("Sammel Neu");
    await page.getByLabel("E-Mail", { exact: true }).fill("sammel-neu@dummy.test");
    await page.getByRole("checkbox", { name: "Hannes Probe" }).check();
    await page.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Einladung per E-Mail verschickt.");
    await page.getByRole("group", { name: "Sammel Neu", exact: true }).getByRole("checkbox").check();
    const bar = page.getByRole("group", { name: "Sammelaktion" });
    await bar.getByRole("button", { name: "Ausführen" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Einladung an 1 Person erneut senden?");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(bar).toContainText("1 Person ausgewählt");
  });

  test("Rechte-Übersicht zeigt, wer was darf", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await page.getByRole("button", { name: "Rechte-Übersicht anzeigen" }).click();
    await expect(page.getByRole("heading", { name: "Admin (ganzer Verein)" })).toBeVisible();
    await expect(page.getByText("Über Teamwechsel entscheiden")).toBeVisible();
    await page.getByLabel("Rolle wählen").selectOption({ label: "Teammanager (eigenes Team)" });
    await expect(page.getByRole("heading", { name: "Teammanager (eigenes Team)" })).toBeVisible();
    await expect(page.getByText("Über Teamwechsel entscheiden")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Ohne Rolle" })).toBeVisible();
  });
});
