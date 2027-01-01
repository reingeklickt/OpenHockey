import { expect, test } from "@playwright/test";
import { createEvent, login, users, waitForMail } from "../helpers";

/** M5: Diensttausch (Abgeben und Übernehmen) und Schalter für Erinnerungen. */
test.describe.serial("Diensttausch und Erinnerungen (M5)", () => {
  const where = `Eishalle M5 ${Date.now()}`;
  const openEvent = async (page: import("@playwright/test").Page) => {
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    await expect(page.getByRole("heading", { name: "Helferdienste" })).toBeVisible();
  };

  test("Trainer legt Dienst an, Elternteil trägt sich ein und gibt ab", async ({ page }) => {
    await login(page, users.coach);
    await createEvent(page, { location: where, days: 10 });
    await openEvent(page);
    await page.getByRole("button", { name: "Dienst anlegen" }).click();
    await page.getByLabel("Art", { exact: true }).fill("Kasse");
    await page.getByLabel("Plätze", { exact: true }).fill("1");
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(page.getByText("Kasse: 0 von 1 Plätzen belegt")).toBeVisible();

    await login(page, users.parent);
    await openEvent(page);
    await page.getByRole("button", { name: "Eintragen" }).click();
    await page.getByRole("button", { name: "Abgeben" }).click();
    await expect(page.getByText("Petra Elternteil (sucht Ersatz)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Angebot zurücknehmen" })).toBeVisible();
  });

  test("anderes Elternteil übernimmt, die abgebende Person bekommt eine Mail", async ({ page }) => {
    await login(page, users.parent1);
    await openEvent(page);
    await expect(page.getByRole("button", { name: "Voll" })).toBeDisabled();
    await page.getByRole("button", { name: "Übernehmen von Petra Elternteil" }).click();
    await expect(page.getByText("Kasse: 1 von 1 Plätzen belegt")).toBeVisible();
    await expect(page.getByText("Elternteil 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Austragen" })).toBeVisible();
    await waitForMail(users.parent, "Dienst übernommen", 40_000, "Elternteil 1");
    await waitForMail(users.parent1, "Dein Dienst: Kasse");
  });

  test("Schalter „Erinnerungen“ unter „Mein Konto“, Vorlaufzeiten für Admins", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/benachrichtigungen");
    const box = page.getByLabel(/Erinnerungen \(fehlende Zusage/);
    await expect(box).toBeChecked();
    // Der Schalter speichert und lädt die Seite neu, deshalb klicken statt uncheck()/check().
    await box.click();
    await expect(page.getByLabel(/Erinnerungen \(fehlende Zusage/)).not.toBeChecked();
    await page.getByLabel(/Erinnerungen \(fehlende Zusage/).click();
    await expect(page.getByLabel(/Erinnerungen \(fehlende Zusage/)).toBeChecked();

    await login(page, users.admin);
    await page.goto("/verwaltung/module/core");
    const section = page.getByRole("region", { name: "Erinnerungen" });
    await expect(section.getByLabel(/Zusage fehlt/)).toHaveValue("48");
    await section.getByLabel(/Offene Dienste/).fill("96");
    await section.getByRole("button", { name: "Speichern" }).click();
    await expect(section.getByRole("status")).toHaveText("Gespeichert.");
  });
});
