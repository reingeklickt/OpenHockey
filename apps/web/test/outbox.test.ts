import "fake-indexeddb/auto"; // echte Transaktionen im Speicher, idb-keyval und die Warteschlange bleiben unverändert
import { clear, createStore } from "idb-keyval";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regression: QA M16 ISSUE-004 — Einträge, die während eines laufenden Sendens dazukamen, warteten bis zum nächsten Zeitgeber
// (Erfassen am Testtag zeigte bis zu 10 s „2 Werte warten auf das Senden“, obwohl das Netz da war).
// Found by /qa on 2026-12-19
// Report: openhockey/qa-19-12-m16/QA-M16.md (Projektdateien)

const sent: string[] = [];
const bodies: unknown[] = [];
let onSend: ((path: string) => Promise<void>) | null = null;
let revisionOf: (path: string) => number = () => 1;
vi.mock("../lib/api", () => ({
  ApiError: class ApiError extends Error { constructor(public status: number, message: string, public body?: any, public retryAfterMs?: number) { super(message); } },
  api: async (path: string, opts?: { body?: unknown }) => { sent.push(path); bodies.push(opts?.body); if (onSend) await onSend(path); return { revision: revisionOf(path) }; },
}));

const { discard, enqueue, flush, list, onSentElsewhere } = await import("../lib/outbox");
const { ApiError } = await import("../lib/api");
const reset = async () => { await clear(createStore("openhockey-outbox", "requests")); sent.length = 0; bodies.length = 0; onSend = null; revisionOf = () => 1; };

describe("outbox.flush", () => {
  beforeEach(reset);

  it("sendet Einträge mit, die während des Sendens dazukommen", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    // Während /a unterwegs ist, tippt jemand den nächsten Wert ein.
    onSend = async (path) => { if (path === "/a") await enqueue("s", "b", { method: "PUT", path: "/b", body: { value: 2 } }); };
    const r = await flush("s");
    expect(sent).toEqual(["/a", "/b"]);
    expect(r.sent.map((x) => x.id)).toEqual(["a", "b"]);
    expect(await list("s")).toEqual([]);
  });

  it("sendet einen während des Sendens ersetzten Eintrag in der neuen Fassung, aber nicht doppelt", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    onSend = async () => { if (sent.length === 1) await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 3 } }); };
    await flush("s");
    expect(sent).toEqual(["/a", "/a"]);
    expect(await list("s")).toEqual([]);
  });

  // /review PR 152: Die zweite schnelle Korrektur trug noch den alten Stand und bekam einen Konflikt gegen die eigene Änderung.
  it("baut eine Korrektur auf dem Stand auf, den der eigene Eintrag gerade erzeugt hat", async () => {
    let rev = 2;
    revisionOf = () => ++rev;
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 5, baseRevision: 2 } });
    onSend = async () => {
      if (sent.length === 1) await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 6, baseRevision: 2 } });
      if (sent.length === 2) await enqueue("s", "a", { method: "DELETE", path: "/a?revision=2" });
    };
    await flush("s");
    expect(bodies.slice(0, 2)).toEqual([{ value: 5, baseRevision: 2 }, { value: 6, baseRevision: 3 }]);
    expect(sent).toEqual(["/a", "/a", "/a?revision=4"]);
    expect(await list("s")).toEqual([]);
  });

  it("baut nur auf gesendeten Werten auf, die in der Eingabe stehen (#431)", async () => {
    let rev = 0;
    revisionOf = () => ++rev;
    const put = (value: number, over: number[]) => enqueue("s", "a", { method: "PUT", path: "/a", over, body: { value, baseRevision: 0 } });
    await put(1, []);
    onSend = async () => {
      if (sent.length === 1) await put(2, [1]);
      if (sent.length === 2) await put(7, []); // anderes Fenster, dort war das Feld noch leer
    };
    await flush("s");
    expect(bodies).toEqual([{ value: 1, baseRevision: 0 }, { value: 2, baseRevision: 1 }, { value: 7, baseRevision: 0 }]);
  });

  it("verlorene Antwort: gesehener Wert beim Server ist kein Konflikt, ein fremder schon (#431)", async () => {
    const conflict = (value: number, own = true) => async () => { onSend = null; throw new ApiError(409, "Inzwischen geändert", { code: "changed", value, revision: 4, own }); };
    const put = (id: string) => enqueue("s", id, { method: "PUT", path: `/${id}`, over: [1, 2], body: { value: 3, baseRevision: 0 } });
    await put("a");
    onSend = conflict(1);
    expect((await flush("s")).sent).toHaveLength(1);
    expect(bodies).toEqual([{ value: 3, baseRevision: 0 }, { value: 3, baseRevision: 4 }]);
    await put("b");
    onSend = conflict(9);
    expect((await flush("s")).sent).toHaveLength(0);
    expect(await list("s")).toMatchObject([{ id: "b", failed: { status: 409 } }]);
    await enqueue("s", "b", { method: "DELETE", path: "/b?revision=0", over: [3] });
    onSend = conflict(3);
    await flush("s");
    expect(sent.at(-1)).toBe("/b?revision=4");
    expect(await list("s")).toEqual([]);
    // Gleicher Wert, aber von einer anderen Person: bleibt ein Konflikt.
    await put("c");
    onSend = conflict(1, false);
    expect((await flush("s")).sent).toHaveLength(0);
    // Ein anderes Fenster hat inzwischen eine neuere Eingabe gesendet: die alte nicht noch einmal.
    await put("d");
    onSend = async () => { await discard("s", "d"); await conflict(1)(); };
    sent.length = 0;
    await flush("s");
    expect(sent).toEqual(["/d"]);
  });

  it("meldet anderen Fenstern nur, was wirklich ankam (#431)", async () => {
    const other = new BroadcastChannel("openhockey-outbox"), seen: unknown[] = [];
    other.onmessage = (e) => { seen.push(e.data); };
    const fn = vi.fn(), stop = onSentElsewhere("s", fn);
    try {
      await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
      onSend = async () => { throw new ApiError(0, "kein Netz"); };
      await flush("s");
      onSend = null;
      await flush("s");
      await vi.waitFor(() => expect(seen).toEqual(["s"]));
      other.postMessage("anderer"); other.postMessage("s");
      await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    } finally { stop(); other.close(); }
  });

  it("setzt bei Live-Ereignissen `revision` und lässt einen Eintrag ohne Stand unverändert", async () => {
    let rev = 0;
    revisionOf = () => ++rev;
    await enqueue("s", "e", { method: "PUT", path: "/e", body: { kind: "goal", revision: 4 } });
    onSend = async () => {
      if (sent.length === 1) await enqueue("s", "e", { method: "PUT", path: "/e", body: { kind: "shot", revision: 4 } });
      if (sent.length === 2) await enqueue("s", "f", { method: "PUT", path: "/f", body: { kind: "goal" } });
    };
    await flush("s");
    expect(bodies).toEqual([{ kind: "goal", revision: 4 }, { kind: "shot", revision: 1 }, { kind: "goal" }]);
  });

  it("lässt eine Korrektur, die einen anderen Stand kennt, unverändert", async () => {
    revisionOf = () => 3;
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 5, baseRevision: 2 } });
    onSend = async () => { if (sent.length === 1) await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 6, baseRevision: 7 } }); };
    await flush("s");
    expect(bodies).toEqual([{ value: 5, baseRevision: 2 }, { value: 6, baseRevision: 7 }]);
  });
});

// /review PR 199: Nach abgelaufener Anmeldung galt der Eintrag als abgelehnt und ging verloren.
describe("outbox.flush bei abgelaufener Anmeldung", () => {
  beforeEach(reset);
  it("behält den Eintrag und sendet ihn nach der Anmeldung", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { status: "no" } });
    onSend = async () => { throw new ApiError(401, "Bitte anmelden"); };
    await flush("s");
    expect((await list("s")).map((e) => e.failed)).toEqual([undefined]);
    onSend = null;
    expect((await flush("s")).sent.map((x) => x.id)).toEqual(["a"]);
    expect(await list("s")).toEqual([]);
  });
});

// Regression: #278 / QA ISSUE-001 — Lehnte der Server einen Eintrag ab, überschrieb der alte Eintrag eine Korrektur,
// die während des Sendens eingegeben wurde. Das Feld zeigte den neuen Wert, gesendet wurde er nie.
// Found by /qa on 2026-12-26
// Report: openhockey/qa-26-12-pr277/QA-Bericht.md (Projektdateien)
describe("outbox.flush, wenn der Server einen inzwischen geänderten Eintrag ablehnt", () => {
  beforeEach(reset);

  it("sendet nach einem 409 die neuere Korrektur", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 180 } });
    onSend = async () => {
      if (sent.length > 1) return;
      await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 185 } });
      throw new ApiError(409, "Konflikt");
    };
    const r = await flush("s");
    expect(bodies).toEqual([{ value: 180 }, { value: 185 }]);
    expect(r.sent.map((x) => x.id)).toEqual(["a"]);
    expect(await list("s")).toEqual([]);
  });

  it("zeigt bei erneutem 409 die neuere Korrektur als abgelehnt, nicht die alte", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 180 } });
    onSend = async () => {
      if (sent.length === 1) await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 185 } });
      throw new ApiError(409, "Konflikt", { code: "conflict" });
    };
    await flush("s");
    expect(await list("s")).toMatchObject([{ request: { body: { value: 185 } }, failed: { status: 409, message: "Konflikt", code: "conflict" } }]);
  });

  it("behält einen neuen Wert, wenn das vorige Löschen mit 404 endet", async () => {
    await enqueue("s", "a", { method: "DELETE", path: "/a" });
    onSend = async () => {
      if (sent.length > 1) return;
      await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 7 } });
      throw new ApiError(404, "Nicht gefunden");
    };
    await flush("s");
    expect(bodies).toEqual([undefined, { value: 7 }]);
    expect(await list("s")).toEqual([]);
  });

  it("holt einen während des Sendens verworfenen Eintrag nicht zurück", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    onSend = async () => { await discard("s", "a"); throw new ApiError(409, "Konflikt"); };
    await flush("s");
    expect(await list("s")).toEqual([]);
  });

  it("ohne Änderung bleibt es dabei: 409 steht als abgelehnt da, 404 beim Löschen ist erledigt", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    await enqueue("s", "b", { method: "DELETE", path: "/b" });
    onSend = async (path) => { throw new ApiError(path === "/a" ? 409 : 404, "nein"); };
    await flush("s");
    expect(await list("s")).toMatchObject([{ id: "a", failed: { status: 409 } }]);
  });
});

// #383: Verwerfen in einem Tab entfernte die Korrektur aus dem anderen.
describe("outbox.discard mit angezeigter Fassung", () => {
  beforeEach(reset);
  const reject = async () => { await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } }); onSend = async () => { throw new ApiError(409, "Konflikt"); }; await flush("s"); onSend = null; return (await list("s"))[0]!; };

  it("behält eine inzwischen eingegebene Fassung, auch mit gleichem Inhalt", async () => {
    for (const value of [2, 1]) {
      await reset();
      const shown = await reject();
      await enqueue("s", "a", { method: "PUT", path: "/a", body: { value } });
      expect(await discard("s", "a", shown)).toBe(false);
      sent.length = 0;
      await flush("s");
      expect(sent).toEqual(["/a"]);
      expect(await list("s")).toEqual([]);
    }
  });

  it("verwirft eine unveränderte Ablehnung", async () => {
    expect(await discard("s", "a", await reject())).toBe(true);
    expect(await list("s")).toEqual([]);
  });
});

// #384, #392: Wartezeit des Servers und Durchläufe ohne Anfrage.
describe("outbox.flush und Wartezeiten", () => {
  beforeEach(async () => { await reset(); vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  const put = (id: string) => enqueue("w", id, { method: "PUT", path: `/${id}`, body: {} });

  it("wartet bei 429 die genannte Zeit, danach steigend, und setzt nach Erfolg zurück", async () => {
    await put("a"); await put("b");
    onSend = async () => { throw new ApiError(429, "zu viel", undefined, 60_000); };
    expect((await flush("w")).waitUntil).toBe(1_060_000);
    vi.setSystemTime(1_010_000);
    await put("c");
    expect(await flush("w")).toMatchObject({ attempted: false, offline: false, waitUntil: 1_060_000 });
    expect(sent).toEqual(["/a"]);
    vi.setSystemTime(1_060_000);
    onSend = async () => { throw new ApiError(503, "gestört"); };
    expect((await flush("w")).waitUntil).toBe(1_080_000);
    expect((await list("w")).map((e) => [e.id, e.failed])).toEqual([["a", undefined], ["b", undefined], ["c", undefined]]);
    vi.setSystemTime(1_080_000);
    onSend = null;
    const ok = await flush("w");
    expect(ok.sent.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(ok.waitUntil).toBeUndefined();
    await put("d");
    onSend = async () => { throw new ApiError(503, "gestört"); };
    expect((await flush("w")).waitUntil).toBe(1_090_000);
    vi.setSystemTime(1_090_000); onSend = null; await flush("w");
  });

  it("meldet einen Durchlauf ohne Anfrage, auch wenn nur Abgelehntes liegt", async () => {
    expect(await flush("w")).toMatchObject({ attempted: false, offline: false });
    await put("a");
    onSend = async () => { throw new ApiError(400, "nein"); };
    expect((await flush("w")).attempted).toBe(true);
    expect((await flush("w")).attempted).toBe(false);
  });
});

// #328: Der Speicher des Geräts fällt aus.
describe("outbox bei Speicherfehlern", () => {
  beforeEach(reset);
  afterEach(() => { vi.restoreAllMocks(); });
  const fail = () => { throw new DOMException("voll", "QuotaExceededError"); };

  it("wirft beim Aufnehmen und behält frühere Einträge", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(fail);
    await expect(enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 2 } })).rejects.toBeDefined();
    expect((await list("s")).map((e) => e.request.body)).toEqual([{ value: 1 }]);
  });

  it("sendet nach bestätigtem Versand nicht noch einmal und meldet kein fehlendes Netz", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(fail);
    expect(await flush("s")).toMatchObject({ offline: false, storageError: true, sent: [{ id: "a" }] });
    expect(await list("s")).toEqual([]);
    expect((await flush("s")).storageError).toBe(true);
    spy.mockRestore();
    expect((await flush("s")).storageError).toBeUndefined();
    expect(sent).toEqual(["/a"]);
  });

  it("behält eine Korrektur, die nach dem gescheiterten Abschließen kommt", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(fail);
    await flush("s");
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 2 } });
    spy.mockRestore();
    await flush("s");
    expect(bodies).toEqual([{ value: 1 }, { value: 2 }]);
    expect(await list("s")).toEqual([]);
  });

  it("zeigt eine Ablehnung, auch wenn das Gerät sie nicht vermerken konnte", async () => {
    await enqueue("s", "a", { method: "PUT", path: "/a", body: { value: 1 } });
    onSend = async () => { vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(fail); throw new ApiError(409, "Konflikt"); };
    expect((await flush("s")).storageError).toBe(true);
    expect(await list("s")).toMatchObject([{ failed: { status: 409 } }]);
    vi.restoreAllMocks(); onSend = null;
    await flush("s");
    expect(sent).toEqual(["/a"]);
    expect(await list("s")).toMatchObject([{ failed: { status: 409 } }]);
  });
});
