import { expect, test, type Page } from "@playwright/test";
import { login, users, forgetSession } from "../helpers";

/** /review PR 199 (22.12.): Zusagen ohne Netz dürfen nie eine neuere Antwort überschreiben und nie an ein anderes Konto geraten. */
const RSVP = "**/api/events/*/rsvp?*";
const firstCard = (page: Page) => page.locator("main section").filter({ has: page.getByRole("radiogroup") }).first();

/** Auf der Terminseite sind es große Knöpfe (aria-pressed) statt des Segmentschalters. */
const answerButton = (page: Page) => (name: string, pressed?: boolean) =>
  page.getByRole("group", { name: /^Zusage für/ }).first().getByRole("button", { name, exact: true, pressed });

/** Erste Zusage auf „Termine“: Adresse und jetziger Stand, damit der Test am Ende aufräumt. */
async function target(page: Page) {
  return page.evaluate(async () => {
    const evs = await (await fetch("/api/me/events")).json();
    const ev = evs.find((e: any) => e.status !== "cancelled" && e.players.length > 0);
    return { url: `/api/events/${ev.id}/rsvp?player=${ev.players[0].playerId}`, eventId: ev.id as string, playerId: ev.players[0].playerId as string, before: ev.players[0].status as string };
  });
}
type Target = Awaited<ReturnType<typeof target>>;
const statusOf = (page: Page, t: Target) => page.evaluate(async (x) => {
  const evs = await (await fetch("/api/me/events")).json();
  return evs.find((e: any) => e.id === x.eventId).players.find((p: any) => p.playerId === x.playerId).status as string;
}, t);
const put = (page: Page, t: Target, status: string) => page.evaluate(async ({ url, status }) => {
  const r = await fetch(url, status === "open" ? { method: "DELETE" } : { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
  if (!r.ok) throw new Error(String(r.status));
}, { url: t.url, status });

test.describe("Zusagen in der Warteschlange", () => {
  let t: Target;
  test.beforeEach(async ({ page }) => {
    await login(page, users.parent1);
    await expect(firstCard(page)).toBeVisible();
    t = await target(page);
    await put(page, t, "maybe");
    await page.reload();
    await expect(firstCard(page).getByRole("radio", { name: "Vielleicht", checked: true })).toBeVisible();
  });
  test.afterEach(async ({ page }) => {
    await page.unroute(RSVP);
    await put(page, t, t.before);
  });
  const offlineNo = async (page: Page) => {
    await page.route(RSVP, (r) => r.abort());
    await firstCard(page).getByRole("radio", { name: "Nein" }).click();
    await expect(firstCard(page).getByText("wird gesendet")).toBeVisible();
    await page.unroute(RSVP);
  };

  test("eine neuere Antwort mit Netz ersetzt die wartende", async ({ page }) => {
    await offlineNo(page);
    await firstCard(page).getByRole("radio", { name: "Ja" }).click();
    await expect.poll(() => statusOf(page, t)).toBe("yes");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(firstCard(page).getByText("wird gesendet")).toHaveCount(0);
    expect(await statusOf(page, t)).toBe("yes");
  });

  test("eine neuere Antwort von einem anderen Gerät bleibt stehen", async ({ page }) => {
    await offlineNo(page);
    await put(page, t, "yes"); // wie von einem anderen Gerät: an der Warteschlange dieser Seite vorbei
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByText("Inzwischen gab es eine neuere Antwort")).toBeVisible();
    await expect(firstCard(page).getByRole("radio", { name: "Ja", checked: true })).toBeVisible();
    expect(await statusOf(page, t)).toBe("yes");
  });

  test("lehnt der Server die wartende Antwort ab, steht wieder der echte Stand da", async ({ page }) => {
    await offlineNo(page);
    await page.route(RSVP, (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "Termin ist abgesagt" }) }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByText("Termin ist abgesagt")).toBeVisible();
    await expect(firstCard(page).getByRole("radio", { name: "Vielleicht", checked: true })).toBeVisible();
  });

  test("auch eine andere Seite sendet die wartende Antwort", async ({ page }) => {
    await offlineNo(page);
    await page.goto("/kalender");
    await expect.poll(() => statusOf(page, t)).toBe("no");
  });

  /**
   * #432: Hält in diesem Fenster die Liste an, aus der die Seite gleich die Ablehnung entfernt. Der Sendelauf liest sie nach der
   * Ablehnung einmal selbst, die Seite danach; angehalten wird das zweite Lesen. Andere Fenster können inzwischen schreiben.
   */
  const holdCleanup = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { held: boolean; release: () => void }, real = IDBObjectStore.prototype.getAll;
    const until = new Promise<void>((r) => { w.release = r; });
    let reads = 0;
    w.held = false;
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: []) {
      const req = real.apply(this, args), late = { result: undefined as unknown, onsuccess: null as null | (() => void) };
      req.onsuccess = async () => {
        late.result = req.result;
        if (req.result.some((e: { failed?: unknown }) => e.failed) && ++reads === 2) { w.held = true; await until; }
        late.onsuccess?.();
      };
      return late as unknown as IDBRequest;
    };
  });

  for (const [where, path] of [["Termine", () => "/me"], ["Terminseite", (x: Target) => `/events/${x.eventId}`]] as const) for (const [what, label, status] of [["gleiche", "Nein", "no"], ["andere", "Ja", "yes"]] as const) {
    test(`${where}: Aufräumen einer Ablehnung lässt die neuere Antwort aus einem anderen Fenster stehen, ${what} Antwort (#432)`, async ({ page: a, context }) => {
      const b = await context.newPage();
      await b.goto("/me");
      await expect(firstCard(b).getByRole("radio", { name: "Vielleicht", checked: true })).toBeVisible();
      await a.goto(path(t));
      const main = a.locator("main");
      const pick = (name: string) => (where === "Termine" ? firstCard(a).getByRole("radio", { name }) : answerButton(a)(name));
      const picked = (name: string) => (where === "Termine" ? firstCard(a).getByRole("radio", { name, checked: true }) : answerButton(a)(name, true));
      await a.route(RSVP, (r) => r.abort());
      await pick("Nein").click();
      await expect(main.getByText("wird gesendet").first()).toBeVisible();
      await a.unroute(RSVP);

      await holdCleanup(a);
      await a.route(RSVP, (r) => r.fulfill({ status: 409, json: { message: "Termin ist abgesagt" } }));
      await a.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => a.evaluate(() => (window as unknown as { held: boolean }).held)).toBe(true);
      await b.route(RSVP, (r) => r.abort());
      await firstCard(b).getByRole("radio", { name: label }).click();
      await expect(firstCard(b).getByText("wird gesendet")).toBeVisible();
      await a.evaluate(() => (window as unknown as { release: () => void }).release());

      await expect(picked(label)).toBeVisible();
      await expect(main.getByText("wird gesendet").first()).toBeVisible();
      await expect(a.getByText("Termin ist abgesagt")).toHaveCount(0);
      expect(await statusOf(a, t)).toBe("maybe");
      await b.close();
      await a.unroute(RSVP);
      await a.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => statusOf(a, t)).toBe(status);
      await expect(main.getByText("wird gesendet")).toHaveCount(0);
      await expect(picked(label)).toBeVisible();
    });
  }

  // 24.12.: Die Terminseite verwarf eine wartende Antwort und merkte die neue ohne Netz nicht vor.
  test("auf der Terminseite wartet eine Antwort ohne Netz und ersetzt die ältere", async ({ page }) => {
    await offlineNo(page);
    await page.route(RSVP, (r) => r.abort());
    await page.goto(`/events/${t.eventId}`);
    const main = page.locator("main");
    const button = answerButton(page);
    await expect(button("Nein", true)).toBeVisible();
    await expect(main.getByText("wird gesendet").first()).toBeVisible();
    await button("Ja").click();
    await expect(page.getByText("Ohne Netz gespeichert", { exact: false })).toBeVisible();
    await expect(button("Ja", true)).toBeVisible();
    await expect(main.getByText("wird gesendet").first()).toBeVisible();
    expect(await statusOf(page, t)).toBe("maybe");
    await page.reload();
    await expect(main.getByText("wird gesendet").first()).toBeVisible();
    await page.unroute(RSVP);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(main.getByText("wird gesendet")).toHaveCount(0);
    await expect(button("Ja", true)).toBeVisible();
    expect(await statusOf(page, t)).toBe("yes");
  });

  test("lehnt der Server sie auf der Terminseite ab, nennt die Seite den Grund und den echten Stand", async ({ page }) => {
    await page.goto(`/events/${t.eventId}`);
    const main = page.locator("main");
    const button = answerButton(page);
    await page.route(RSVP, (r) => r.abort());
    await button("Nein").click();
    await expect(main.getByText("wird gesendet").first()).toBeVisible();
    await page.unroute(RSVP);
    await page.route(RSVP, (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "Termin ist abgesagt" }) }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(main.getByText("Termin ist abgesagt")).toBeVisible();
    await expect(main.getByText("wird gesendet")).toHaveCount(0);
    await expect(button("Vielleicht", true)).toBeVisible();
  });

  test("ein anderes Konto am selben Gerät sendet und verwirft sie nicht", async ({ page }) => {
    await offlineNo(page);
    await forgetSession(page);
    const foreign: string[] = [];
    page.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("/rsvp")) foreign.push(r.url()); });
    await login(page, users.parent);
    await page.goto("/me");
    await expect(page.getByRole("radiogroup").first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(500);
    expect(foreign).toEqual([]);
    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/me");
    await expect.poll(() => statusOf(page, t)).toBe("no");
  });

  test("Dienst-Hinweis steht als ein Satz da und verschwindet nach „Rückgängig“", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.route(RSVP, async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      await r.fulfill({ response: res, json: { ...body, duties: body.status === "no" ? ["Kasse"] : [] } });
    });
    await firstCard(page).getByRole("radio", { name: "Nein" }).click();
    const hint = firstCard(page).getByText("Du hast an diesem Termin den Dienst Kasse.", { exact: false });
    await expect(hint).toBeVisible();
    expect(await hint.evaluate((el) => getComputedStyle(el).display)).toBe("block");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(firstCard(page).getByRole("radio", { name: "Vielleicht", checked: true })).toBeVisible();
    await expect(hint).toHaveCount(0);
  });
});
