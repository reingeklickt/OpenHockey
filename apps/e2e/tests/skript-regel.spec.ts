import { expect, test } from "@playwright/test";

/** #480: Eingebettete Skripte laufen nur mit der Zufallszahl der Seite. */
test("Skript-Regel: eigene Skripte laufen, eingeschleuste nicht", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) blocked.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem("oh-theme", "dark"));
  const first = (await page.goto("/"))!.headers()["content-security-policy"]!;
  const nonce = /script-src 'self' 'nonce-([^']+)'(;|$)/.exec(first)?.[1];
  expect(nonce).toBeTruthy();
  expect(/script-src[^;]*/.exec(first)![0]).not.toContain("unsafe");
  // Das Skript für das Farbschema und die Anmeldung (Hydration) arbeiten.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "Anmelden", exact: true })).toBeVisible();
  expect(blocked).toEqual([]);

  await page.evaluate(() => { const x = document.createElement("script"); x.textContent = "window.boese = 1"; document.body.append(x); });
  expect(await page.evaluate(() => (window as { boese?: number }).boese)).toBeUndefined();
  await expect.poll(() => blocked.length).toBeGreaterThan(0);

  const again = (await page.goto("/gibt-es-nicht"))!.headers()["content-security-policy"]!;
  expect(again).toContain("'nonce-");
  expect(again).not.toContain(nonce!);
  expect((await page.request.get("/icons/icon-192.png")).headers()["content-security-policy"]).toContain("script-src 'self';");
});
