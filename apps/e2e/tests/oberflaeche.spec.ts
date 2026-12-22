import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

test.describe("Rechte in der Oberfläche und Fehlertexte", () => {
  test("Eltern sehen weder Verwaltung noch Termin-Formular, keine englischen Fehlertexte", async ({ page }) => {
    await login(page, users.parent);
    await expect(page.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);

    await page.goto("/admin");
    await expect(page.getByText("Nur für Admins.")).toBeVisible();
    await expect(page.getByRole("button", { name: /einladen/i })).toHaveCount(0);

    const teams = await page.evaluate(async () => (await (await fetch("/api/me")).json()).teams as { id: string }[]);
    await page.goto(`/teams/${teams[0]!.id}/new`);
    await expect(page.getByText(/dürfen nur Trainer/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Anlegen/ })).toHaveCount(0);

    const body = await page.locator("body").innerText();
    expect(body).not.toMatch(/Forbidden|Not Found|Internal Server Error|Fehler \d{3}/);
  });
});

test.describe("Handy-Ansicht", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test("alle sichtbaren Buttons haben mindestens 44 px Trefferfläche", async ({ page }) => {
    const check = async (where: string) => {
      const small: string[] = [];
      for (const b of await page.locator("button:visible").all()) {
        const box = await b.boundingBox();
        if (box && (box.height < 44 || box.width < 44)) small.push(`${where}: "${(await b.innerText()).trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
      return small;
    };
    const small: string[] = [];
    await page.goto("/");
    small.push(...(await check("Login")));
    await login(page, users.parent);
    small.push(...(await check("Termine")));
    await page.getByRole("link", { name: "Details und Zusagen" }).first().click();
    await expect(page.getByRole("heading", { name: "Zusagen" })).toBeVisible();
    small.push(...(await check("Termin")));
    expect(small).toEqual([]);
  });
  test("Navigationslinks haben mindestens 44 px Höhe", async ({ page }) => {
    await login(page, users.admin);
    // M9: Die Tab-Leiste erscheint, sobald die Rechte geladen sind (Admin: Start, Termine, Kalender, Kader).
    await expect(page.getByRole("navigation", { name: "Bereiche" }).getByRole("link")).toHaveCount(4);
    const small: string[] = [];
    for (const l of await page.locator("nav a:visible").all()) {
      const box = await l.boundingBox();
      if (box && box.height < 44) small.push(`"${(await l.innerText()).trim()}" ${Math.round(box.height)} px`);
    }
    expect(await page.locator("nav a:visible").count()).toBeGreaterThan(1);
    expect(small).toEqual([]);
  });

  test("Termine: nächster Termin groß, nach Wochen, Filter je Kind (Vereinfachung Teil B)", async ({ page }) => {
    // Ein Termin für Pauls Team (U13), damit Petra Termine für beide Kinder hat.
    await login(page, users.admin);
    const ok = await page.evaluate(async () => {
      const me = await (await fetch("/api/me")).json();
      const u13 = me.teams.find((t: { name: string }) => t.name === "U13 A");
      const start = new Date(Date.now() + 3 * 86_400_000);
      const res = await fetch(`/api/teams/${u13.id}/events`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 90 * 60_000).toISOString(), location: "Halle Filtertest", weeklyCount: 1 }) });
      return res.ok;
    });
    expect(ok).toBe(true);
    await forgetSession(page);
    await login(page, users.parent); // Petra: Anna (U11) und Paul (U13)
    await expect(page.getByText(/^Als Nächstes, /)).toBeVisible();
    const filter = page.getByRole("group", { name: "Termine zeigen für" });
    await expect(filter.getByRole("button")).toHaveText(["Alle", /Anna|Paul/, /Anna|Paul/]);
    await expect(page.getByRole("radiogroup", { name: "Zusage für Paul" }).first()).toBeVisible();
    await filter.getByRole("button", { name: "Anna" }).click();
    await expect(filter.getByRole("button", { name: "Anna" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("radiogroup", { name: "Zusage für Paul" })).toHaveCount(0);
    await expect(page.getByRole("radiogroup", { name: "Zusage für Anna" }).first()).toBeVisible();
    // Segment 44 px hoch (Tippfläche), Titel des Termins führt zur Terminseite
    const box = await page.getByRole("radiogroup", { name: "Zusage für Anna" }).first().getByRole("radio", { name: "Ja" }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    // Der Link nennt Screenreadern auch Uhrzeit und Ort
    await expect(page.getByRole("link", { name: /bis \d\d:\d\d Uhr, .+, Details und Zusagen/ }).first()).toBeVisible();
    await page.getByRole("link", { name: /Details und Zusagen/ }).first().click();
    await expect(page).toHaveURL(/\/events\//);
  });

  test("Termine: „Vielleicht“ behält auf schmalen Handys sein Symbol, nichts ragt heraus (Review PR 186)", async ({ page }) => {
    await login(page, users.parent);
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/me");
      const maybe = page.getByRole("radiogroup", { name: "Zusage für Anna" }).first().getByRole("radio", { name: "Vielleicht" });
      await maybe.click();
      await expect(maybe).toHaveAttribute("aria-checked", "true");
      expect((await maybe.locator("svg").boundingBox())!.width, `${width} px`).toBeGreaterThanOrEqual(16);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px`).toBeLessThanOrEqual(width);
    }
  });

  test("Suche findet alte Menünamen (D7), Team zeigt „Mein Konto“ (D9)", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/suche?q=Stammdaten");
    const pages = page.getByRole("region").or(page.locator("section")).filter({ has: page.getByRole("heading", { name: "Seiten" }) });
    await pages.getByRole("link", { name: "Stammdaten" }).click();
    await expect(page).toHaveURL(/\/stammdaten$/);
    await forgetSession(page);
    await login(page, users.parent);
    await page.goto("/team");
    await page.getByRole("main").getByRole("link", { name: /Mein Konto/ }).click();
    await expect(page).toHaveURL(/\/konto$/);
  });
});

