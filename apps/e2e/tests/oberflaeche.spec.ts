import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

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
    // M9: Die Tab-Leiste erscheint, sobald die Rechte geladen sind (Admin: Termine, Teamwechsel, Stammdaten, Verwaltung).
    await expect(page.getByRole("navigation", { name: "Bereiche" }).getByRole("link")).toHaveCount(4);
    const small: string[] = [];
    for (const l of await page.locator("nav a:visible").all()) {
      const box = await l.boundingBox();
      if (box && box.height < 44) small.push(`"${(await l.innerText()).trim()}" ${Math.round(box.height)} px`);
    }
    expect(await page.locator("nav a:visible").count()).toBeGreaterThan(1);
    expect(small).toEqual([]);
  });
});
