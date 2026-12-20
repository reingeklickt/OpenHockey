import { describe, expect, it } from "vitest";
import { clipWindow, cutHlsPlaylist, gameEventVideoMs, videoClipSchema } from "./video";

const PL = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:6", "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD",
  "#EXTINF:6.000000,", "seg_00000.ts", "#EXTINF:6.000000,", "seg_00001.ts", "#EXTINF:6.000000,", "seg_00002.ts", "#EXTINF:3.5,", "seg_00003.ts", "#EXT-X-ENDLIST", ""].join("\n");

describe("v0.9.0 Teil M: HLS-Liste auf einen Clip zuschneiden", () => {
  it("behält nur die Abschnitte, die das Fenster berühren", () => {
    const r = cutHlsPlaylist(PL, 7_000, 12_500);
    expect([...r.segments]).toEqual(["seg_00001.ts", "seg_00002.ts"]);
    expect(r.firstStartMs).toBe(6_000);
    expect(r.text).toContain("#EXT-X-MEDIA-SEQUENCE:1");
    expect(r.text).not.toContain("seg_00000.ts");
    expect(r.text.trim().endsWith("#EXT-X-ENDLIST")).toBe(true);
    expect(r.text).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
  });
  it("ganzes Video bleibt ganz", () => {
    const r = cutHlsPlaylist(PL, 0, 1e9);
    expect(r.segments.size).toBe(4);
    expect(r.firstStartMs).toBe(0);
  });
  it("Fenster an einer Grenze nimmt den Nachbarn nicht mit", () => {
    expect([...cutHlsPlaylist(PL, 6_000, 12_000).segments]).toEqual(["seg_00001.ts"]);
  });
});

describe("v0.9.0 Teil L: Marker und Clips", () => {
  it("Spielereignis: Abschnittsbeginn plus Spielzeit, ohne Abgleich null", () => {
    expect(gameEventVideoMs(2, 90, [60_000, 1_500_000])).toBe(1_590_000);
    expect(gameEventVideoMs(3, 90, [60_000, 1_500_000])).toBeNull();
    expect(gameEventVideoMs(1, null, [0])).toBeNull();
    expect(gameEventVideoMs(1, 10, [null])).toBeNull();
  });
  it("Clipfenster nie vor 0 und nie hinter dem Ende", () => {
    expect(clipWindow(4_000, 10_000, 5_000, null)).toEqual({ startMs: 0, endMs: 9_000 });
    expect(clipWindow(58_000, 2_000, 5_000, 60_000)).toEqual({ startMs: 56_000, endMs: 60_000 });
  });
  it("Clip: Ende nach Anfang, höchstens 10 Minuten", () => {
    expect(videoClipSchema.safeParse({ title: "a", startMs: 5, endMs: 5 }).success).toBe(false);
    expect(videoClipSchema.safeParse({ title: "a", startMs: 0, endMs: 600_001 }).success).toBe(false);
    expect(videoClipSchema.safeParse({ title: "a", startMs: 0, endMs: 600_000 }).success).toBe(true);
  });
});
