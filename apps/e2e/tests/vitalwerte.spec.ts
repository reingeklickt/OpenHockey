import { expect, test } from "@playwright/test";
import pg from "pg";
import { forgetSession, login, users } from "../helpers";

/**
 * M21 Teil B (docs/M21-Plan.md, 4.4 und 4.6): Admin schaltet „Körper- und Vitalwerte“ ein, ein Elternteil willigt für David (für
 * den Test 15 Jahre alt) ein, der Trainer trägt im Spielerprofil einen Ruhepuls ein. Beim neuen Testtag ist das Testprogramm der
 * Altersklasse vorgewählt. Protokoll, Widerruf, Löschfristen und „unter 14 nie“ prüft apps/api/src/m21b.test.ts.
 */
test.describe("M21 Teil B: Vitalwerte und Testprogramme", () => {
  const dbUrl = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
  let david = "";
  let birth = "";

  test.beforeAll(async () => {
    const sql = new pg.Client({ connectionString: dbUrl });
    await sql.connect();
    const r = await sql.query(`select p.id, to_char(p.birth_date, 'YYYY-MM-DD') as birth from players p join parent_player_links l on l.player_id = p.id
      join users u on u.id = l.parent_user_id and u.email = 'eltern3@dummy.test' where p.first_name = 'David'`);
    david = r.rows[0].id;
    birth = r.rows[0].birth;
    await sql.query("update players set birth_date = '2011-05-01' where id = $1", [david]);
    await sql.end();
  });

  test.afterAll(async () => {
    const sql = new pg.Client({ connectionString: dbUrl });
    await sql.connect();
    await sql.query("delete from measurements where player_id = $1 and metric_id in (select id from metric_definitions where category = 'vital')", [david]);
    await sql.query("delete from consents where player_id = $1 and purpose = 'vital'", [david]);
    await sql.query("update players set birth_date = $2 where id = $1", [david, birth]);
    await sql.end();
  });

  test("einschalten, einwilligen, Ruhepuls eintragen, Programm vorgewählt", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/einstellungen");
    const mod = page.getByRole("checkbox", { name: /^Körper- und Vitalwerte/ });
    await mod.click();
    await expect(mod).toBeChecked();

    await forgetSession(page);
    await login(page, "eltern3@dummy.test");
    await page.goto("/konto/wellness");
    const consent = page.getByRole("region", { name: "Einwilligung Körper- und Vitalwerte" });
    await consent.getByRole("checkbox", { name: /Einwilligen für David/ }).click();
    await expect(consent.getByText("Gilt.", { exact: false })).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto(`/spieler/${david}`);
    await page.getByRole("button", { name: "Vitalwerte eintragen" }).click();
    const form = page.getByRole("form", { name: "Vitalwerte eintragen" });
    await form.getByLabel("Ruhepuls in 1/min").fill("58");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Werte gespeichert.")).toBeVisible();
    await expect(page.getByText("Ruhepuls: 58 1/min")).toBeVisible();

    await page.goto("/tests");
    await page.getByRole("button", { name: "Neuer Testtag" }).click();
    await expect(page.getByLabel("Testprogramm")).toHaveValue(/.+/);
    await expect(page.getByLabel("Testprogramm").locator("option:checked")).toHaveText("Grundlagen Kinder (4–10 Jahre)");
    await expect(page.getByRole("checkbox", { name: /^Standweitsprung/ })).toBeChecked();

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/einstellungen");
    await page.getByRole("checkbox", { name: /^Körper- und Vitalwerte/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Körper- und Vitalwerte/ })).not.toBeChecked();
  });
});
