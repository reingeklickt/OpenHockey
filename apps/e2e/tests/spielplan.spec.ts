import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * M15 Teil C: Spieleübersicht mit Spielplan per CSV (Vorschau, Anlegen, kein Doppel beim zweiten Mal), Wettbewerb umbenennen,
 * Wertekatalog: Admin legt einen eigenen Knopf an und blendet ihn aus (Regeln für Standardwerte prüft m15c.test.ts).
 */

const YEAR = new Date().getFullYear() + 2;
const CSV = `datum;uhrzeit;gegner;heim;halle;wettbewerb\n03.10.${YEAR};18:00;EV Plan Nord;heim;Eishalle Plan;Liga Plan\n10.10.${YEAR};17:30;ERC Plan Süd;auswärts;;Liga Plan\n`;
const file = { name: "spielplan.csv", mimeType: "text/csv", buffer: Buffer.from(CSV, "utf8") };

test.describe.serial("M15: Spielplan und Katalog", () => {
  test("Trainer importiert den Spielplan und benennt den Wettbewerb um", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/spiele");
    const team = page.getByLabel("Team", { exact: true });
    if (await team.count()) await team.selectOption({ label: "U11 A" });
    await page.getByLabel("Spielplan als CSV wählen").setInputFiles(file);
    await expect(page.getByText("2 neu, 0 schon vorhanden")).toBeVisible();
    await page.getByRole("button", { name: "Spiele anlegen" }).click();
    await expect(page.getByText("2 Spiele angelegt.")).toBeVisible();
    await expect(page.getByRole("link", { name: /gegen EV Plan Nord/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /bei ERC Plan Süd/ })).toBeVisible();

    // Zweites Mal: nichts Neues
    await page.getByLabel("Spielplan als CSV wählen").setInputFiles(file);
    await expect(page.getByText("0 neu, 2 schon vorhanden")).toBeVisible();
    await expect(page.getByRole("button", { name: "Spiele anlegen" })).toHaveCount(0);

    const comps = page.getByRole("region", { name: "Wettbewerbe" });
    await comps.getByLabel("Name von Liga Plan").fill("Liga Plan Nord");
    await comps.getByRole("button", { name: "Liga Plan umbenennen", exact: true }).click();
    await expect(page.getByText("Wettbewerb umbenannt.")).toBeVisible();
    await expect(page.getByLabel("Name von Liga Plan Nord")).toBeVisible();
  });

  test("Admin legt einen eigenen Knopf an und blendet ihn aus, Trainer pflegt den Katalog nicht", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/statistik/katalog");
    await expect(page.getByRole("button", { name: "Tore umbenennen", exact: true })).toBeVisible();
    const form = page.getByRole("form", { name: "Eigenen Wert anlegen" });
    await form.getByLabel("Name").fill("Checks");
    await form.getByLabel(/^Kürzel/).fill("Ch");
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Wert angelegt.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Checks umbenennen", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Checks ausblenden" }).click();
    await expect(page.getByText("Wert ausgeblendet.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Checks einblenden" })).toBeVisible();

    await login(page, users.coach);
    await page.goto("/statistik/katalog");
    await expect(page.getByText("Den Wertekatalog pflegt der Admin des Vereins.")).toBeVisible();
  });
});
