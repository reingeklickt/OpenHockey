import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

test.describe("Arbeitsplatz-Rahmen und Vereinsfarbe (M9)", () => {
  test("Seitenleiste zeigt je Rolle nur erlaubte Bereiche, spätere Module als „bald“", async ({ page }) => {
    await login(page, users.admin);
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    await expect(side.getByRole("link", { name: "Verwaltung" })).toBeVisible();
    // Designkonzept 18.12.: Trainerstab und Verein starten bei „Heute“; „Meine Termine“ gehört dazu.
    await expect(side.getByRole("link", { name: "Heute" })).toHaveAttribute("aria-current", "page");
    await expect(side.getByRole("search")).toBeVisible();
    await expect(side.getByRole("link", { name: /Mein Konto/ })).toBeVisible();
    // M13/M16: Training und Tests sind gebaut und Links; spätere Module wie Gesundheit stehen als „bald“ ohne Link da.
    await expect(side.getByRole("link", { name: "Training" })).toBeVisible();
    await expect(side.getByRole("link", { name: "Tests" })).toBeVisible();
    await expect(side.getByText(/^Gesundheit/)).toBeVisible();
    await expect(side.getByRole("link", { name: /Gesundheit/ })).toHaveCount(0); // „bald“ ist kein Link

    await page.getByRole("button", { name: "Abmelden" }).click();
    await login(page, users.parent);
    await expect(side.getByRole("link", { name: "Termine" })).toBeVisible();
    await expect(side.getByText("Training")).toHaveCount(0);
    // M16 Teil C: Eltern erreichen den Teamvergleich (nur eigenes Kind, außer der Trainerstab gibt das Team frei).
    await expect(side.getByRole("link", { name: "Tests" })).toHaveAttribute("href", "/tests/vergleich");
    await expect(side.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);
  });

  test("Handy: Menü oben mit Abmelden, Eltern haben die Tabs Termine, Kalender, Mitteilungen und Mein Konto", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await login(page, users.parent);
    await expect(page.getByText("Hallo Petra Elternteil.")).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Bereiche" });
    await expect(tabs.getByRole("link")).toHaveText(["Termine", "Kalender", /Mitteilungen/, "Mein Konto"]); // M12: Zahl ungelesener Mitteilungen am Tab möglich
    await tabs.getByRole("link", { name: "Mein Konto" }).click();
    await expect(page.getByRole("heading", { name: "Mein Konto", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Menü" }).click();
    await page.getByRole("menuitem", { name: /Abmelden/ }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("Admin ändert die Vereinsfarbe: wirkt sofort, lässt sich rückgängig machen, ungültige Werte gehen nicht", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/einstellungen");
    const box = page.getByRole("region", { name: "Vereinsfarbe" });
    const tint = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tint").trim().toUpperCase());

    await box.getByLabel("Farbwert").fill("#12AB");
    await expect(box.getByRole("button", { name: "Farbe speichern" })).toBeDisabled();
    await expect(box.getByText(/Format #RRGGBB angeben/)).toBeVisible();

    await box.getByLabel("Farbwert").fill("#AA0000");
    await box.getByRole("button", { name: "Farbe speichern" }).click();
    await expect.poll(tint).toBe("#AA0000");
    await expect(page.getByText("Vereinsfarbe gespeichert")).toBeVisible();

    await page.reload();
    await expect.poll(tint).toBe("#AA0000"); // für alle, nach dem Laden von /me

    await page.getByRole("region", { name: "Vereinsfarbe" }).getByRole("button", { name: "Standardfarbe" }).click();
    await expect.poll(tint).toBe("#0B5CAD");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(tint).toBe("#AA0000");
    await page.getByRole("region", { name: "Vereinsfarbe" }).getByRole("button", { name: "Standardfarbe" }).click();
    await expect.poll(tint).toBe("#0B5CAD");
  });
});
