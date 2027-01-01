import { expect, test } from "@playwright/test";
import pg from "pg";
import { forgetSession, login, users } from "../helpers";

/**
 * v0.9.0 Teil J: Admin schaltet Gesundheit ein, ein Elternteil willigt für Ben ein und sieht das (leere) Protokoll, der Trainer
 * sieht unter „Gesundheit“ nur die Spielfähigkeit ohne Details und ohne Link zum Spieler. Erfassen mit `health:record`
 * (Gruppe „Physio“), Protokoll jedes Lesezugriffs, Auskunft und Löschfristen prüft apps/api/src/v090j.test.ts.
 */
test.describe("v0.9.0 Teil J: Gesundheit", () => {
  test("einschalten, einwilligen, Trainer sieht nur Spielfähigkeit", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const mod = page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ });
    await mod.click();
    await expect(mod).toBeChecked();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto/gesundheit");
    const consent = page.getByRole("region", { name: "Einwilligung Gesundheit" });
    await consent.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(consent.getByText("Gilt.", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Protokoll von Ben Beispiel" }).getByText("Noch hat niemand außer dir gelesen.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Einträge von Ben Beispiel" }).getByText("Keine Einträge.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/start");
    await page.getByRole("complementary", { name: "Hauptnavigation" }).getByRole("link", { name: "Leistung", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: /^Gesundheit/ }).first().click();
    await expect(page).toHaveURL(/\/gesundheit(\?team=[^/]+)?$/);
    await expect(page.getByRole("heading", { name: /ohne Angabe/ })).toBeVisible();
    await expect(page.getByRole("list").filter({ hasText: "Ben Beispiel" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toHaveCount(0);
    await expect(page.getByText(/nur die Spielfähigkeit/)).toBeVisible();

    // Ab der Altersgrenze (Ben kurz 17 Jahre alt): Das Elternteil sieht keine Einträge mehr, kann aber noch widerrufen.
    const sql = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e" });
    await sql.connect();
    const ben = (await sql.query("select id, to_char(birth_date, 'YYYY-MM-DD') as birth from players where first_name = 'Ben' and last_name = 'Beispiel'")).rows[0];
    try {
      await sql.query("update players set birth_date = current_date - interval '17 years 1 month' where id = $1", [ben.id]);
      await forgetSession(page);
      await login(page, users.parent1);
      await page.goto("/konto/gesundheit");
      await expect(page.getByText(/Dein Kind entscheidet hier jetzt selbst/)).toBeVisible();
      await expect(page.getByRole("region", { name: "Einträge von Ben Beispiel" })).toHaveCount(0);
      await page.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
      await expect(page.getByText(/Dein Kind entscheidet hier jetzt selbst/)).toHaveCount(0);
      await expect(page.getByText("Deine Einwilligung ist widerrufen.")).toBeVisible();
    } finally {
      await sql.query("update players set birth_date = $2 where id = $1", [ben.id, ben.birth]);
      await sql.end();
    }

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Gesundheit Verletzungen/ })).not.toBeChecked();
  });
});
