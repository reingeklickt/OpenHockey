import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

// Regression: /qa M14 Teams und Kader (17.12.), Bericht openhockey/qa-17-12-m14/ in den Projektdateien.
// ISSUE-001/002 (Zusage fällt weg) prüfen die API-Tests in apps/api/src/qa-m14.test.ts.
test.describe("QA M14", () => {
  // Regression: ISSUE-003 — vor dem Laden des Skripts schickte das Anmeldeformular E-Mail und Passwort per GET in die Adresszeile.
  // Found by /qa on 2026-12-17
  test("ISSUE-003: Anmelden und Passwort setzen senden nie per GET", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("form").filter({ has: page.getByLabel("Passwort", { exact: true }) })).toHaveAttribute("method", "post");
    await page.goto("/reset?token=x");
    const reset = page.locator("form").filter({ has: page.getByLabel("Neues Passwort", { exact: true }) });
    await expect(reset).toHaveAttribute("method", "post");
  });

  // Regression: ISSUE-004 — die Terminseite fragte für Eltern die Anwesenheit ab (403 in der Konsole).
  // Found by /qa on 2026-12-17
  test("ISSUE-004: Eltern-Terminseite fragt keine Anwesenheit ab", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/attendance")) calls.push(r.url()); });
    await login(page, users.parent);
    const link = page.locator('a[href^="/events/"]').first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(calls).toEqual([]);
  });
});
