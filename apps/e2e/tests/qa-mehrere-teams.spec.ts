import { expect, test, type Page } from "@playwright/test";
import { login, users } from "../helpers";

// QA 25.12.: Wer mehrere Teams betreut, verlor seine Teamwahl beim Wechsel des Reiters oder sah kurz Daten des vorigen Teams.
const teamIds = async (page: Page) => {
  const me = await (await page.request.get("/api/me")).json();
  const id = (name: string) => me.teams.find((t: { name: string }) => t.name === name).id as string;
  return { u11: id("U11 A"), u13: id("U13 A") };
};

test.describe("QA mehrere Teams", () => {
  test("Der nächste Reiter behält das gewählte Team", async ({ page }) => {
    await login(page, users.admin);
    const { u11, u13 } = await teamIds(page);
    await page.goto(`/kader?team=${u11}`);
    await page.getByLabel("Team", { exact: true }).selectOption(u13);
    await expect(page.getByRole("heading", { level: 1, name: "Kader U13 A" })).toBeVisible();
    await page.getByRole("navigation", { name: "Unterseiten" }).getByRole("link", { name: "Kontakte" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Kontakte U13 A" })).toBeVisible();
  });

  test("Gesundheit öffnet das Team aus dem Link, und eine langsame Antwort des vorigen Teams überschreibt nichts", async ({ page }) => {
    await login(page, users.admin);
    const { u11, u13 } = await teamIds(page);
    // Bereich und Recht nachstellen, damit der Test die gemeinsame Datenbank nicht umstellt.
    await page.route("**/api/me", async (r) => {
      const res = await r.fetch();
      const me = await res.json();
      await r.fulfill({ response: res, json: { ...me, modules: [...me.modules, "health"], teams: me.teams.map((t: object) => ({ ...t, canViewHealthStatus: true })) } });
    });
    let release = () => {};
    const slow = new Promise<void>((ok) => { release = ok; });
    await page.route("**/api/teams/*/health", async (r) => {
      const first = r.request().url().includes(u11);
      if (first) await slow;
      await r.fulfill({ json: { canRecord: false, players: [{ playerId: first ? "a" : "b", name: first ? "Kind aus U11" : "Kind aus U13", status: null, until: null, consent: true }] } });
    });
    await page.goto(`/gesundheit?team=${u13}`);
    await expect(page.getByText("Kind aus U13")).toBeVisible();
    const team = page.getByLabel("Team", { exact: true });
    await team.selectOption(u11);
    await team.selectOption(u13);
    await expect(page.getByText("Kind aus U13")).toBeVisible();
    const late = page.waitForResponse((r) => r.url().includes(`${u11}/health`));
    release();
    await late;
    await expect(page.getByText("Kind aus U13")).toBeVisible();
    await expect(page.getByText("Kind aus U11")).toHaveCount(0);
  });

  test("Doppelklick auf „Anlegen“ legt den Termin nur einmal an", async ({ page }) => {
    await login(page, users.coach);
    const { teams } = await (await page.request.get("/api/me")).json();
    await page.goto(`/teams/${teams[0].id}/new`);
    await page.getByLabel("Beginn", { exact: true }).fill("2027-04-14T18:00");
    await page.getByLabel("Ort", { exact: true }).fill("Doppelklick-Halle");
    let posts = 0;
    page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/events")) posts++; });
    await page.getByRole("button", { name: /^Anlegen und Eltern/ }).dblclick();
    await expect(page).toHaveURL(/\/start$/);
    expect(posts).toBe(1);
  });
});
