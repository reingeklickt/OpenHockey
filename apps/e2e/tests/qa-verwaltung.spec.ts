import { expect, test } from "@playwright/test";
import { login, users, openInvite } from "../helpers";

// Regression: /qa Verwaltung (14.12.), Bericht openhockey/qa-14-12-verwaltung/ in den Projektdateien.
test.describe("QA Verwaltung", () => {
  test("ISSUE-001: Sammel-Einladung geht nur an Personen mit offener Einladung, nicht an aktive Konten", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    const bar = page.getByRole("group", { name: "Sammelaktion" });
    // Nur aktive Konten ausgewählt: keine Mail, klarer Hinweis statt Rückfrage.
    await page.getByRole("group", { name: "Elternteil 4", exact: true }).getByRole("checkbox").check();
    await bar.getByRole("button", { name: "Ausführen" }).click();
    await expect(bar.getByRole("alert")).toHaveText("Keine der ausgewählten Personen hat eine offene Einladung. Aktive Konten brauchen keine neue Einladung.");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // Gemischt: nur die eingeladene Person bekommt eine Mail.
    await openInvite(page);
    await page.getByLabel("Name", { exact: true }).fill("Offen Eingeladen");
    await page.getByLabel("E-Mail", { exact: true }).fill("offen-eingeladen@dummy.test");
    await page.getByRole("checkbox", { name: "Ida Muster" }).check();
    await page.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Einladung per E-Mail verschickt.");
    await page.getByRole("group", { name: "Offen Eingeladen", exact: true }).getByRole("checkbox").check();
    await page.getByRole("group", { name: "Elternteil 4", exact: true }).getByRole("checkbox").check();
    await expect(bar).toContainText("2 Personen ausgewählt");
    await bar.getByRole("button", { name: "Ausführen" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Einladung an 1 Person erneut senden?");
    await expect(dialog).toContainText("1 Person hat schon ein aktives Konto und bekommt keine.");
    await dialog.getByRole("button", { name: "Senden" }).click();
    await expect(page.getByRole("region", { name: "Meldungen" })).toContainText("Einladung erneut an 1 Person geschickt.");
  });

  test("ISSUE-003: Admin nimmt eine Person in den Trainerstab auf und wieder heraus", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Teams" }).click();
    const form = page.getByRole("form", { name: "Trainerstab ergänzen" });
    await form.getByLabel("Team").selectOption({ label: "U13 A" });
    await form.getByLabel("Aufgabe").selectOption({ label: "Co-Trainer" });
    // #6: Die Auswahl zeigt Treffer der Suche auf dem Server (große Vereine), nicht eine feste Liste.
    await form.getByLabel("Name oder E-Mail suchen").fill("eltern5@");
    await expect(form.getByLabel("Person").locator("option")).toHaveCount(1);
    await form.getByLabel("Person").selectOption({ label: "Elternteil 5 (eltern5@dummy.test)" });
    await form.getByRole("button", { name: "Zum Trainerstab" }).click();
    await expect(page.getByText("Elternteil 5 ist jetzt Co-Trainer von U13 A.")).toBeVisible();
    const staff = page.getByRole("list", { name: "Trainerstab U13 A" });
    await expect(staff.getByRole("listitem").filter({ hasText: "Elternteil 5" })).toContainText("Co-Trainer");
    await staff.getByRole("button", { name: "Elternteil 5 aus dem Trainerstab von U13 A nehmen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Herausnehmen" }).click();
    await expect(page.getByText("Elternteil 5 ist nicht mehr im Trainerstab von U13 A.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Trainerstab U13 A" })).toHaveCount(0);
  });

  test("ISSUE-005: am Handy bleibt die Sammelaktion beim Scrollen über der Tab-Leiste sichtbar", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, users.admin);
    await page.goto("/admin");
    await page.getByRole("group", { name: "Elternteil 2", exact: true }).getByRole("checkbox").check();
    const bar = page.getByRole("group", { name: "Sammelaktion" });
    for (const y of [0, 600]) {
      await page.getByRole("heading", { name: "Alle Personen" }).scrollIntoViewIfNeeded();
      await page.mouse.wheel(0, y);
      await expect(bar).toBeInViewport();
      const barBox = (await bar.boundingBox())!;
      const tabs = (await page.getByRole("navigation", { name: "Bereiche" }).last().boundingBox())!;
      expect(barBox.y + barBox.height).toBeLessThanOrEqual(tabs.y);
    }
  });
});
