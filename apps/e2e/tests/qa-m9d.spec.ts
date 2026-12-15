import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** /qa M9 Teil D (14.12.): Kader, Kalender und Profil am schmalen Handy und mit alten Links. */
test.describe("QA M9 Teil D", () => {
  test("ISSUE-001: bei 320 px bleibt der Text einer Zeile lesbar breit, die Status-Pille rutscht darunter", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await login(page, users.coach);
    // Ein kommender Termin mit langem Ort, damit die Zeile Text und Pille hat (der Seed-Termin liegt in der Vergangenheit).
    await page.evaluate(async () => {
      const me = await (await fetch("/api/me")).json();
      const team = me.teams.find((t: { canCreateEvents: boolean }) => t.canCreateEvents);
      const start = new Date(Date.now() + 3 * 86400_000);
      await fetch(`/api/teams/${team.id}/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 5400_000).toISOString(), location: "Eisstadion Musterstadt am Nordufer, Halle 2" }) });
    });
    await page.goto("/kader");
    await expect(page.getByRole("heading", { name: "Nächste 14 Tage" })).toBeVisible();
    await expect(page.locator("main a[href^='/events/']").first()).toBeVisible();
    // Erster Kind-Span ohne aria-hidden ist der Textteil der Zeile (Datumsblock ist aria-hidden).
    const widths = await page.locator("main li > a").evaluateAll((links) =>
      links.map((a) => [...a.children].find((c) => c.tagName === "SPAN" && !c.hasAttribute("aria-hidden"))?.getBoundingClientRect().width ?? 999));
    expect(widths.length).toBeGreaterThan(0);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(140);
  });

  test("ISSUE-002: Ausfall im Kader ist als Wort erkennbar, nicht nur als Datum", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/kader");
    const ben = page.getByRole("link", { name: /Ben Beispiel/ });
    const id = (await ben.getAttribute("href"))!.split("/").pop();
    const until = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
    await page.evaluate(async ([pid, d]) => { await fetch(`/api/players/${pid}/availability`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ until: d }) }); }, [id, until]);
    await page.reload();
    await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toContainText("nicht verfügbar bis");
    await page.evaluate(async (pid) => { await fetch(`/api/players/${pid}/availability`, { method: "DELETE" }); }, id);
  });

  test("ISSUE-003: ein Kalender-Link mit fremdem oder altem Team zeigt die eigenen Termine statt einer Sackgasse", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/kalender?team=00000000-0000-0000-0000-000000000000");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 }).first()).toBeVisible();
    await expect(page).not.toHaveURL(/team=/);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  });
});
