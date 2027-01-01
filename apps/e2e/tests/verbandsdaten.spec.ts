import { expect, test, type Locator, type Page } from "@playwright/test";
import { login, users } from "../helpers";
import { ASSOCIATION_URL } from "../playwright.config";

/**
 * M23 Teil B: Admin richtet einen Anschluss ein, ordnet ein Team zu und ruft ab; der Trainer übernimmt neue Spiele und eine Verlegung.
 * Die Gegenseite ist ein Nachbau (`association-provider.ts`).
 */
/** Ausschnitt des neutralen Formats (`RemoteGame` in packages/shared/src/connections.ts). */
interface RemoteGame { id: string; startsAt: string; timeConfirmed: boolean; opponent: string; home: boolean | null; location: string | null; competition: string | null; status: "planned" | "final" | "cancelled"; score: null }
const at = (days: number) => { const d = new Date(Date.now() + days * 86_400_000); d.setUTCHours(15, 0, 0, 0); return d.toISOString(); };
const game = (id: string, x: Partial<RemoteGame>): RemoteGame => ({ id, startsAt: at(200), timeConfirmed: true, opponent: "EV Verbandsstadt", home: true, location: "Verbandshalle", competition: "Verbandsliga", status: "planned", score: null, ...x });
const schedule = async (page: Page, games: RemoteGame[]) => expect((await page.request.put(`${ASSOCIATION_URL}/games`, { data: games })).ok()).toBe(true);
const switchModule = async (page: Page, name: RegExp, on: boolean) => {
  const box = page.getByRole("checkbox", { name });
  await expect(box).toBeVisible();
  if ((await box.isChecked()) !== on) await box.click();
  await expect(box).toBeChecked({ checked: on });
};
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe.serial("M23: Anschluss an ein Verbandssystem", () => {
  const settings = (page: Page): Locator => page.getByRole("region", { name: "Anschlüsse" });
  const proposals = (page: Page): Locator => page.getByRole("region", { name: "Vorschläge vom Verband" });

  test("Admin: Schlüssel hinterlegen, Team zuordnen, abrufen", async ({ page }) => {
    await schedule(page, [game("v1", {}), game("v2", { startsAt: at(207), opponent: "SC Terminoffen", home: false, timeConfirmed: false, location: null }), game("v3", { startsAt: at(214), opponent: "ERC Ablehnung" }), game("v4", { startsAt: at(221), opponent: "TSV Zweitspiel" })]);
    // Langsames Speichern: „Teams“ wartet, bis der neue Schlüssel gilt.
    await page.route(/club\/connections\/[^/]+$/, async (r) => { if (r.request().method() === "PATCH") await new Promise((d) => setTimeout(d, 500)); await r.continue(); });
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await switchModule(page, /^Spiele und Statistik/, true);
    await switchModule(page, /^Anschlüsse/, true);
    await page.goto("/verwaltung/module/connections");
    const form = settings(page).getByRole("form", { name: "Anschluss hinzufügen" });
    await form.getByLabel("Name").fill("Landesverband");
    await form.getByLabel("Zugangsschlüssel (API-Key)").fill("falsch");
    await form.getByRole("button", { name: "Hinzufügen" }).click();
    const item = settings(page).getByRole("listitem").filter({ hasText: "Landesverband" });
    await expect(item).toContainText("Aus");
    // Ohne Bestätigung der Liga lässt sich nichts abfragen.
    await item.getByRole("button", { name: "Teams: Landesverband" }).click();
    await item.getByLabel("Kennung des Wettbewerbs beim Anbieter").fill("liga-1");
    await item.getByRole("button", { name: "Teams laden" }).click();
    await expect(item.getByRole("alert")).toContainText("Tag der schriftlichen Bestätigung");
    await item.getByRole("button", { name: "Ändern: Landesverband" }).click();
    await item.getByLabel("Schriftliche Bestätigung vom").fill("2026-08-01");
    await item.getByRole("checkbox", { name: "Alle sechs Stunden abrufen" }).click();
    await item.getByRole("button", { name: "Speichern" }).click();
    await expect(item).toContainText("Ein");
    await item.getByRole("button", { name: "Teams: Landesverband" }).click();
    await item.getByLabel("Kennung des Wettbewerbs beim Anbieter").fill("liga-1");
    await item.getByRole("button", { name: "Teams laden" }).click();
    await expect(item.getByRole("alert")).toContainText("lehnt die Zugangsdaten ab");
    await item.getByRole("button", { name: "Ändern: Landesverband" }).click();
    await item.getByLabel("Zugangsschlüssel (API-Key)").fill("verbands-schluessel");
    await item.getByRole("button", { name: "Speichern" }).click();
    await item.getByRole("button", { name: "Teams: Landesverband" }).click();
    await item.getByLabel("Kennung des Wettbewerbs beim Anbieter").fill("liga-1");
    await item.getByRole("button", { name: "Teams laden" }).click();
    await item.getByLabel("Team beim Anbieter").selectOption({ label: "Dummy EV U11" });
    await item.getByLabel("Team im Verein").selectOption({ label: "U11 A" });
    await item.getByRole("button", { name: "Zuordnen" }).click();
    await expect(item.getByRole("button", { name: "Zuordnung U11 A zu Dummy EV U11 entfernen" })).toBeVisible();
    await item.getByRole("button", { name: "Jetzt abrufen: Landesverband" }).click();
    await expect(item).toContainText("4 offene Vorschläge");
    await expect(page.locator("body")).not.toContainText("verbands-schluessel");
    await page.setViewportSize({ width: 375, height: 812 });
    await noSideScroll(page);
  });

  test("Trainer: neue Spiele übernehmen, offene Uhrzeit eintragen, ablehnen", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, users.coach);
    await page.goto("/spiele");
    await expect(proposals(page)).toContainText("4 Vorschläge");
    await noSideScroll(page);
    await proposals(page).getByRole("button", { name: "Ablehnen: Gegen ERC Ablehnung" }).click();
    await expect(proposals(page)).toContainText("3 Vorschläge");
    await proposals(page).getByRole("button", { name: "Alle neuen übernehmen (2)" }).click();
    await expect(page.getByRole("link", { name: /EV Verbandsstadt/ })).toBeVisible();
    await expect(proposals(page)).toContainText("Ein Vorschlag");
    const open = proposals(page).getByRole("listitem", { name: "Bei SC Terminoffen" });
    const accept = open.getByRole("button", { name: "Übernehmen" });
    await expect(accept).toBeDisabled();
    await open.getByLabel("Uhrzeit").fill("18:30");
    await accept.click();
    await expect(proposals(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /SC Terminoffen/ })).toContainText("18:30");
  });

  test("Verlegung: alt und neu sehen, nur Gewähltes übernehmen; danach alles wieder aus", async ({ page }) => {
    await schedule(page, [game("v1", { startsAt: at(201), location: "Ausweichhalle" }), game("v2", { startsAt: at(207), opponent: "SC Terminoffen", home: false, timeConfirmed: false, location: null }), game("v4", { startsAt: at(221), opponent: "TSV Zweitspiel", status: "cancelled" })]);
    await login(page, users.admin);
    await page.goto("/verwaltung/module/connections");
    const headers = { origin: new URL(page.url()).origin };
    const venue = await (await page.request.post("/api/venues", { headers, data: { name: "Ausweichhalle" } })).json();
    const teams = (await (await page.request.get("/api/me")).json()).teams as { id: string; name: string }[];
    const busy = await page.request.post(`/api/teams/${teams.find((x) => x.name === "U11 A")!.id}/events`, { headers, data: { type: "training", startsAt: at(201), endsAt: at(201).replace("T15", "T16"), venueId: venue.id } });
    expect(busy.ok()).toBe(true);
    // Neuer Schlüssel hebt die Wartezeit von zehn Minuten auf.
    const item = settings(page).getByRole("listitem").filter({ hasText: "Landesverband" });
    await item.getByRole("button", { name: "Ändern: Landesverband" }).click();
    await item.getByLabel("Zugangsschlüssel (API-Key)").fill("verbands-schluessel");
    await item.getByRole("button", { name: "Speichern" }).click();
    await item.getByRole("button", { name: "Jetzt abrufen: Landesverband" }).click();
    await expect(item).toContainText("2 offene Vorschläge");
    await page.goto("/spiele");
    const moved = proposals(page).getByRole("listitem", { name: "Gegen EV Verbandsstadt" });
    await expect(moved.getByRole("checkbox", { name: /^Ort: Ausweichhalle/ })).toBeChecked();
    await expect(moved).toContainText("bisher Verbandshalle");
    // Halle belegt: Die Warnung gilt nur für diese Auswahl. Wer danach etwas abwählt, übernimmt nicht aus Versehen den alten Stand.
    await moved.getByRole("button", { name: "Übernehmen" }).click();
    await expect(moved.getByRole("button", { name: "Trotzdem übernehmen" })).toBeVisible();
    await moved.getByRole("checkbox", { name: /^Beginn:/ }).click();
    await expect(moved.getByRole("button", { name: "Trotzdem übernehmen" })).toHaveCount(0);
    await expect(proposals(page)).not.toContainText("schon belegt");
    await moved.getByRole("button", { name: "Übernehmen" }).click();
    await expect(page.getByRole("link", { name: /EV Verbandsstadt/ })).toContainText("Ausweichhalle");
    await page.request.post(`/api/events/${(await busy.json())[0].id}/cancel`, { headers });
    await page.request.patch(`/api/venues/${venue.id}`, { headers, data: { archived: true } });
    const off = proposals(page).getByRole("listitem", { name: "Gegen TSV Zweitspiel" });
    await expect(off).toContainText("Beim Verband abgesagt");
    await off.getByRole("button", { name: "Ausblenden" }).click();
    await expect(proposals(page)).toHaveCount(0);

    // Gemeinsame Datenbank: Anschluss und Bereich wieder weg.
    await page.goto("/verwaltung/module/connections");
    await item.getByRole("button", { name: "Entfernen: Landesverband" }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Entfernen" }).click();
    await expect(item).toHaveCount(0);
    await switchModule(page, /^Anschlüsse/, false);
  });
});
