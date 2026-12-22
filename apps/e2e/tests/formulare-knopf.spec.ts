import { expect, test } from "@playwright/test";
import { login, openInvite, users } from "../helpers";

/** /review zu PR #196 (22.12.): Formulare hinter Knöpfen schließen sauber, Meldungen stehen am Formular, Filter bleiben abschaltbar. */
test.describe("Formulare hinter Knöpfen", () => {
  test("Einladen: nach „Abbrechen“ beginnt das Formular wieder bei Elternteil, der Fokus steht auf dem Knopf", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await openInvite(page);
    const form = page.getByRole("form", { name: "Person einladen" });
    await form.getByLabel("Rolle", { exact: true }).selectOption({ label: "Admin" });
    await form.getByRole("button", { name: "Abbrechen" }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Person einladen" })).toBeFocused();
    await openInvite(page);
    await expect(form.getByLabel("Rolle", { exact: true }).locator("option:checked")).toHaveText("Elternteil");
  });

  test("Teamwechsel: Fehler und Erfolg stehen am Formular, auch unter einer langen Liste", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await login(page, users.coach);
    const requests = Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, playerName: `Kind ${i}`, fromTeamName: "U11 A", toTeamName: "U13 A", status: "approved", requestedBy: "x", note: null, createdAt: "2026-12-01T10:00:00Z" }));
    let fail = true;
    await page.route("**/api/transfer-requests", (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { canDecide: false, requests } });
      return fail ? route.fulfill({ status: 400, json: { message: "Für diesen Spieler gibt es schon einen Antrag" } }) : route.fulfill({ status: 201, json: { id: "neu" } });
    });
    await page.goto("/transfers");
    const toggle = page.getByRole("button", { name: "Wechsel beantragen" });
    await toggle.click();
    await page.getByRole("button", { name: "Beantragen", exact: true }).click();
    await expect(page.getByText("Für diesen Spieler gibt es schon einen Antrag")).toBeInViewport();
    fail = false;
    await page.getByRole("button", { name: "Beantragen", exact: true }).click();
    await expect(page.getByText("Antrag gestellt")).toBeInViewport();
    await expect(toggle).toBeFocused();
  });

  test("Neuer Testtag: „Abbrechen“ räumt Fehler und Auswahl weg, der Fokus steht auf dem Knopf", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/tests");
    const toggle = page.getByRole("button", { name: "Neuer Testtag" });
    await toggle.click();
    const form = page.getByRole("form", { name: "Neuer Testtag" });
    await expect(form.getByRole("checkbox", { checked: true }).first()).toBeVisible();
    const before = await form.getByRole("checkbox", { checked: true }).count();
    await form.getByLabel("Testprogramm").selectOption({ label: "Eigene Auswahl" });
    await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(form.getByRole("alert")).toHaveText(/mindestens einen Test/);
    await form.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByText(/mindestens einen Test/)).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(before);
  });

  test("Stammdaten: der Filter „Nur ohne Einwilligung“ bleibt abschaltbar, wenn niemand mehr fehlt", async ({ page }) => {
    await login(page, users.admin);
    let missing = true;
    await page.route("**/api/players", async (route) => {
      if (route.request().method() === "POST") { missing = false; return route.fulfill({ status: 201, json: { id: "neu" } }); }
      const res = await route.fetch();
      const body = await res.json();
      body.players.forEach((p: { consent: boolean | null }, i: number) => { p.consent = !(missing && i === 0); });
      return route.fulfill({ response: res, json: body });
    });
    await page.goto("/stammdaten");
    const filter = page.getByRole("checkbox", { name: /^Nur ohne Einwilligung/ });
    await filter.check();
    await expect(page.getByRole("checkbox", { name: "Nur ohne Einwilligung (1)" })).toBeChecked();
    await page.getByRole("button", { name: "Neuer Spieler" }).click();
    const form = page.getByRole("form", { name: "Spieler anlegen" });
    await form.getByLabel("Vorname").fill("Test");
    await form.getByLabel("Nachname").fill("Filter");
    await form.getByLabel("Geburtsdatum").fill("2016-05-01");
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Niemand passt")).toBeVisible();
    await filter.click(); // nicht uncheck(): der Schalter verschwindet danach, weil niemand mehr fehlt
    await expect(page.getByText("Niemand passt")).toHaveCount(0);
  });
});
