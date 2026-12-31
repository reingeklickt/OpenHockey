import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** Theme 22.12.: Farbschema und Kontrast unter „Mein Konto“ → Darstellung, gespeichert nur auf dem Gerät. */
test.describe("Darstellung (Theme)", () => {
  test("Dunkel und hoher Kontrast wählen, bleibt nach Neuladen, zurück auf „Wie das Gerät“", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto");
    await page.getByRole("link", { name: /Darstellung/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Darstellung" })).toBeVisible();
    const html = page.locator("html");
    await expect(html).not.toHaveAttribute("data-theme", /.*/);

    await page.getByRole("radiogroup", { name: "Farbschema" }).getByRole("radio", { name: "Dunkel" }).click();
    await page.getByRole("radiogroup", { name: "Kontrast" }).getByRole("radio", { name: "Hoch" }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(html).toHaveAttribute("data-contrast", "more");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 16, 18)");

    // Papier bleibt hell, auch bei eigener Wahl „Dunkel“ (QA 31.12.: blasse Schrift auf Ausdrucken).
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(page.locator("body")).toHaveCSS("color", "rgb(0, 0, 0)");
    await page.emulateMedia({ media: "screen" });

    // Gilt sofort ab dem ersten Zeichnen der nächsten Seite (Skript im <head>), ohne Konto-Speicherung.
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("radiogroup", { name: "Farbschema" }).getByRole("radio", { name: "Dunkel" })).toBeChecked();

    await page.getByRole("radiogroup", { name: "Farbschema" }).getByRole("radio", { name: "Wie das Gerät" }).click();
    await page.getByRole("radiogroup", { name: "Kontrast" }).getByRole("radio", { name: "Wie das Gerät" }).click();
    await expect(html).not.toHaveAttribute("data-theme", /.*/);
    await expect(html).not.toHaveAttribute("data-contrast", /.*/);
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(242, 244, 246)");
    // Dasselbe, wenn das Gerät auf Dunkel steht.
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    await expect(page.locator("body")).toHaveCSS("color", "rgb(0, 0, 0)");
  });
});
