import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

// Regression: /qa Design Teil 3–5 (18.12.), Bericht openhockey/qa-18-12-design-teil3-5/ in den Projektdateien.
test.describe("QA Design Teil 3–5", () => {
  // Regression: ISSUE-002 — /konto/eltern ohne eigenen Spieler war eine leere Seite
  // Found by /qa on 2026-12-18
  test("ISSUE-002: Eltern-Zugriff ohne eigenen Spieler erklärt, für wen es ihn gibt", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/eltern");
    await expect(page.getByText("Den Eltern-Zugriff gibt es nur für Athleten mit eigenem Konto.")).toBeVisible();
  });

  // Regression: ISSUE-003/004 — Speichern war ohne Änderung aktiv (Einwilligungstext erhöhte dabei die Version)
  // Found by /qa on 2026-12-18
  test("ISSUE-004: Kontaktdaten und Einwilligungstext speichern erst nach einer Änderung", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/konto/kontakt");
    const form = page.getByRole("form", { name: "Kontaktdaten" });
    const save = form.getByRole("button", { name: "Speichern", exact: true });
    await expect(save).toBeDisabled();
    await form.getByText("E-Mail in der Kontaktliste zeigen").click();
    await expect(save).toBeEnabled();
    await form.getByText("E-Mail in der Kontaktliste zeigen").click();
    await expect(save).toBeDisabled();
    await form.getByLabel("Telefon (optional)").fill("0171 1234567");
    await expect(save).toBeEnabled();
    await expect(page.getByRole("button", { name: "Lizenzen speichern" })).toBeDisabled();
    await page.getByRole("button", { name: "Lizenz hinzufügen" }).click();
    await expect(page.getByRole("button", { name: "Lizenzen speichern" })).toBeEnabled();
    await forgetSession(page);

    await login(page, users.admin);
    await page.goto("/verwaltung/datenschutz");
    const text = page.getByRole("button", { name: "Text speichern" });
    await expect(text).toBeDisabled();
    await page.getByRole("textbox", { name: "Einwilligungstext" }).fill("Platzhalter für einen geprüften Einwilligungstext.");
    await expect(text).toBeEnabled();
  });
});
