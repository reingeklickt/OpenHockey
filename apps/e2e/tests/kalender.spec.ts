import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

test.describe("Kalender-Abo (M6)", () => {
  test("Admin schaltet frei, Eltern erzeugen den Link, Kalender-App ruft ohne Anmeldung ab, Abo beenden", async ({ page, browser }) => {
    await login(page, users.parent1);
    await page.goto("/konto/kalender");
    await expect(page.getByRole("region", { name: "Kalender-Abo" })).toContainText("nicht freigegeben");

    const adminCtx = await browser.newContext();
    const admin = await adminCtx.newPage();
    await login(admin, users.admin);
    await admin.goto("/verwaltung/module");
    // M11: Das Kalender-Abo ist ein Bereich (Modul) unter Einstellungen.
    const setting = admin.getByRole("region", { name: "Module des Vereins" });
    await setting.getByRole("checkbox", { name: /Kalender-Abo/ }).click();
    await expect(setting.getByText(/^Gespeichert/)).toBeVisible();
    await expect(setting.getByRole("checkbox", { name: /Kalender-Abo/ })).toBeChecked();
    await adminCtx.close();

    await page.goto("/konto/kalender");
    const box = page.getByRole("region", { name: "Kalender-Abo" });
    await box.getByRole("button", { name: "Link erzeugen" }).click();
    const url = await box.getByLabel("Abo-Link").inputValue();
    expect(url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    await expect(box.getByRole("link", { name: "In Kalender-App öffnen" })).toHaveAttribute("href", url.replace(/^https?:/, "webcal:"));

    // Eigener Kontext ohne Cookies, wie eine Kalender-App.
    const app = await browser.newContext();
    const res = await app.request.get(url);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/calendar");
    const body = await res.text();
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("U11 A");
    expect(body).not.toContain("Ben"); // keine Kindernamen

    await box.getByRole("button", { name: "Abo beenden" }).click();
    await expect(box.getByRole("status")).toContainText("gilt nicht mehr");
    expect((await app.request.get(url)).status()).toBe(404);
    await app.close();
  });

  test("ISSUE-001: Texte versprechen kein „ohne Namen“ für den frei geschriebenen Hinweis, Terminformular warnt", async ({ page }) => {
    // Hinweis ist Freitext und steht im Abo; die Oberfläche darf nicht behaupten, der Kalender sei frei von Namen.
    await login(page, users.parent1);
    await page.goto("/konto/kalender");
    const box = page.getByRole("region", { name: "Kalender-Abo", exact: true });
    await expect(box).toContainText("Hinweis");
    await expect(box).not.toContainText("ohne Namen");
    await expect(box).toContainText("keine Namen von Kindern, keine Zusagen");

    await login(page, users.coach);
    const teams = await page.evaluate(async () => (await (await fetch("/api/me")).json()).teams as { id: string }[]);
    await page.goto(`/teams/${teams[0]!.id}/new`);
    await expect(page.getByText("Der Hinweis steht auch im Kalender-Abo")).toBeVisible();
  });
});
