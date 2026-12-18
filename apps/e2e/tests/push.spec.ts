import { expect, test } from "@playwright/test";
import { login, PASSWORD, users } from "../helpers";

test.describe("PWA und Push (ohne echte Zustellung, die prüft die manuelle Checkliste)", () => {
  test("Manifest ist erreichbar und installierbar", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const m = await res.json();
    expect(m).toMatchObject({ name: "OpenHockey", lang: "de", start_url: "/", display: "standalone" });
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const i of m.icons) expect((await request.get(i.src)).status()).toBe(200);
    expect((await request.get("/apple-touch-icon.png")).status()).toBe(200);
  });

  test("sw.js kommt ohne Cache und als JavaScript, ohne Offline-Cache im Code", async ({ request }) => {
    const res = await request.get("/sw.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-cache");
    expect(res.headers()["content-type"]).toContain("javascript");
    const code = await res.text();
    expect(code).toContain("notificationclick");
    expect(code).not.toMatch(/caches\.|fetch\(/);
  });

  test("Service Worker registriert sich nach der Anmeldung", async ({ page }) => {
    await login(page, users.parent);
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/"))?.scope ?? "")).toMatch(/\/$/);
  });

  test("ohne VAPID-Schlüssel blendet die Oberfläche den Push-Bereich aus, E-Mail bleibt", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/benachrichtigungen");
    await expect(page.getByLabel("E-Mails bei neuen und geänderten Terminen")).toBeVisible();
    await expect(page.getByRole("button", { name: /Push auf diesem Gerät/ })).toHaveCount(0);
    await expect(page.getByLabel(/Push-Meldungen/)).toHaveCount(0);
  });

  test("mit aktivem Push zeigt die Oberfläche Schalter und Knopf (Serverantwort simuliert)", async ({ page, context }) => {
    await context.grantPermissions(["notifications"]);
    // Headless-Chromium meldet die Berechtigung trotzdem als "denied" (Knopf entfällt): für den Oberflächentest fest auf "default" setzen.
    await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "default" }));
    await page.route("**/api/push/config", (r) => r.fulfill({ json: { enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" } }));
    await login(page, users.parent);
    await page.goto("/konto/benachrichtigungen");
    await expect(page.getByLabel(/Push-Meldungen/)).toBeChecked();
    await expect(page.getByRole("button", { name: "Push auf diesem Gerät einschalten" })).toBeVisible();
  });

  test("Push-Schalter ist unabhängig vom Mail-Schalter und bleibt nach dem Neuladen", async ({ page }) => {
    await page.route("**/api/push/config", (r) => r.fulfill({ json: { enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" } }));
    await login(page, users.parent1);
    await page.goto("/konto/benachrichtigungen");
    await page.getByLabel(/Push-Meldungen/).click();
    await expect(page.getByLabel(/Push-Meldungen/)).not.toBeChecked();
    await expect(page.getByLabel("E-Mails bei neuen und geänderten Terminen")).toBeChecked();
    await page.getByLabel(/Push-Meldungen/).click(); // zurück, damit andere Tests unberührt bleiben
    await expect(page.getByLabel(/Push-Meldungen/)).toBeChecked();
  });

  test("?club= im Link wird einmalig ausgewertet und aus der Adresse entfernt", async ({ page }) => {
    await login(page, users.parent);
    const club = await page.evaluate(async () => (await (await fetch("/api/me")).json()).clubs[0].id as string);
    await page.goto(`/me?club=${club}`);
    await expect(page).toHaveURL(/\/me$/);
    expect(await page.evaluate(() => localStorage.getItem("oh-club"))).toBe(club);
  });

  test("Link aus einer Mail ohne Anmeldung: ?club= übersteht die Anmeldung", async ({ page }) => {
    await login(page, users.parent);
    const club = await page.evaluate(async () => (await (await fetch("/api/me")).json()).clubs[0].id as string);
    // Erst weg von /me (die Anmeldeseite ruft keine API auf), damit keine alte Anfrage mit 401 dazwischen umleitet.
    await page.goto("/");
    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
    await page.goto(`/me?club=${club}`);
    await expect(page).toHaveURL((u) => u.pathname === "/" && u.searchParams.get("next") === `/me?club=${club}`);
    await page.getByLabel("E-Mail", { exact: true }).fill(users.parent);
    await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page).toHaveURL(/\/me$/);
    expect(await page.evaluate(() => localStorage.getItem("oh-club"))).toBe(club);
  });
});
