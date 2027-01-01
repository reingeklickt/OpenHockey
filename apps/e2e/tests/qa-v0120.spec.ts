import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** Funde aus /qa vom 27.12.2026 (v0.12.0): lange Wörter im Seitentitel und der leere Zustand direkt unter einem Umschalter. */
const LONG = "Donaudampfschifffahrtsgesellschaft";
const WIDTH = 375;

test.use({ viewport: { width: WIDTH, height: 800 } });

test("QA v0.12.0: langer Partnername schiebt die Seite am Handy nicht auseinander, leere Liste hält Abstand", async ({ page }) => {
  await login(page, users.admin);
  await page.goto("/verwaltung/module");
  const mod = page.getByRole("checkbox", { name: /^Partner Externe/ });
  await expect(mod).toBeVisible();
  const wasOn = await mod.isChecked();
  if (!wasOn) { await mod.click(); await expect(mod).toBeChecked(); }

  // ISSUE-003
  await page.goto("/partner");
  await page.getByRole("button", { name: "Partner anlegen" }).click();
  const form = page.getByRole("form", { name: "Partner anlegen" });
  await form.getByLabel("Name").fill(LONG);
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: LONG })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(WIDTH);
  const id = page.url().split("/").pop()!;

  // ISSUE-002
  let answer = () => {};
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  await page.route("**/api/partners?*", async (r) => { await answered; await r.fulfill({ json: { partners: [], canManage: true } }); });
  await page.goto("/partner");
  // Auch die Ladeanzeige hält den Abstand, sonst springt der Inhalt bei jedem Umschalten (/review zu PR 345).
  const loading = page.getByRole("main").locator("[aria-busy=true]");
  await expect(loading).toBeVisible();
  const above = (await page.getByRole("radiogroup", { name: "Stand" }).boundingBox())!;
  expect((await loading.boundingBox())!.y - (above.y + above.height)).toBeGreaterThanOrEqual(12);
  answer();
  const empty = page.getByText("Noch keine Partner eingetragen.");
  await expect(empty).toBeVisible();
  const filter = (await page.getByRole("radiogroup", { name: "Stand" }).boundingBox())!;
  const card = (await empty.locator("..").boundingBox())!;
  expect(card.y - (filter.y + filter.height)).toBeGreaterThanOrEqual(12);

  // Aufräumen für die folgenden Tests
  expect((await page.request.delete(`/api/partners/${id}`, { headers: { origin: new URL(page.url()).origin } })).ok()).toBe(true);
  if (!wasOn) { await page.goto("/verwaltung/module"); await mod.click(); await expect(mod).not.toBeChecked(); }
});
