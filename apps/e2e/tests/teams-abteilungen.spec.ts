import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** M14 Teil A+B: Abteilungen über Teams, Trainerstab mit Zeitraum (geplant, beendet, Historie). */

const inDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

test.describe("M14: Abteilungen und Trainerstab mit Zeitraum", () => {
  test("Admin legt eine Abteilung an, ordnet U11 zu, die Teamliste gruppiert; danach wieder ohne Abteilung", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Teams" }).click();
    await page.getByRole("textbox", { name: "Neue Abteilung" }).fill("Nachwuchs E2E");
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(page.getByText("Abteilung „Nachwuchs E2E“ angelegt.")).toBeVisible();

    await page.getByLabel("Abteilung von U11 A").selectOption({ label: "Nachwuchs E2E" });
    await expect(page.getByText("U11 A gehört jetzt zu Nachwuchs E2E.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Nachwuchs E2E" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Ohne Abteilung" })).toBeVisible();

    // Kalender gruppiert die Teamauswahl nach Abteilung
    await page.goto("/kalender");
    await expect(page.locator('optgroup[label="Nachwuchs E2E"] option', { hasText: "U11 A" })).toHaveCount(1);

    // Aufräumen für die folgenden Specs
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Teams" }).click();
    await page.getByLabel("Abteilung von U11 A").selectOption({ label: "Ohne Abteilung" });
    await expect(page.getByText("U11 A gehört zu keiner Abteilung mehr.")).toBeVisible();
  });

  test("Trainerstab geplant aufnehmen, Eintrag löschen; laufenden herausnehmen landet unter „Früher“", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Teams" }).click();
    const form = page.getByRole("form", { name: "Trainerstab ergänzen" });
    await form.getByLabel("Team").selectOption({ label: "U13 A" });
    await form.getByLabel("Aufgabe").selectOption({ label: "Betreuer" });
    await form.getByLabel("Name oder E-Mail suchen").fill("manager@");
    await form.getByLabel("Person").selectOption({ label: "Maria Manager (manager@dummy.test)" });
    await form.getByLabel("Beginn (optional)").fill(inDays(14));
    await form.getByRole("button", { name: "Zum Trainerstab" }).click();
    await expect(page.getByText(/Maria Manager wird ab .* Betreuer von U13 A\./)).toBeVisible();
    const planned = page.getByRole("list", { name: "Geplanter Trainerstab U13 A" });
    await expect(planned.getByText("geplant")).toBeVisible();
    await planned.getByRole("button", { name: "Geplanten Eintrag von Maria Manager in U13 A löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByText("Geplanter Eintrag von Maria Manager gelöscht.")).toBeVisible();
    await expect(planned).toHaveCount(0);

    // Ab sofort aufnehmen, dann herausnehmen: bleibt als Historie
    await form.getByLabel("Team").selectOption({ label: "U13 A" });
    await form.getByLabel("Aufgabe").selectOption({ label: "Betreuer" });
    await form.getByLabel("Name oder E-Mail suchen").fill("manager@");
    await form.getByLabel("Person").selectOption({ label: "Maria Manager (manager@dummy.test)" });
    await form.getByRole("button", { name: "Zum Trainerstab" }).click();
    await expect(page.getByText("Maria Manager ist jetzt Betreuer von U13 A.")).toBeVisible();
    await page.getByRole("button", { name: "Maria Manager aus dem Trainerstab von U13 A nehmen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Herausnehmen" }).click();
    await expect(page.getByText("Maria Manager ist nicht mehr im Trainerstab von U13 A.")).toBeVisible();
    await page.getByText(/Früher im Trainerstab/).first().click();
    await expect(page.getByText(/Maria Manager: Betreuer, .* bis /)).toBeVisible();
  });
});
