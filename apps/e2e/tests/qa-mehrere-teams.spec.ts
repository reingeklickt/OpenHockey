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

  // /review PR 246: Das Nachladen nach dem Schalter gehörte noch zum vorigen Team und gewann gegen die Antwort des neuen.
  test("Teamvergleich: Schalter und gleich danach anderes Team zeigt nicht die Werte des vorigen", async ({ page }) => {
    await login(page, users.admin);
    const { u11, u13 } = await teamIds(page);
    await page.route("**/api/me", async (r) => {
      const res = await r.fetch();
      const me = await res.json();
      await r.fulfill({ response: res, json: { ...me, modules: [...new Set([...me.modules, "tests"])] } });
    });
    let release = () => {};
    const slow = new Promise<void>((ok) => { release = ok; });
    await page.route("**/api/teams/*/test-settings", async (r) => { await slow; await r.fulfill({ json: {} }); });
    await page.route("**/api/teams/*/tests", (r) => {
      const first = r.request().url().includes(u11);
      return r.fulfill({ json: {
        complete: true, canManage: true, settings: { playerVisibility: "own" },
        tests: [{ key: "test_x", name: "Test X", unit: "cm", decimals: 0, better: "high" }], days: [{ id: "d", name: "Tag", heldOn: "2026-11-20", closed: false }],
        players: [{ id: "p", firstName: "Kind", lastName: first ? "aus U11" : "aus U13", number: null, mine: false }],
        results: [{ playerId: "p", key: "test_x", dayId: "d", value: 180 }],
      } });
    });
    await page.goto(`/tests/vergleich?team=${u11}`);
    await expect(page.getByText("Kind aus U11")).toBeVisible();
    const put = page.waitForRequest((r) => r.method() === "PUT");
    await page.getByRole("main").getByRole("checkbox").or(page.getByRole("main").getByRole("switch")).first().click({ force: true });
    await put;
    await page.getByLabel("Team", { exact: true }).selectOption(u13);
    await expect(page.getByText("Kind aus U13")).toBeVisible();
    release();
    await expect(page.getByText("Gespeichert", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Kind aus U13")).toBeVisible();
    await expect(page.getByText("Kind aus U11")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`team=${u13}`));
  });

  // /review PR 246: Der Teamwechsel blendete Fortschritt, „Anhalten“ und Fehler eines laufenden Uploads aus.
  test("Während ein Video hochlädt, bleibt das Team stehen; nach „Anhalten“ geht der Wechsel wieder", async ({ page }) => {
    await login(page, users.admin);
    const { u11, u13 } = await teamIds(page);
    await page.route("**/api/me", async (r) => {
      const res = await r.fetch();
      const me = await res.json();
      await r.fulfill({ response: res, json: { ...me, modules: [...new Set([...me.modules, "video"])], teams: me.teams.map((t: object) => ({ ...t, canViewVideo: true, canManageVideo: true })) } });
    });
    await page.route("**/api/me/videos", (r) => r.fulfill({ json: { videos: [], clips: [], playlists: [] } }));
    await page.route("**/api/teams/*/video-playlists", (r) => r.fulfill({ json: { canAnnotate: true, playlists: [] } }));
    let created = 0;
    await page.route("**/api/teams/*/videos", (r) => {
      if (r.request().method() === "POST") { created++; return r.fulfill({ json: { id: "00000000-0000-4000-8000-000000000001" } }); }
      return r.fulfill({ json: { canManage: true, canAnnotate: true, quotaBytes: 1e9, usedBytes: 0, games: [], videos: [] } });
    });
    let uploads = 0;
    await page.route("**/api/video-uploads", () => { uploads++; }); // Antwort bleibt aus: Upload läuft
    await page.goto(`/video?team=${u11}`);
    await page.getByLabel("Videodatei").setInputFiles({ name: "spiel.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(1000) });
    await page.getByRole("button", { name: "Hochladen" }).dblclick();
    const team = page.getByLabel("Team", { exact: true });
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(team).toBeDisabled();
    await expect(page.getByText(/Das Team lässt sich wieder wechseln/)).toBeVisible();
    await expect.poll(() => uploads).toBe(1);
    expect(created).toBe(1);
    await page.getByRole("button", { name: "Anhalten" }).click();
    await expect(team).toBeEnabled();
    await team.selectOption(u13);
    await expect(page).toHaveURL(new RegExp(`team=${u13}`));
    expect(uploads).toBe(1);
  });
});
