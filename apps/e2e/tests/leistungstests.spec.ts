import { expect, test, type Page } from "@playwright/test";
import { login, users, openTeamArea } from "../helpers";

/**
 * M16 Leistungstests (Plan docs/M16-Plan.md), ergänzt im /qa M16: Trainer legt einen Testtag an und erfasst am Handy,
 * auch ohne Netz; Ergebnis im Testtag und im Profil; Teamvergleich mit zwei Testtagen (QA ISSUE-001: Zeilen „Mittlere
 * Veränderung“ statt „Teammittel“); Eltern sehen nur das eigene Kind, bis der Trainerstab das Team freigibt (D1);
 * Link auf einen Testtag bei ausgeschaltetem Modul nennt den Grund (QA ISSUE-003).
 * Rechte, CSV, Richtwerte, Konflikte zweier Geräte und Datenschutz prüfen die API-Tests (m16.test.ts, m16b.test.ts, m16c.test.ts).
 */

const DAY = "E2E Herbsttest";

/** Spieler im Erfassen wählen; die Option trägt davor die Rückennummer, falls eine vergeben ist (kader-profile.spec setzt eine). */
async function pickPlayer(page: Page, name: string) {
  const select = page.getByLabel("Spieler");
  const value = await select.locator("option", { hasText: name }).getAttribute("value");
  await select.selectOption(value!);
}

async function capture(page: Page, label: string, value: string) {
  const f = page.getByLabel(label, { exact: true });
  await f.fill(value);
  await f.press("Tab");
}

test.describe.serial("M16: Leistungstests", () => {
  let dayId = "";
  let teamId = "";
  let benId = "";

  test("Trainer legt einen Testtag an und erfasst am Handy, auch ohne Netz", async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, users.coach);
    await page.goto("/tests");
    await page.getByRole("button", { name: "Neuer Testtag" }).click();
    const form = page.getByRole("form", { name: "Neuer Testtag" });
    await form.getByLabel("Name").fill(DAY);
    await form.getByLabel("Datum").fill("2026-11-15");
    // M21: das Programm der Altersklasse ist vorgewählt; hier eine eigene Auswahl aus zwei Tests.
    await form.getByLabel("Testprogramm").selectOption({ label: "Eigene Auswahl" });
    await form.getByRole("checkbox", { name: /^Standweitsprung/ }).check();
    await form.getByRole("checkbox", { name: /^Liegestütze in 60/ }).check();
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page).toHaveURL(/\/tests\/[0-9a-f-]{36}$/);
    dayId = page.url().split("/").pop()!;

    await page.getByRole("link", { name: "Erfassen" }).click();
    await pickPlayer(page, "Ben Beispiel");
    await capture(page, "Versuch 1", "180");
    await capture(page, "Versuch 2", "192");
    await capture(page, "Wert", "25");
    // „Alles gesendet“ steht schon vor dem ersten Wert da: erst warten, bis der Server alle drei hat, dann das Netz trennen
    // (sonst warten mehrere Werte, CI 22.12.).
    await expect.poll(async () => (await (await page.request.get(`/api/test-days/${dayId}`)).json()).results.length).toBe(3);
    await expect(page.getByRole("status")).toContainText("Alles gesendet");

    await pickPlayer(page, "Finn Beispiel");
    await context.setOffline(true);
    await capture(page, "Versuch 1", "170");
    await expect(page.getByRole("status")).toContainText("1 Wert wartet auf das Senden");
    await context.setOffline(false);
    await expect(page.getByRole("status")).toContainText("Alles gesendet", { timeout: 20_000 });

    await page.getByRole("link", { name: "Zum Testtag" }).click();
    const ben = page.getByRole("row", { name: /Ben Beispiel/ });
    await expect(ben).toContainText("192");
    await expect(ben).toContainText("180, 192");
    await expect(page.getByRole("row", { name: /Finn Beispiel/ })).toContainText("170");
  });

  test("Teamvergleich zweier Testtage zeigt Veränderungen, auch in Mittel und Spannweite", async ({ page }) => {
    await login(page, users.coach);
    const day = await (await page.request.get(`/api/test-days/${dayId}`)).json();
    teamId = day.day.teamId;
    benId = day.players.find((p: { firstName: string }) => p.firstName === "Ben").id;
    const finnId = day.players.find((p: { firstName: string }) => p.firstName === "Finn").id;
    // Früherer Testtag mit denselben Tests
    const early = await page.request.post("/api/test-days", { data: { teamId, name: "E2E Sommertest", heldOn: "2026-09-01", metricKeys: ["test_broad_jump", "test_pushups"] } });
    expect(early.status()).toBe(201);
    const earlyId = (await early.json()).id;
    for (const [pid, v] of [[benId, 180], [finnId, 175]] as const) {
      expect((await page.request.put(`/api/test-days/${earlyId}/results/${pid}/test_broad_jump/1`, { data: { value: v } })).ok()).toBe(true);
    }

    await page.goto(`/tests/vergleich?team=${teamId}`);
    await expect(page.getByRole("row", { name: /Teammittel/ })).toBeVisible();
    await page.getByText("Zwei Testtage", { exact: true }).click();
    await page.getByLabel("Von Testtag").selectOption({ label: "1. Sept. 2026, E2E Sommertest" });
    await page.getByLabel("Bis Testtag").selectOption(dayId);
    await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toContainText("+12");
    // Ben +12, Finn −5: Mittel +3,5, Spannweite −5 bis +12 (vorher: „Teammittel 3,5“ unter absoluten Werten)
    await expect(page.getByRole("row", { name: /Teammittel/ })).toHaveCount(0);
    await expect(page.getByRole("row", { name: /Mittlere Veränderung/ })).toContainText("+3,5");
    await expect(page.getByRole("row", { name: /Spannweite der Veränderung/ })).toContainText("−5 – +12");
  });

  test("Eltern sehen nur das eigene Kind, bis der Trainerstab das Team freigibt", async ({ page, browser }) => {
    await login(page, users.parent1); // Eltern von Ben
    await openTeamArea(page, "Tests");
    await expect(page).toHaveURL(/\/tests\/vergleich/);
    await expect(page.getByRole("row", { name: /Ben Beispiel/ })).toContainText("192");
    await expect(page.getByRole("row", { name: /Finn Beispiel/ })).toHaveCount(0);
    // /review 23.12.: zurück zu „Team“, nicht auf „Tests“ des Trainerstabs.
    await expect(page.getByRole("main").getByRole("link", { name: "Team", exact: true })).toHaveAttribute("href", "/team");
    await page.goto(`/spieler/${benId}`);
    await expect(page.getByRole("region", { name: "Leistungstests" })).toContainText("192");

    const coach = await browser.newPage();
    await login(coach, users.coach);
    await coach.goto(`/tests/vergleich?team=${teamId}`);
    const share = coach.getByRole("checkbox", { name: /Spieler und Eltern sehen das ganze Team/ });
    // Der Schalter folgt dem Stand vom Server (erst nach dem Speichern an), darum click statt check.
    await share.click();
    await expect(share).toBeChecked();

    await page.goto("/tests/vergleich");
    await expect(page.getByRole("row", { name: /Finn Beispiel/ })).toContainText("170");

    await share.click();
    await expect(share).not.toBeChecked();
    await coach.close();
  });

  test("Link auf einen Testtag bei ausgeschaltetem Modul nennt den Grund", async ({ page, browser }) => {
    const admin = await browser.newPage();
    await login(admin, users.admin);
    expect((await admin.request.put("/api/club/modules/tests", { data: { enabled: false } })).ok()).toBe(true);
    try {
      await login(page, users.coach);
      for (const path of [`/tests/${dayId}`, `/tests/${dayId}/erfassen`, "/tests/vergleich"]) {
        await page.goto(path);
        await expect(page.getByText("Das Modul Leistungstests ist im Verein ausgeschaltet.")).toBeVisible();
        await expect(page.getByText("Testtag nicht gefunden.")).toHaveCount(0);
      }
    } finally {
      expect((await admin.request.put("/api/club/modules/tests", { data: { enabled: true } })).ok()).toBe(true);
      await admin.close();
    }
  });
});
