import "fake-indexeddb/auto"; // echte Transaktionen im Speicher, idb-keyval und die Warteschlange bleiben unverändert
import { clear, createStore } from "idb-keyval";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression: QA M16 ISSUE-004 — Einträge, die während eines laufenden Sendens dazukamen, warteten bis zum nächsten Zeitgeber
// (Erfassen am Testtag zeigte bis zu 10 s „2 Werte warten auf das Senden“, obwohl das Netz da war).
// Found by /qa on 2026-12-19
// Report: openhockey/qa-19-12-m16/QA-M16.md (Projektdateien)

const sent: string[] = [];
const bodies: unknown[] = [];
let onSend: ((path: string) => Promise<void>) | null = null;
let revisionOf: (path: string) => number = () => 1;
vi.mock("../lib/api", () => ({
  ApiError: class ApiError extends Error { constructor(public status: number, message: string, public body?: any) { super(message); } },
  api: async (path: string, opts?: { body?: unknown }) => { sent.push(path); bodies.push(opts?.body); if (onSend) await onSend(path); return { revision: revisionOf(path) }; },
}));

const { discard, enqueue, flush, list } = await import("../lib/outbox");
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
