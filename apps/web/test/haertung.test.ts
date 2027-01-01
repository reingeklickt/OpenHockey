import { describe, expect, it } from "vitest";
import { VIDEO_TOKEN_TTL_MS } from "@openhockey/shared";
// @ts-expect-error Konfiguration ohne Typen
import nextConfig from "../next.config.mjs";
import { RENEW_AFTER_MS, withTokenOf } from "../lib/video/play-link";

describe("Kopfzeilen (#484)", () => {
  it("nicht gebrauchte Gerätefunktionen sind auf allen Seiten aus", async () => {
    const all = (await (nextConfig as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> }).headers()).find((h) => h.source === "/:path*")!;
    const value = all.headers.find((h) => h.key === "Permissions-Policy")!.value;
    for (const f of ["camera", "microphone", "geolocation", "payment"]) expect(value).toContain(`${f}=()`);
    for (const f of ["fullscreen", "clipboard-write", "autoplay"]) expect(value).not.toContain(f);
  });
});

describe("Abspiel-Link erneuern (#483)", () => {
  it("tauscht nur den Schlüssel, die Datei bleibt", () => {
    expect(withTokenOf("https://oh.example/api/video-files/alt.sig/720p/seg7.ts", "/api/video-files/neu.$&/master.m3u8")).toBe("https://oh.example/api/video-files/neu.$&/720p/seg7.ts");
    expect(withTokenOf("/film.webm", "/api/video-files/neu/master.m3u8")).toBe("/film.webm");
    expect(withTokenOf("/api/video-files/alt/x.ts", "/film.webm")).toBe("/api/video-files/alt/x.ts");
  });
  it("vor dem Ablauf", () => { expect(RENEW_AFTER_MS).toBeLessThan(VIDEO_TOKEN_TTL_MS); });
});
