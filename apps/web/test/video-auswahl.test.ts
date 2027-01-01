import { describe, expect, it } from "vitest";
import { keepChoice, nextClip } from "../lib/video/playlist";
import { groupMarks } from "../lib/video/timeline-groups";

const clips = (ids: string, open = "") => [...ids].map((id) => ({ id, status: open.includes(id) ? "queued" : "ready" }));

describe("Playlist: Auswahl über die Id (#390)", () => {
  it("bleibt beim Umsortieren und beim Entfernen anderer Clips", () => {
    const b = { id: "b", auto: true };
    expect(keepChoice(clips("abc"), clips("bac"), b)).toBe(b);
    expect(keepChoice(clips("abc"), clips("bc"), b)).toBe(b);
  });
  it("nimmt am Anfang den ersten fertigen Clip, ohne ihn zu starten", () => {
    expect(keepChoice([], clips("abc", "a"), { id: null, auto: false })).toEqual({ id: "b", auto: false });
  });
  it("entfällt der gewählte Clip, rückt der Nachbar nach, ohne zu starten", () => {
    expect(keepChoice(clips("abc"), clips("ac"), { id: "b", auto: true })).toEqual({ id: "c", auto: false });
    expect(keepChoice(clips("abc"), clips("ab"), { id: "c", auto: true })).toEqual({ id: "b", auto: false });
    expect(keepChoice(clips("a"), [], { id: "a", auto: true })).toEqual({ id: null, auto: false });
  });
  it("der nächste Clip folgt der jetzigen Reihenfolge und überspringt nicht fertige", () => {
    expect(nextClip(clips("bac"), "b")).toBe("a");
    expect(nextClip(clips("abc", "b"), "a")).toBe("c");
    expect(nextClip(clips("abc"), "c")).toBeNull();
  });
});

describe("Zeitleiste: Tasten von 44 px (#388)", () => {
  const mark = (s: number) => ({ id: String(s), atMs: s * 1000, title: "Tor" });
  const hour = 3600_000;
  it("fasst enge Marker zusammen und lässt keine Tasten überdecken oder überstehen", () => {
    for (const width of [180, 230, 800]) {
      const groups = groupMarks([mark(11), mark(3600), mark(0), mark(10), mark(1800), mark(3400)], hour, width);
      expect(groups[0]!.marks.map((m) => m.id)).toEqual(["0", "10", "11"]);
      expect(groups.flatMap((g) => g.marks)).toHaveLength(6);
      groups.forEach((g, i) => {
        expect(g.center).toBeGreaterThanOrEqual(22);
        expect(g.center).toBeLessThanOrEqual(width - 22);
        if (i) expect(g.center - groups[i - 1]!.center).toBeGreaterThanOrEqual(44);
      });
    }
  });
  it("zeigt den Punkt an der wahren Stelle, auch am Rand", () => {
    const [first, last] = groupMarks([mark(0), mark(3600)], hour, 400);
    expect([first!.center + first!.dot - 22, last!.center + last!.dot - 22]).toEqual([8, 392]);
    expect(groupMarks([mark(1800)], hour, 400)).toMatchObject([{ center: 200, dot: 22 }]);
  });
  it("zeichnet nichts, solange die Breite fehlt", () => expect(groupMarks([mark(1)], hour, 0)).toEqual([]));
});
