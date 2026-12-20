import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

// Regression: /qa Pilotstart (16.12.), Bericht openhockey/qa-16-12-pilotstart/ in den Projektdateien.
test.describe("QA Pilotstart", () => {
  // Regression: ISSUE-001 — Konto ohne Verein (archiviert) sah „Kalender“ und dort „Dazu fehlt dir die Berechtigung.“
  // Found by /qa on 2026-12-16
  test("ISSUE-001: Konto ohne Verein sieht keinen Kalender, sondern einen Hinweis", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    const person = page.getByRole("group", { name: "Elternteil 7", exact: true });
    await person.getByRole("button", { name: "Rollen ändern" }).click();
    await person.getByRole("button", { name: "Aus dem Verein entfernen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Entfernen", exact: true }).click();
    await expect(page.getByRole("group", { name: "Elternteil 7", exact: true })).toHaveCount(0);
    await forgetSession(page);

    await login(page, "eltern7@dummy.test");
    await expect(page.getByText("Dein Konto gehört zu keinem Verein (mehr)")).toBeVisible();
    await expect(page.getByRole("link", { name: "Kalender", exact: true })).toHaveCount(0);
    const forbidden: string[] = [];
    page.on("response", (r) => { if (r.status() === 403 && r.url().includes("/events")) forbidden.push(r.url()); });
    await page.goto("/kalender");
    await expect(page.getByText("Dein Konto gehört zu keinem Verein (mehr), darum gibt es hier keine Termine.")).toBeVisible();
    await expect(page.getByText("Dazu fehlt dir die Berechtigung.")).toHaveCount(0);
    expect(forbidden).toEqual([]);
  });
});
