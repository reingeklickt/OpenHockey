import { expect, test } from "@playwright/test";
import { futureLocal, login, users } from "../helpers";

/** M9 Teil D: Startseite, Kalender, Kader und Spielerprofil je Rolle (D2: Trainer ohne Geburtsdatum, Eltern, Konto). */
test.describe("M9 Teil D: neue Ansichten", () => {
  test("Trainer: Heute zeigt Aufgaben und Teams, Kader führt zum Profil ohne Familiendaten", async ({ page }) => {
    await login(page, users.coach);
    await page.getByRole("link", { name: "Heute" }).first().click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Heute");
    const tasks = page.getByRole("list", { name: "Braucht dich" });
    await expect(tasks.getByText(/Antworten? offen/).first()).toBeVisible();
    await expect(page.getByText(/\d+ von \d+ dabei/).first()).toBeVisible();
    await page.getByRole("link", { name: /^U11 A/ }).click();
    await expect(page).toHaveURL(/\/kader\?team=/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kader U11 A");
    await expect(page.getByRole("heading", { name: /^Athleten \(/ })).toBeVisible();
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ben Beispiel");
    await expect(page.getByText("Teams", { exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Familie" })).toHaveCount(0);
    // Auch die API liefert dem Trainer keine Familiendaten.
    const id = page.url().split("/").pop();
    const profile = await page.evaluate(async (pid) => (await fetch(`/api/players/${pid}/profile`)).json(), id);
    expect(profile.manage).toBeNull();
    expect(JSON.stringify(profile)).not.toContain("@");
  });

  test("Admin: Profil hat den Bereich Familie mit Geburtsdatum, Eltern und Konto", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/kader");
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await page.getByRole("radio", { name: "Familie" }).click();
    await expect(page.getByText("Geburtsdatum", { exact: true })).toBeVisible();
    await expect(page.getByText("Athletenkonto", { exact: true })).toBeVisible();
    await expect(page.getByText(/Nur Admins und Kaderverantwortliche/)).toBeVisible();
  });

  test("Eltern: kein Heute, „Team“ führt zum eigenen Team statt zum Kader, Kalender zeigt die Termine der eigenen Kinder als Liste und Monat", async ({ page }) => {
    await login(page, users.parent1);
    // Erst auf die Navigation warten: `toHaveCount(0)` gilt sonst schon, bevor sie geladen ist (#214).
    await expect(page.getByRole("link", { name: "Team", exact: true }).first()).toHaveAttribute("href", "/team");
    await expect(page.getByRole("link", { name: "Heute" })).toHaveCount(0);
    await page.goto("/kader");
    await expect(page.getByText(/darum gibt es hier keinen Kader/)).toBeVisible();

    await page.goto("/kalender");
    await expect(page).toHaveURL(/\/kalender\?m=\d{4}-\d{2}$/);
    // Das Spiel des Dummy-Vereins liegt sieben Tage nach dem Anlegen, am Monatsende also erst im nächsten Monat.
    const gameMonth = futureLocal(7, "12:00").slice(0, 7);
    if (!page.url().includes(`m=${gameMonth}`)) await page.getByRole("button", { name: "Nächster Monat" }).click();
    await expect(page).toHaveURL(new RegExp(`m=${gameMonth}`));
    const first = page.locator("main a[href^='/events/']").first();
    await expect(first).toBeVisible();
    await expect(page.locator("main").getByText("U13 A")).toHaveCount(0); // Ben spielt nur in der U11

    await page.getByRole("radio", { name: "Monat" }).click();
    await expect(page).toHaveURL(/view=month/);
    const day = page.getByRole("button", { name: /: 1 Termin|: \d+ Termine/ }).first();
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("main section h2")).toHaveCount(1);

    const month = await page.getByRole("main").getByRole("heading", { level: 2 }).first().innerText();
    await page.getByRole("button", { name: "Nächster Monat" }).click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 }).first()).not.toHaveText(month);
    await expect(page.getByRole("button", { name: "Heute" })).toBeVisible();
  });

  test("Kalender und Kader: ungültige Teams und Zeiträume werden abgelehnt", async ({ page }) => {
    await login(page, users.parent1);
    const res = await page.evaluate(async () => {
      const s = (r: Response) => r.status;
      return [
        await fetch("/api/events?from=2026-01-01&to=2026-05-01").then(s),
        await fetch("/api/events?from=x&to=y").then(s),
        await fetch("/api/teams/00000000-0000-0000-0000-000000000000/overview").then(s),
      ];
    });
    expect(res).toEqual([400, 400, 404]);
  });
});
