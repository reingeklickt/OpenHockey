import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * #431, #383: Derselbe Testtag in zwei Fenstern eines Geräts. Beide teilen sich die Warteschlange; nach dem Senden zeigt jedes den Stand
 * des Servers, und niemand überschreibt unbemerkt eine Korrektur aus dem anderen Fenster.
 */
const RESULTS = "**/api/test-days/*/results/**";
const field = (page: Page) => page.getByLabel("Versuch 1", { exact: true });
const status = (page: Page) => page.getByRole("status").filter({ hasText: /gesendet|gespeichert|wartet|Netz/ });
const enter = async (page: Page, value: string) => { await field(page).fill(value); await field(page).press("Tab"); };
const offline = (ctx: BrowserContext) => ctx.route(RESULTS, (r) => r.abort());
const online = (ctx: BrowserContext) => ctx.unroute(RESULTS);
/** Sofort senden statt auf den Zeitgeber zu warten. */
const sendNow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));

test.describe("Testtag in zwei Fenstern", () => {
  let id: string;
  let a: Page, b: Page;
  const server = async () => (await (await a.request.get(`/api/test-days/${id}`)).json()).results.map((r: { value: number; revision: number }) => [r.value, r.revision]);

  test.beforeEach(async ({ page, context }) => {
    await login(page, users.coach);
    const teamId = (await (await page.request.get("/api/me")).json()).teams.find((t: { name: string }) => t.name === "U11 A").id;
    ({ id } = await (await page.request.post("/api/test-days", { data: { teamId, name: "E2E zwei Fenster", heldOn: "2026-08-04", metricKeys: ["test_broad_jump"] } })).json());
    [a, b] = [page, await context.newPage()];
    for (const p of [a, b]) { await p.goto(`/tests/${id}/erfassen`); await expect(status(p)).toContainText("Alles gesendet"); }
  });
  test.afterEach(async ({ context }) => {
    await online(context);
    expect((await a.request.delete(`/api/test-days/${id}`)).ok()).toBe(true);
  });

  /** Wartet, bis das Gerät die Eingabe gespeichert hat (`undefined`: Leeren). Vorher ginge sie beim Schließen des Fensters verloren. */
  const queued = (value: number | undefined) => expect.poll(() => a.evaluate(() => new Promise<(number | undefined)[]>((done) => {
    const open = indexedDB.open("openhockey-outbox");
    open.onsuccess = () => {
      const all = open.result.transaction("requests").objectStore("requests").getAll();
      all.onsuccess = () => { open.result.close(); done(all.result.map((e: { request: { body?: { value: number } } }) => e.request.body?.value)); };
    };
  }))).toEqual([value]);

  /** A hat 150 eingegeben, B ersetzt das ohne Netz, B ist zu, A sendet. */
  const replacedInB = async (context: BrowserContext, value: string) => {
    await offline(context);
    await enter(a, "150");
    await expect(status(a)).toContainText("wartet");
    await b.reload();
    await expect(field(b)).toHaveValue("150");
    await enter(b, value);
    await queued(Number(value)); // „wartet“ steht schon wegen der 150 da
    await b.close();
    await online(context);
    await sendNow(a);
    await expect(status(a)).toContainText("Alles gesendet");
  };

  test("A sendet die Fassung aus B und zeigt sie; die nächste Korrektur baut darauf auf", async ({ context }) => {
    await replacedInB(context, "160");
    expect(await server()).toEqual([[160, 1]]);
    await expect(field(a)).toHaveValue("160");
    await enter(a, "155");
    await expect.poll(server).toEqual([[155, 2]]);
    await expect(status(a)).toContainText("Alles gesendet");
  });

  test("A sendet das Leeren aus B und zeigt ein leeres Feld", async ({ context }) => {
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await offline(context);
    await b.reload();
    await enter(b, "");
    await expect(status(b)).toContainText("wartet");
    await b.close();
    await online(context);
    await sendNow(a);
    await expect.poll(server).toEqual([]);
    await expect(field(a)).toHaveValue("");
  });

  test("B hat das Leeren schon gesendet und ist zu: A zeigt trotzdem ein leeres Feld", async ({ context }) => {
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await expect(status(a)).toContainText("Alles gesendet");
    await offline(context);
    await b.reload();
    await expect(field(b)).toHaveValue("150");
    // Die Anfrage kommt an, die Antwort erlebt B nicht mehr.
    let arrived = false;
    await b.route(RESULTS, async (r) => { await r.fetch(); arrived = true; });
    await enter(b, "");
    await expect.poll(() => arrived).toBe(true);
    await b.close();
    expect(await server()).toEqual([]);
    await online(context);
    await sendNow(a);
    await expect(field(a)).toHaveValue("");
    await expect(status(a)).toContainText("Alles gesendet");
  });

  test("B sendet selbst: A zeigt den neuen Wert, auch denselben noch einmal und nach dem Leeren", async () => {
    await enter(b, "160");
    await expect(field(a)).toHaveValue("160");
    await enter(a, "160");
    await enter(a, "165");
    await expect(field(b)).toHaveValue("165");
    await expect.poll(server).toEqual([[165, 2]]);
    await enter(b, "");
    await expect(field(a)).toHaveValue("");
    await expect.poll(server).toEqual([]);
  });

  test("Begonnene Eingabe bleibt stehen und überschreibt die Korrektur aus B nicht", async () => {
    await field(a).fill("155");
    await enter(b, "160");
    await expect.poll(server).toEqual([[160, 1]]);
    await expect(status(a)).toContainText("Alles gesendet");
    await a.waitForTimeout(1000); // A hat den neuen Stand geladen, das Feld behält den Text
    await expect(field(a)).toHaveValue("155");
    await field(a).press("Tab");
    await expect(a.getByText("Inzwischen hat jemand diesen Versuch geändert")).toBeVisible();
    await enter(a, "156"); // auch eine zweite Eingabe ohne Neuladen nicht
    await expect(status(a)).toContainText("1 Wert nicht gespeichert");
    expect(await server()).toEqual([[160, 1]]);
    await a.getByRole("button", { name: "Verwerfen und neu laden" }).click();
    await expect(field(a)).toHaveValue("160");
  });

  for (const [name, value, rev] of [["geänderter", "160", 160], ["gleicher", "150", 150]] as const) {
    test(`Alte Ablehnung in A verwerfen lässt die neue Fassung aus B stehen, ${name} Wert (#383)`, async ({ context }) => {
      await context.route(RESULTS, (r) => r.fulfill({ status: 400, json: { message: "Zu weit" } }));
      await enter(a, "150");
      await expect(a.getByText(/Nicht gespeichert/)).toBeVisible();
      await context.unroute(RESULTS);
      await offline(context);
      await b.reload();
      await enter(b, value);
      await expect(status(b)).toContainText("wartet");
      await b.close();
      await online(context);
      await a.getByRole("button", { name: "Verwerfen und neu laden" }).click();
      await expect.poll(server).toEqual([[rev, 1]]);
      await expect(field(a)).toHaveValue(value);
      await expect(status(a)).toContainText("Alles gesendet");
    });
  }

  test("Fenster mit leerem Feld und gestörtem Abruf überschreibt den ersten Wert nicht", async () => {
    await b.route(`**/api/test-days/${id}`, (r) => r.fulfill({ status: 503, json: {} }));
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await expect(field(b)).toHaveValue("");
    await enter(b, "160");
    await expect(b.getByText("Inzwischen hat jemand diesen Versuch geändert")).toBeVisible();
    await enter(b, "161");
    await expect(status(b)).toContainText("1 Wert nicht gespeichert");
    expect(await server()).toEqual([[150, 1]]);
  });

  test("Antwort verloren: die eigene Korrektur danach ist kein Konflikt", async ({ context }) => {
    await context.route(RESULTS, async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await expect(status(a)).toContainText("wartet");
    await enter(a, "151");
    await expect.poll(server).toEqual([[151, 2]]);
    await expect(status(a)).toContainText("Alles gesendet");
  });

  test("Korrektur vor der Antwort verdeckt den Konflikt nicht, auch wenn dieses Fenster die Fassung des anderen sendet", async () => {
    await enter(a, "150");
    await expect(field(b)).toHaveValue("150");
    // B bleibt auf 150. Die Anfrage von A kommt nie weg, B sendet sie mit; währenddessen gibt B zweimal selbst etwas ein.
    await b.route(`**/api/test-days/${id}`, (r) => r.fulfill({ status: 503, json: {} }));
    await a.route(RESULTS, (r) => r.abort());
    await enter(a, "160");
    await expect(status(a)).toContainText("wartet");
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await b.route(RESULTS, async (r) => { const res = await r.fetch(); await held; await r.fulfill({ response: res }); }, { times: 1 });
    await sendNow(b);
    await expect.poll(server).toEqual([[160, 2]]);
    await enter(b, "170");
    await enter(b, "171");
    release();
    await expect(b.getByText("Inzwischen hat jemand diesen Versuch geändert")).toBeVisible();
    await enter(b, "172");
    await expect(status(b)).toContainText("1 Wert nicht gespeichert");
    expect(await server()).toEqual([[160, 2]]);
  });

  test("Leeren und neu eingeben ohne Netz meldet keinen Konflikt", async ({ context }) => {
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await enter(a, "151");
    await expect.poll(server).toEqual([[151, 2]]);
    await offline(context);
    await enter(a, "");
    await expect(status(a)).toContainText("wartet");
    await enter(a, "152");
    await online(context);
    await sendNow(a);
    await expect.poll(server).toEqual([[152, 3]]);
    await expect(status(a)).toContainText("Alles gesendet");
  });

  /** #454: B ist ein zweites Gerät (eigene Warteschlange, kein Hinweis von A), mit demselben oder einem anderen berechtigten Konto. */
  for (const [who, account] of [["dasselbe Konto", users.coach], ["eine zweite Person", "manager@dummy.test"]] as const) {
    test(`Verspätete Eingabe nach dem Leeren auf einem zweiten Gerät, ${who} (#454)`, async ({ context, browser }) => {
      const other = await browser.newContext();
      try {
        const c = await other.newPage();
        await login(c, account);
        const state = async () => { const r = await (await a.request.get(`/api/test-days/${id}`)).json(); return [...r.results, ...r.cleared].map((x: { value?: number; revision: number }) => [x.value ?? null, x.revision]); };
        const conflict = a.getByText(/Nicht gespeichert/);
        /** A und C sehen 150, A gibt ohne Netz etwas ein und lädt neu, C handelt, A kommt zurück. */
        const late = async (mine: string, act: () => Promise<void>) => {
          await enter(a, "150");
          await expect.poll(async () => (await state())[0]?.[0]).toBe(150);
          await expect(status(a)).toContainText("Alles gesendet");
          await c.goto(`/tests/${id}/erfassen`);
          await expect(field(c)).toHaveValue("150");
          await offline(context);
          await enter(a, mine);
          await expect(status(a)).toContainText("wartet");
          await a.reload();
          await expect(field(a)).toHaveValue(mine);
          await act();
          await online(context);
          await sendNow(a);
        };
        const discardMine = async (value: string) => { await a.getByRole("button", { name: "Verwerfen und neu laden" }).click(); await expect(field(a)).toHaveValue(value); await expect(conflict).toHaveCount(0); };

        // Geleert: 155 kommt nicht zurück. Nach dem Verwerfen geht eine neue Eingabe.
        const empty = async () => { await enter(c, ""); await expect.poll(async () => (await state())[0]?.[0]).toBeNull(); };
        await late("155", empty);
        await expect(a.getByText(/Inzwischen wurde dieser Versuch geleert.*Beim Server steht jetzt: kein Wert\. Deine Eingabe: 155 cm/)).toBeVisible();
        expect(await state()).toEqual([[null, 2]]);
        await discardMine("");

        // Geleert und 160 eingegeben: Weder 155 noch ein altes Leeren ändert etwas; bewusst übernehmen geht.
        const refill = async () => { await empty(); await enter(c, "160"); await expect.poll(async () => (await state())[0]?.[0]).toBe(160); };
        await late("155", refill);
        await expect(a.getByText(/Beim Server steht jetzt: 160 cm\. Deine Eingabe: 155 cm/)).toBeVisible();
        expect(await state()).toEqual([[160, 5]]);
        await a.getByRole("button", { name: "Meine Eingabe übernehmen" }).click();
        await expect.poll(state).toEqual([[155, 6]]);
        await expect(field(a)).toHaveValue("155");
        await expect(conflict).toHaveCount(0);
        await late("", refill);
        await expect(a.getByText(/Beim Server steht jetzt: 160 cm\. Deine Eingabe: kein Wert/)).toBeVisible();
        expect((await state())[0]![0]).toBe(160);
        await discardMine("160");
      } finally { await other.close(); }
    });
  }

  test("Leeren mit verlorener Antwort, dann neu eingeben: kein Konflikt (#454)", async ({ context }) => {
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await expect(status(a)).toContainText("Alles gesendet");
    await context.route(RESULTS, async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
    await enter(a, "");
    await expect.poll(server).toEqual([]);
    await expect(status(a)).toContainText("wartet");
    await enter(a, "152");
    await expect.poll(server).toEqual([[152, 3]]);
    await expect(status(a)).toContainText("Alles gesendet");
    await enter(a, "");
    await expect.poll(server).toEqual([]);
    await enter(a, "153");
    await expect.poll(server).toEqual([[153, 5]]);
  });

  test("Während des Sendens geleert, dann ohne neuen Abruf neu eingegeben: kein Konflikt (#454)", async () => {
    await b.close();
    await a.route(`**/api/test-days/${id}`, (r) => r.fulfill({ status: 503, json: {} }));
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await a.route(RESULTS, async (r) => { const res = await r.fetch(); await held; await r.fulfill({ response: res }); }, { times: 1 });
    await enter(a, "150");
    await expect.poll(server).toEqual([[150, 1]]);
    await enter(a, "");
    await queued(undefined);
    release();
    await expect.poll(server).toEqual([]);
    await expect(status(a)).toContainText("Alles gesendet");
    await enter(a, "152");
    await expect.poll(server).toEqual([[152, 3]]);
  });

  test("Schnelle Korrekturen in einem Fenster melden keinen Konflikt", async () => {
    for (const v of ["150", "151", "152"]) await enter(a, v);
    await expect(status(a)).toContainText("Alles gesendet");
    await expect.poll(async () => (await server())[0]?.[0]).toBe(152);
    await expect(a.getByText(/Nicht gespeichert/)).toHaveCount(0);
    await expect(field(b)).toHaveValue("152");
  });
});
