import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

// M8: Impressum und Datenschutz des Betreibers (IMPRINT_URL, PRIVACY_URL) stehen auf jeder Seite, auch ohne Anmeldung.
test.describe("Fußzeile Impressum und Datenschutz", () => {
  for (const path of ["/", "/forgot", "/invite?token=x"]) {
    test(`ohne Anmeldung auf ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Impressum" })).toHaveAttribute("href", "https://verein.example/impressum");
      await expect(page.getByRole("link", { name: "Datenschutz", exact: true })).toHaveAttribute("href", "https://verein.example/datenschutz");
    });
  }

  test("angemeldet auf den Terminen", async ({ page }) => {
    await login(page, users.parent);
    await expect(page.getByRole("link", { name: "Impressum" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Datenschutz", exact: true })).toBeVisible();
  });
});
