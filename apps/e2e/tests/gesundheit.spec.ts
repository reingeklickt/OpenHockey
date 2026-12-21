import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * v0.9.0 Teil J: Admin schaltet Gesundheit ein, ein Elternteil willigt für Ben ein und sieht das (leere) Protokoll, der Trainer
 * sieht unter „Gesundheit“ nur die Spielfähigkeit ohne Details und ohne Link zum Spieler. Erfassen mit `health:record`
 * (Gruppe „Physio“), Protokoll jedes Lesezugriffs, Auskunft und Löschfristen prüft apps/api/src/v090j.test.ts.
 */
test.describe("v0.9.0 Teil J: Gesundheit", () => {
  test("einschalten, einwilligen, Trainer sieht nur Spielfähigkeit", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/einstellungen");
    const mod = page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ });
    await mod.click();
    await expect(mod).toBeChecked();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto/gesundheit");
    const consent = page.getByRole("region", { name: "Einwilligung Gesundheit" });
    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(consent.getByText("Gilt.", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Protokoll von Ben Beispiel" }).getByText("Noch hat niemand außer dir gelesen.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Einträge von Ben Beispiel" }).getByText("Keine Einträge.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/start");
    await page.getByRole("complementary", { name: "Hauptnavigation" }).getByRole("link", { name: "Leistung", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: /^Gesundheit/ }).first().click();
    await expect(page).toHaveURL(/\/gesundheit$/);
    await expect(page.getByRole("heading", { name: /ohne Angabe/ })).toBeVisible();
    await expect(page.getByRole("list").filter({ hasText: "Ben Beispiel" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toHaveCount(0);
    await expect(page.getByText(/nur die Spielfähigkeit/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/einstellungen");
    await page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ })).not.toBeChecked();
  });
});
