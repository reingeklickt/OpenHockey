import { expect, test } from "@playwright/test";
import pg from "pg";
import { forgetSession, login, users } from "../helpers";

/** Funde aus /qa der Leistungsdiagnostik (M21) vom 24.12.2026. */
test.describe("QA Leistungsdiagnostik (24.12.)", () => {
  const dbUrl = process.env.E2E_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_e2e";
  let david = "", birth = "";

  test.beforeAll(async () => {
    const sql = new pg.Client({ connectionString: dbUrl });
    await sql.connect();
    const r = await sql.query(`select p.id, to_char(p.birth_date, 'YYYY-MM-DD') as birth from players p join parent_player_links l on l.player_id = p.id
      join users u on u.id = l.parent_user_id and u.email = 'eltern3@dummy.test' where p.first_name = 'David'`);
    ({ id: david, birth } = r.rows[0]);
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

  // Regression ISSUE-001: `type="number"` verlor das Komma in Browsern mit englischer Sprache, gespeichert wurden 55 %.
  test("Vitalwerte: „5,5“ bleibt 5,5, zu große Werte hält das Feld auf", async ({ page }) => {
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
    await page.goto(`/spieler/${david}`);
    await page.getByRole("button", { name: "Vitalwerte eintragen" }).click();
    const form = page.getByRole("form", { name: "Vitalwerte eintragen" });
    const fat = form.getByLabel("Körperfettanteil in %");
    await fat.pressSequentially("65,5");
    expect(await fat.evaluate((x: HTMLInputElement) => x.validity.valid)).toBe(false);
    await fat.clear();
    await fat.pressSequentially("5,5");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Körperfettanteil: 5,5 %")).toBeVisible();

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/einstellungen");
    await page.getByRole("checkbox", { name: /^Körper- und Vitalwerte/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Körper- und Vitalwerte/ })).not.toBeChecked();
  });

  // Regression ISSUE-002, 005, 006, 007: Mindestwert „3 Stück“ fiel still weg, die Verteilung zeigte alte Altersklassen,
  // die Übersicht nur die erste von zwei Spannen einer Altersklasse, die Fehlermeldung stand oben außerhalb des Bildschirms.
  test("Richtwerte: unlesbare Zahl wird gemeldet, alle Spannen sichtbar, Altersklassen wirken sofort in der Verteilung", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/tests/richtwerte");
    const open = () => page.getByRole("button", { name: "Richtwerte für Standweitsprung" }).click();
    await open();
    await page.getByRole("button", { name: "Altersklassen einfügen" }).click();
    const u11 = page.getByRole("group", { name: "U11" });
    await u11.getByLabel("Alter bis").fill("9");
    await u11.getByLabel("Zielwert (cm)").fill("150");
    await u11.getByLabel("Mindestwert (cm)").fill("120 Stück");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByText("Bitte als Zahl eintragen: „120 Stück“")).toBeVisible();
    await u11.getByLabel("Mindestwert (cm)").fill("120");
    await page.getByRole("button", { name: "Spanne hinzufügen" }).click();
    const last = page.getByRole("group", { name: "Neue Zeile" });
    await last.getByLabel("Zielwert (cm)").fill("160");
    await last.getByLabel("Alter von").fill("10");
    await page.getByRole("group").last().getByLabel("Alter bis").fill("10");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    const row = page.getByRole("row", { name: /Standweitsprung/ });
    await expect(row.getByText("150 cm")).toBeVisible();
    await expect(row.getByText("mind. 120")).toBeVisible();
    await expect(row.getByText("160 cm")).toBeVisible();

    await page.getByRole("button", { name: "Altersklassen bearbeiten" }).click();
    await page.getByRole("button", { name: "Altersklasse hinzufügen" }).click();
    await page.getByRole("button", { name: "Altersklassen speichern" }).click();
    await expect(page.getByText(/Name: Darf nicht leer sein/)).toBeInViewport();
    await page.getByRole("button", { name: /^Altersklasse\s+entfernen$/ }).click();
    await page.getByLabel("Name", { exact: true }).nth(3).fill("Schüler");
    await page.getByRole("button", { name: "Altersklassen speichern" }).click();
    const dist = page.getByRole("region", { name: "Verteilung im Verein" });
    await expect(dist.getByRole("rowheader", { name: /^Schüler/ })).toBeVisible();
    await page.getByRole("button", { name: "Altersklassen bearbeiten" }).click();
    await page.getByRole("button", { name: "Standard wiederherstellen" }).click();
    await expect(dist.getByRole("rowheader", { name: /^U15/ })).toBeVisible();
  });

  // Regression ISSUE-008: ein geleertes Altersfeld wurde zu „0“, danach getippt „012“.
  test("Testprogramm: Altersfeld lässt sich leeren und neu eintippen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/tests");
    await page.getByRole("button", { name: "Neues Testprogramm" }).click();
    const age = page.getByRole("form", { name: "Neues Testprogramm" }).getByLabel("Alter von");
    await age.clear();
    await expect(age).toHaveValue("");
    await age.pressSequentially("12");
    await expect(age).toHaveValue("12");
  });

  // Regression ISSUE-003: unsichtbare Texte in den Tabellen machten die ganze Seite am Handy breiter als den Bildschirm.
  test("Handy: Richtwerte scrollt nur in der Tabelle, nicht als ganze Seite", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await login(page, users.coach);
    await page.goto("/tests/richtwerte");
    await expect(page.getByRole("row", { name: /Standweitsprung/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
