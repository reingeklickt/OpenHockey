import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import de from "@openhockey/shared/messages/de.json";
import en from "@openhockey/shared/messages/en.json";
import { FormerClub } from "../lib/Career";

/** Abschnitt eines früheren Vereins im Profil: Genauigkeit gerechneter Testwerte (#414) und Zahl der Saisons (#413). */
type Former = Parameters<typeof FormerClub>[0]["x"];
const test = (key: string, decimals: number, unit: string, values: number[]): Former["tests"][number] => ({
  key, name: key, unit, valueType: "number", decimals, points: values.map((value, i) => ({ heldOn: `2026-0${i + 1}-10`, value })),
});
const stats = (team: string, season: string) => ({ team, season, values: [] });
const render = (locale: "de" | "en", over: Partial<Former>) => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === "de" ? de : en} timeZone="Europe/Berlin">
    <FormerClub x={{ id: "x", club: "EC Früher", updatedAt: "2026-06-30T10:00:00.000Z", stations: [], honours: [], seasonStats: [], tests: [], ...over }} />
  </NextIntlClientProvider>);
const values = (html: string) => [...html.matchAll(/<dd>([^<]*)<\/dd>/g)].map((m) => m[1]);

describe("FormerClub", () => {
  it("zeigt Mittelwerte so genau wie der Verlauf, Zeiten mit ihren zwei Stellen", () => {
    const tests = [test("Punkte", 0, "Punkte", [10, 31 / 3, 10.5]), test("Sprint", 2, "s", [5.2])];
    expect(values(render("de", { tests }))).toEqual(["10 Punkte", "10,33 Punkte", "10,5 Punkte", "5,20 s"]);
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    try { expect(values(render("en", { tests }))).toEqual(["10 Punkte", "10.33 Punkte", "10.5 Punkte", "5.20 s"]); } finally { vi.unstubAllGlobals(); }
  });

  it("zwei Teams in einer Saison sind eine Saison, beide stehen da", () => {
    const one = [stats("Team A", "2025/26"), stats("Team B", "2025/26")];
    const html = render("de", { seasonStats: one });
    expect(html).toContain("Statistik (1 Saison)");
    expect(html).toContain("Team A");
    expect(html).toContain("Team B");
    expect(render("de", { seasonStats: [...one, stats("Team A", "2026/27")] })).toContain("Statistik (2 Saisons)");
    expect(render("en", { seasonStats: one })).toContain("Statistics (1 season)");
  });
});
