import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

// M8: Impressum und Datenschutz des Betreibers (IMPRINT_URL, PRIVACY_URL) stehen auf jeder Seite, auch ohne Anmeldung.
test.describe("Fußzeile Impressum und Datenschutz", () => {
  for (const path of ["/", "/forgot", "/invite?token=x"]) {
    test(`ohne Anmeldung auf ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Impressum" })).toHaveAttribute("href", "https://verein.example/impressum");
      await expect(page.getByRole("link", { name: "Datenschutz", exact: true })).toHaveAttribute("href", "https://verein.example/datenschutz");
      // AGPL-3.0: Link zum Quellcode (ohne SOURCE_URL das offizielle Repo).
      await expect(page.getByRole("link", { name: "Quellcode (AGPL-3.0)" })).toHaveAttribute("href", "https://github.com/reingeklickt/OpenHockey");
    });
  }

  test("angemeldet auf den Terminen", async ({ page }) => {
    await login(page, users.parent);
    await expect(page.getByRole("link", { name: "Impressum" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Datenschutz", exact: true })).toBeVisible();
  });
});

// Entwicklungshilfe: die laufende Version (Datei VERSION, dazu der Commit, wenn bekannt) steht auf der Startseite.
test("Startseite zeigt die Version", async ({ page }) => {
  const version = readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim();
  await page.goto("/");
  await expect(page.getByTestId("app-version")).toHaveText(new RegExp(`^OpenHockey v${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\([0-9a-f]{7}(-dirty)?\\))?$`));
});
