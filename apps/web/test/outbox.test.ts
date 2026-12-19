import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression: QA M16 ISSUE-004 — Einträge, die während eines laufenden Sendens dazukamen, warteten bis zum nächsten Zeitgeber
// (Erfassen am Testtag zeigte bis zu 10 s „2 Werte warten auf das Senden“, obwohl das Netz da war).
// Found by /qa on 2026-12-19
// Report: openhockey/qa-19-12-m16/QA-M16.md (Projektdateien)

// IndexedDB (idb-keyval) durch eine Map ersetzen; die Warteschlange selbst bleibt echt.
const store = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => { store.set(k, v); },
  del: async (k: string) => { store.delete(k); },
  entries: async () => [...store.entries()],
}));

const sent: string[] = [];
let onSend: ((path: string) => Promise<void>) | null = null;
vi.mock("../lib/api", () => ({
  ApiError: class ApiError extends Error { constructor(public status: number, message: string, public body?: any) { super(message); } },
  api: async (path: string) => { sent.push(path); if (onSend) await onSend(path); return { revision: 1 }; },
}));

const { enqueue, flush, list } = await import("../lib/outbox");

describe("outbox.flush", () => {
  beforeEach(() => { store.clear(); sent.length = 0; onSend = null; });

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
});
