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
      // #455: Mit dem Recht „Gesundheit erfassen“ (Gruppe) Daten ändern; ein Abschluss vor dem Beginn geht nicht, alte Widersprüche fallen auf.
      await sql.query(`with g as (insert into groups (club_id, team_id, name)
          select tm.club_id, tm.id, 'Physio E2E' from teams tm join team_memberships m on m.team_id = tm.id where m.player_id = $1 limit 1 returning id),
        a as (insert into group_grants (group_id, action) select g.id, x from g, unnest(array['team:view', 'health:record']) x)
        insert into group_members (group_id, user_id) select g.id, u.id from g, users u where u.email = $2`, [ben.id, users.coach]);
      await page.goto(`/gesundheit/spieler/${ben.id}`);
      await page.getByRole("button", { name: "Neuer Eintrag" }).click();
      await page.getByLabel("Kurzbeschreibung").fill("Fiktiver Eintrag");
      await page.getByRole("button", { name: "Eintrag speichern" }).click();
      const entry = page.getByRole("article", { name: "Fiktiver Eintrag" });
      await expect(entry).toBeVisible();
      await sql.query("update health_records set occurred_on = '2026-12-29' where player_id = $1", [ben.id]);
      await page.reload();
      await entry.getByRole("button", { name: "Daten ändern" }).click();
      await expect(entry.getByLabel("Seit")).toHaveValue("2026-12-29");
      await entry.getByLabel(/^Abgeschlossen am/).fill("2025-12-31");
      await expect(entry.getByText("Der Abschluss darf nicht vor dem Beginn liegen.")).toBeVisible();
      await expect(entry.getByRole("button", { name: "Speichern" })).toBeDisabled();
      await entry.getByLabel(/^Abgeschlossen am/).fill("2099-12-30");
      await expect(entry.getByText("Der Abschluss darf nicht in der Zukunft liegen.")).toBeVisible();
      await expect(entry.getByRole("button", { name: "Speichern" })).toBeDisabled();
      // Lehnt der Server ab, steht der Grund beim Eintrag und nicht oben außerhalb des Bilds (QA 02.01.).
      await sql.query("update health_records set occurred_on = '2026-12-31' where player_id = $1", [ben.id]);
      await entry.getByLabel(/^Abgeschlossen am/).fill("2026-12-30");
      await entry.getByRole("button", { name: "Speichern" }).click();
      await expect(entry.getByRole("alert")).toContainText("Der Abschluss darf nicht vor dem Beginn liegen.");
      await entry.getByRole("button", { name: "Abbrechen" }).click();
      await sql.query("update health_records set occurred_on = '2026-12-30', closed_on = '2025-12-31' where player_id = $1", [ben.id]);
      await page.goto("/gesundheit");
      await expect(page.getByText("Fiktiver Eintrag (Daten prüfen)")).toBeVisible();
      await page.goto(`/gesundheit/spieler/${ben.id}`);
      await expect(entry.getByText(/Der Abschluss liegt vor dem Beginn/)).toBeVisible();
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
      await entry.getByRole("button", { name: "Daten ändern" }).click();
      // Inzwischen schließt jemand anders ab: Wer nur den Beginn ändert, macht das nicht rückgängig. Ein Abschluss vor Ablauf der Frist fragt nach.
      await sql.query("update health_records set closed_on = '2026-12-30' where player_id = $1", [ben.id]);
      await entry.getByLabel("Seit").fill("2025-06-01");
      await entry.getByRole("button", { name: "Speichern" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Abbrechen" }).click();
      expect((await sql.query("select to_char(occurred_on, 'YYYY-MM-DD') as d from health_records where player_id = $1", [ben.id])).rows).toEqual([{ d: "2026-12-30" }]);
      await entry.getByRole("button", { name: "Speichern" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Trotzdem speichern" }).click();
      await expect(entry.getByText("abgeschlossen am 30.12.2026")).toBeVisible();
      await entry.getByRole("button", { name: "Daten ändern" }).click();
      await entry.getByLabel(/^Abgeschlossen am/).fill("2026-12-31");
      await entry.getByRole("button", { name: "Speichern" }).click();
      await expect(entry.getByText("abgeschlossen am 31.12.2026")).toBeVisible();
      await expect(entry.getByText(/Der Abschluss liegt vor dem Beginn/)).toHaveCount(0);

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
      await sql.query("delete from groups where name = 'Physio E2E'");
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
