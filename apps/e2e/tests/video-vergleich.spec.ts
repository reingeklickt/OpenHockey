import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * Issues #385 bis #390: Vergleich, Playlist und Zeitleiste mit echten Medienereignissen. Der Test-Chromium spielt kein H.264, darum
 * liefert der Test kleine VP8-Dateien aus FFmpeg und die Antworten der API selbst; Rechte und Links prüft v090k.test.ts.
 */
const T = "00000000-0000-4000-8000-0000000000aa";
const id = (c: string) => `00000000-0000-4000-8000-0000000000${c.toLowerCase().repeat(2)}`;
let film: Buffer;

test.beforeAll(() => {
  const file = join(mkdtempSync(join(tmpdir(), "oh-e2e-film-")), "film.webm");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10", "-t", "6", "-c:v", "libvpx", "-g", "5", file]);
  film = readFileSync(file);
});

/** Anmelden, Videos und Abspiel-Links ersetzen; Chromium gilt hier als Browser, der die Datei selbst abspielt. */
async function setup(page: Page, videos: string[]) {
  await login(page, users.coach);
  await page.addInitScript(() => { HTMLMediaElement.prototype.canPlayType = () => "maybe"; delete (window as { MediaSource?: unknown }).MediaSource; });
  await page.route("**/film.webm", (r) => {
    const from = Number(/bytes=(\d+)-/.exec(r.request().headers().range ?? "")?.[1] ?? 0);
    return r.fulfill({ status: 206, body: film.subarray(from), headers: { "content-type": "video/webm", "accept-ranges": "bytes", "content-range": `bytes ${from}-${film.length - 1}/${film.length}` } });
  });
  await page.route("**/api/videos/*/play", (r) => r.fulfill({ json: { src: "/film.webm", poster: "", offsetMs: 0, startMs: 0, endMs: 6000 } }));
  for (const v of videos) await page.route(`**/api/videos/${id(v)}`, (r) => r.fulfill({ json: { id: id(v), teamId: T, title: `Video ${v}`, status: "ready", full: true } }));
}
const listOf = (page: Page, videos: string[]) => page.route(`**/api/teams/${T}/videos`, (r) => r.fulfill({ json: { videos: videos.map((v) => ({ id: id(v), title: `Video ${v}`, status: "ready" })) } }));
const ready = (v: Locator) => expect.poll(() => v.evaluate((x: HTMLVideoElement) => x.readyState)).toBeGreaterThanOrEqual(2);
const paused = (page: Page) => page.locator("video").evaluateAll((all) => all.map((v) => (v as HTMLVideoElement).paused));
const rates = (page: Page) => page.locator("video").evaluateAll((all) => all.map((v) => (v as HTMLVideoElement).playbackRate));

test.describe("Videovergleich", () => {
  test("die gemeinsame Taste folgt dem, was wirklich läuft (#385)", async ({ page }) => {
    await setup(page, ["A", "B"]);
    await listOf(page, ["A", "B"]);
    await page.goto(`/video/vergleich?a=${id("A")}&b=${id("B")}`);
    const both = page.getByRole("group", { name: "Beide zusammen" });
    await expect(page.locator("video")).toHaveCount(2);
    for (const v of await page.locator("video").all()) await ready(v);
    await both.getByRole("button", { name: "Beide abspielen" }).click();
    await expect.poll(() => paused(page)).toEqual([false, false]);
    const stop = both.getByRole("button", { name: "Beide anhalten" });
    await expect(stop).toBeVisible();
    // Einzeln angehalten: Solange eines läuft, hält die Taste an; stehen beide, startet sie beide mit einem Druck (Tastatur).
    await page.getByRole("button", { name: "Pause", exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toHaveCount(1); // Die Beschriftung folgt erst dem Ereignis des Players.
    await expect(stop).toBeVisible();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const start = both.getByRole("button", { name: "Beide abspielen" });
    await start.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => paused(page)).toEqual([false, false]);
    // Beide laufen bis zum Ende: wieder die Startaktion.
    await page.locator("video").evaluateAll((all) => { for (const v of all as HTMLVideoElement[]) v.currentTime = 5.6; });
    await expect(start).toBeVisible();
    await start.click();
    await expect.poll(() => paused(page)).toEqual([false, false]);
    await stop.click();
    // Abgewiesener Start: Meldung, und die Taste behauptet nichts.
    await page.locator("video").evaluateAll((all) => { for (const v of all) (v as HTMLVideoElement).play = () => Promise.reject(new DOMException("nein", "NotAllowedError")); });
    await start.click();
    await expect(page.getByText("Der Browser hat das Video nicht gestartet.")).toHaveCount(2);
    await expect(start).toBeVisible();

    // Englisch: Die Sprache kommt aus dem Konto, hier nur für diese Seite.
    await page.route("**/api/me", async (r) => { const a = await r.fetch(); const me = await a.json(); await r.fulfill({ response: a, json: { ...me, user: { ...me.user, locale: "en" } } }); });
    await page.reload();
    await expect(page.getByRole("button", { name: "Play both" })).toBeVisible();
  });

  test("das gemeinsame Tempo gilt auch für ein später geladenes Video (#386)", async ({ page }) => {
    await setup(page, ["A", "B", "C"]);
    await listOf(page, ["A", "B", "C"]);
    await page.goto(`/video/vergleich?a=${id("A")}&b=${id("B")}`);
    await ready(page.locator("video").last());
    await page.getByLabel("Tempo").selectOption("0.5");
    await expect.poll(() => rates(page)).toEqual([0.5, 0.5]);
    // C kommt verzögert; beim Laden setzt der Browser das Tempo zurück.
    await page.route(`**/api/videos/${id("C")}/play`, async (r) => { await new Promise((f) => setTimeout(f, 600)); await r.fallback(); });
    const second = page.getByLabel("Zweites Video");
    await second.selectOption(id("C"));
    await ready(page.locator("video").last());
    expect(await rates(page)).toEqual([0.5, 0.5]);
    await second.selectOption("");
    await expect(page.locator("video")).toHaveCount(1);
    await second.selectOption(id("B"));
    await ready(page.locator("video").last());
    await expect(page.getByLabel("Tempo")).toHaveValue("0.5");
    expect(await rates(page)).toEqual([0.5, 0.5]);
    await page.getByLabel("Tempo").selectOption("1");
    await expect.poll(() => rates(page)).toEqual([1, 1]);
    // Ein Bild vor geht weiter für beide.
    await page.getByRole("button", { name: "Beide ein Bild vor" }).click();
    await expect.poll(() => page.locator("video").evaluateAll((all) => all.every((v) => (v as HTMLVideoElement).currentTime > 0))).toBe(true);
  });

  test("Ladefehler, leere Liste und entfallenes Video sind drei Meldungen (#387)", async ({ page }) => {
    await setup(page, ["A", "B"]);
    await listOf(page, ["A"]);
    await page.route(`**/api/teams/${T}/videos`, (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
    await page.goto(`/video/vergleich?a=${id("A")}&b=${id("B")}`);
    const both = page.getByRole("group", { name: "Beide zusammen" });
    const retry = page.getByRole("button", { name: "Erneut versuchen" });
    await expect(page.getByText(/Die Liste der Videos konnte nicht geladen werden/)).toBeVisible();
    await expect(both).toHaveCount(0);
    await ready(page.locator("video"));
    await page.locator("video").evaluate((v: HTMLVideoElement) => { v.currentTime = 2; });
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Das zweite Video gibt es nicht mehr/)).toBeVisible();
    expect(await page.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(2);
    await expect(both).toHaveCount(0);
    await page.getByLabel("Zweites Video").selectOption(id("A"));
    await expect(both).toBeVisible();
    await expect(page.getByText(/Das zweite Video gibt es nicht mehr/)).toHaveCount(0);

    await listOf(page, []);
    await page.goto(`/video/vergleich?a=${id("A")}`);
    await expect(page.getByText("In diesem Team gibt es kein fertiges Video zum Vergleichen.")).toBeVisible();
    await expect(retry).toHaveCount(0);
  });
});

test("Playlist: Auswahl bleibt beim Umsortieren, „läuft“ nur während der Wiedergabe (#389, #390)", async ({ page }) => {
  await setup(page, ["A"]);
  let order = ["A", "B", "C"];
  await page.route("**/api/video-playlists/*", async (r) => {
    if (r.request().method() === "PUT") { order = (r.request().postDataJSON() as { clipIds: string[] }).clipIds.map((x) => ["A", "B", "C"].find((c) => id(c) === x)!); return r.fulfill({ json: {} }); }
    return r.fulfill({ json: { id: "p", teamId: T, title: "Tore", canAnnotate: true, shares: [], items: order.map((c) => ({ id: id(c), title: `Clip ${c}`, startMs: 0, endMs: 6000, videoId: id("A"), videoTitle: "Video A", status: "ready" })) } });
  });
  await page.goto(`/video/playlist/${id("F")}`);
  const row = (c: string) => page.getByRole("listitem").filter({ hasText: `Clip ${c}` });
  const video = page.locator("video");
  await ready(video);
  await expect(row("A")).toContainText("ausgewählt");
  await expect(page.getByText("läuft", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /Clip B$/ }).click();
  await expect(row("B")).toContainText("läuft");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row("B")).toContainText("ausgewählt");
  await video.evaluate((v: HTMLVideoElement) => { v.dataset.same = "1"; });

  await row("B").getByRole("button", { name: "Nach oben" }).click();
  await expect(page.getByRole("button", { name: "1. Clip B" })).toBeVisible();
  await expect(row("B")).toContainText("ausgewählt");
  await row("B").getByRole("button", { name: "Nach unten" }).click();
  await expect(page.getByRole("button", { name: "2. Clip B" })).toBeVisible();
  await row("A").getByRole("button", { name: "Entfernen" }).click();
  await expect(page.getByRole("button", { name: "1. Clip B" })).toBeVisible();
  await expect(row("B")).toContainText("ausgewählt");
  // Derselbe Abspieler, weiter angehalten: Nichts wurde neu geladen oder gestartet.
  await expect(video).toHaveAttribute("data-same", "1");
  expect(await paused(page)).toEqual([true]);

  // Automatischer Übergang in der neuen Reihenfolge, danach bleibt der letzte Clip stehen.
  await page.getByRole("button", { name: "Abspielen", exact: true }).click();
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 5.6; });
  await expect(row("C")).toContainText("läuft");
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 5.6; });
  await expect(row("C")).toContainText("ausgewählt");
  // Entfällt der gewählte Clip, rückt der Nachbar nach, ohne zu starten; am Ende bleibt der leere Zustand.
  await row("C").getByRole("button", { name: "Entfernen" }).click();
  await expect(row("B")).toContainText("ausgewählt");
  await ready(video);
  expect(await paused(page)).toEqual([true]);
  await row("B").getByRole("button", { name: "Entfernen" }).click();
  await expect(video).toHaveCount(0);
});

for (const width of [360, 390]) test(`Zeitleiste: enge Marker einzeln erreichbar bei ${width} px (#388)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await setup(page, []);
  const marker = (n: number, s: number) => ({ id: `m${n}`, atMs: s * 1000, buttonId: "b", note: "", fromGame: false, players: [] });
  await page.route(`**/api/videos/${id("A")}`, (r) => r.fulfill({ json: {
    id: id("A"), teamId: T, title: "Video A", status: "ready", durationMs: 3_600_000, gameId: null, full: true, canManage: false, canAnnotate: width === 390, locked: false, clips: [], drawings: [], shares: [], players: [], groups: [],
    buttons: [{ id: "b", key: null, label: "Tor", color: "#0a7d3c", leadMs: 0, lagMs: 0, archived: false }], markers: [marker(1, 0), marker(2, 10), marker(3, 11), marker(4, 11.4), marker(5, 1800), marker(6, 3600)],
  } }));
  await page.goto(`/video/${id("A")}`);
  const line = page.getByRole("group", { name: "Zeitleiste der Marker" });
  const group = line.getByRole("button", { name: "4 Marker „Tor“ von 0:00 bis 0:11, zur Auswahl" });
  await group.focus();
  await page.keyboard.press("Enter");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  for (const name of ["Tor 0:00", "Tor 0:10", "Tor 0:11,0", "Tor 0:11,4", "Tor 30:00", "Tor 1:00:00"]) await expect(line.getByRole("button", { name, exact: true })).toBeVisible();
  const boxes = await line.getByRole("button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON() as DOMRect));
  for (const [i, b] of boxes.entries()) {
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
    for (const c of boxes.slice(i + 1)) expect(b.right <= c.left + 0.5 || c.right <= b.left + 0.5 || b.bottom <= c.top + 0.5 || c.bottom <= b.top + 0.5).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await ready(page.locator("video"));
  await page.locator("video").evaluate((v: HTMLVideoElement) => { v.dataset.at = ""; v.addEventListener("seeking", () => { v.dataset.at = "gesprungen"; }); });
  await line.getByRole("button", { name: "Tor 0:10", exact: true }).click();
  await expect(page.locator("video")).toHaveAttribute("data-at", "gesprungen");
  if (process.env.SHOTS) await line.screenshot({ path: `${process.env.SHOTS}/zeitleiste-${width}.png` });
});
