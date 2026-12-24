import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * v0.9.0 Teil G: Admin schaltet Belastung (und den gemeinsamen Schalter für Minderjährige) ein, der Trainer richtet die Abfrage
 * nach Training und Spiel ein, ein Elternteil willigt ein, der Trainer sieht die Teamübersicht und stellt die Berechnung ein.
 * Antworten und Rechnen deckt apps/api/src/v090g.test.ts ab (braucht einen beendeten Termin). Am Ende wird das Modul wieder
 * ausgeschaltet, damit wellness.spec.ts nur seine eigene Einwilligung sieht.
 */
test.describe("v0.9.0 Teil G: Belastung", () => {
  test("einschalten, einrichten, einwilligen, Übersicht und Einstellungen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/einstellungen");
    const mod = page.getByRole("checkbox", { name: /^Belastung Nach Training/ });
    await mod.click();
    await expect(mod).toBeChecked();
    await expect(page.getByText(/Gespeichert/).first()).toBeVisible();
    await page.reload();
    const minors = page.getByRole("checkbox", { name: /Wellness und Belastung auch für Minderjährige/ });
    await expect(minors).toBeVisible();
    if (!(await minors.isChecked())) {
      await minors.click();
      await expect(page.getByText("Gespeichert.").first()).toBeVisible();
    }
    await expect(minors).toBeChecked();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung"); // Vereinfachung 21.12.: Einrichten unter „Leistung“
    await expect(page.getByRole("heading", { name: "Belastung", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Abfrage einrichten" }).click();
    await expect(page.getByText(/^0 von \d+ eingewilligt$/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    await expect(page.getByRole("heading", { name: "Einwilligung Belastung" })).toBeVisible();
    await page.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(page.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Belastung von Ben" })).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung");
    await expect(page.getByText(/^1 von \d+ eingewilligt$/)).toBeVisible();
    await page.getByRole("link", { name: /Belastung im Team/ }).click();
    await expect(page.getByText(/Noch keine Werte/)).toBeVisible();
    await page.getByRole("radio", { name: "Einfacher Durchschnitt" }).click();
    await page.getByLabel(/Über diesem Wert: mehr als sonst/).fill("1.2");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Über diesem Wert: mehr als sonst/)).toHaveValue("1,2");
    // /review PR 219: mehr als zwei Nachkommastellen standen gerundet im Feld, das nächste Speichern änderte die Grenze still.
    await page.getByLabel(/Über diesem Wert: mehr als sonst/).fill("1,304");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Über diesem Wert: mehr als sonst/)).toHaveValue("1,304");

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/einstellungen");
    await page.getByRole("checkbox", { name: /^Belastung Nach Training/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Belastung Nach Training/ })).not.toBeChecked();
  });
});
