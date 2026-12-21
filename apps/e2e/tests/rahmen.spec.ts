import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

test.describe("Arbeitsplatz-Rahmen und Vereinsfarbe (M9)", () => {
  test("Seitenleiste zeigt je Rolle nur, was sie braucht; Verwaltung liegt unter „Verein“", async ({ page }) => {
    await login(page, users.admin);
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    // Designkonzept 18.12. und Usability-Review 21.12. (U1): Trainerstab und Verein starten bei „Heute“.
    await expect(page).toHaveURL(/\/start$/);
    await expect(side.getByRole("link", { name: "Heute" })).toHaveAttribute("aria-current", "page");
    await expect(side.getByRole("search")).toBeVisible();
    await expect(side.getByRole("link", { name: /Mein Konto/ })).toBeVisible();
    // Vereinfachung 21.12.: keine „bald“-Einträge, Leistungsmodule unter „Leistung“, Verwaltung auf der Sammelseite „Verein“.
    await expect(side.getByRole("link", { name: "Training" })).toBeVisible();
    await expect(side.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);
    await expect(side.getByText(/bald/)).toHaveCount(0);
    await side.getByRole("link", { name: "Verein", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Verein" })).toBeVisible();
    for (const entry of ["Verwaltung", "Stammdaten", "Wer ist wer", "Einstellungen"]) {
      await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${entry}`) })).toBeVisible();
    }

    await page.getByRole("button", { name: "Abmelden" }).click();
    await login(page, users.parent);
    await expect(page).toHaveURL(/\/me$/);
    await expect(side.getByRole("link")).toHaveText(["Termine", "Kalender", /Mitteilungen/, "Team", /Mein Konto/]);
    await expect(side.getByText("Training")).toHaveCount(0);
    // M16 Teil C: Eltern erreichen den Teamvergleich über „Team“ (nur eigenes Kind, außer der Trainerstab gibt das Team frei).
    await side.getByRole("link", { name: "Team", exact: true }).click();
    await expect(page.getByRole("main").getByRole("link", { name: /^Tests/ })).toHaveAttribute("href", "/tests/vergleich");
  });

  test("Handy: Menü oben mit Abmelden, Eltern haben die Tabs Termine, Kalender, Mitteilungen und Team", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await login(page, users.parent);
    await expect(page.getByText("Hallo Petra Elternteil.")).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Bereiche" });
    await expect(tabs.getByRole("link")).toHaveText(["Termine", "Kalender", /Mitteilungen/, "Team"]); // M12: Zahl ungelesener Mitteilungen am Tab möglich
    await page.getByRole("button", { name: "Menü" }).click();
    await page.getByRole("menuitem", { name: /Mein Konto/ }).click();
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
