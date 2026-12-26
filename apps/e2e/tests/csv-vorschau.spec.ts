import { expect, test, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * Funde aus /review PR 253: Alle CSV-Vorschauen nennen Zeilenfehler in der Sprache der Person und den sichtbaren Ausschnitt,
 * eine späte Antwort zur vorigen Datei gilt nicht mehr, und die Karte „Fitnessdaten“ blitzt nicht auf, wenn sie nicht zusteht.
 * Vorschau-Antworten sind nachgestellt, es wird nichts gespeichert.
 */
const errors = Array.from({ length: 21 }, (_, i) => ({ line: i + 2, message: "Nummer ist ungültig" }));
const file = (text = "a;b\n1;2\n") => ({ name: "liste.csv", mimeType: "text/csv", buffer: Buffer.from(text) });

/** Antwort von /api/me ändern (Sprache des Kontos geht vor das Cookie). */
async function patchMe(page: Page, change: (me: any) => any) {
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: change(await res.json()) });
  });
}
async function english(page: Page) {
  await page.context().addCookies([{ name: "oh-locale", value: "en", url: page.url() }]);
  await patchMe(page, (me) => ({ ...me, user: { ...me.user, locale: "en" } }));
}
async function expectEnglishErrors(page: Page) {
  await expect(page.getByText("Showing 20 of 21 errors.")).toBeVisible();
  await expect(page.getByText("Row 2: Number is invalid", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show more", exact: true }).press("Enter");
  await expect(page.getByText("Row 22: Number is invalid", { exact: true })).toBeFocused();
}

test("Leistungstests: Zeilenfehler auf Englisch, alle erreichbar, späte Antwort zählt nicht", async ({ page }) => {
  await login(page, users.coach);
  await english(page);
  const id = "00000000-0000-4000-8000-000000000001";
  await page.route(`**/api/test-days/${id}`, (route) => route.fulfill({ json: {
    day: { id, name: "Test", heldOn: "2026-12-01", closed: false, teamId: id, teamName: "U11" }, tests: [], players: [], results: [], canRecord: true, canManage: true,
  } }));
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  let late = false;
  await page.route(`**/api/test-days/${id}/import/preview`, async (route) => {
    const ok = !!route.request().postDataJSON().overwrite;
    if (ok) { await held; }
    await route.fulfill({ json: { hash: "x", ok, closed: false, errors: ok ? [] : errors, counts: { new: ok ? 3 : 0, overwrite: 0, skip: 0, same: 0 } } });
    if (ok) late = true;
  });
  await page.goto(`/tests/${id}`);
  await page.locator('input[type="file"]').setInputFiles(file());
  await expectEnglishErrors(page);
  // Schalter an (Antwort hängt) und gleich wieder aus: Es gilt die Antwort zum aktuellen Stand.
  const overwrite = page.locator('input[type="checkbox"]').last();
  await overwrite.click();
  await overwrite.click();
  await expect(page.getByText("Showing 20 of 21 errors.")).toBeVisible();
  release();
  await expect.poll(() => late).toBe(true);
  await page.waitForTimeout(300);
  await expect(page.getByText("Showing 20 of 21 errors.")).toBeVisible();
});

test("Spielplan: Zeilenfehler auf Englisch, „Mehr anzeigen“, kein deutsches „bei“", async ({ page }) => {
  await login(page, users.coach);
  await english(page);
  await page.route("**/api/teams/*/games/import", (route) => route.fulfill({ json: {
    new: 1, exists: 0, errors, rows: [{ line: 30, startsAt: "2026-12-01T18:00:00Z", home: false, opponent: "EC Dummy", location: "Halle", competition: null, status: "new" }],
  } }));
  await page.goto("/spiele");
  await page.locator('input[type="file"]').setInputFiles(file());
  await expectEnglishErrors(page);
  await expect(page.getByRole("cell", { name: "at EC Dummy" })).toBeVisible();
});

test("Spielerprofil: „Fitnessdaten“ erscheint nicht, solange unklar ist, ob die Person sie sehen darf", async ({ page }) => {
  await login(page, users.admin);
  await patchMe(page, (me) => ({ ...me, modules: [...new Set([...me.modules, "fitness"])] }));
  let asked = false;
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/players\/[^/]+\/fitness$/, async (route) => { asked = true; await held; await route.fulfill({ status: 404, json: { message: "Not Found", statusCode: 404 } }); });
  await page.goto("/kader");
  await page.getByRole("main").locator('a[href^="/spieler/"]').first().click();
  await expect.poll(() => asked).toBe(true);
  await expect(page.getByRole("heading", { name: /^Fitnessdaten/ })).toHaveCount(0);
  release();
  await expect(page.getByRole("heading", { name: "Überblick" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Fitnessdaten/ })).toHaveCount(0);
});
