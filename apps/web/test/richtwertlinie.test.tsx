import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import de from "@openhockey/shared/messages/de.json";
import en from "@openhockey/shared/messages/en.json";
import { LoadBasis } from "../lib/LoadBasis";
import { chartData } from "../lib/tests/chart-data";
import { TargetLegend } from "../lib/tests/TestHistory";

const render = (locale: "de" | "en", node: ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === "de" ? de : en} timeZone="Europe/Berlin">{node}</NextIntlClientProvider>);
const p = (heldOn: string, target: number | null, minTarget: number | null = null) => ({ heldOn, value: 5, target, minTarget });

describe("chartData: Richtwert je Testtag statt Rückprojektion (#320)", () => {
  it("gleicher Richtwert: durchgehende Linie ohne Zwischenstellen", () => {
    expect(chartData([p("2026-01-01", 10, 4), p("2026-02-01", 10, 4)])).toMatchObject({ values: [5, 5], targets: [10, 10], mins: [4, 4] });
  });
  it("Wechsel: Lücke zwischen den Testtagen, der unveränderte Mindestwert läuft durch", () => {
    const d = chartData([p("2026-01-01", 10, 4), p("2026-02-01", 12, 4)]);
    expect(d).toMatchObject({ values: [5, null, 5], targets: [10, null, 12], mins: [4, 4, 4] });
    expect(d.xs).toEqual([...d.xs].sort((a, b) => a - b));
    expect(d.xs.map((x) => d.days.has(x))).toEqual([true, false, true]);
  });
  it("Testtag ohne Richtwert bleibt leer, ohne jeden Richtwert gibt es keine Linie", () => {
    expect(chartData([p("2026-01-01", 10), p("2026-02-01", null), p("2026-03-01", 10)]).targets).toEqual([10, null, null, null, 10]);
    expect(chartData([p("2026-01-01", null), p("2026-02-01", null)])).toMatchObject({ targets: null, mins: null });
    expect(chartData([{ heldOn: "2026-01-01", value: 1 }]).targets).toBeNull();
  });
  it("zwei Testtage am selben Tag: keine Zwischenstelle auf derselben Stelle", () => {
    expect(chartData([p("2026-01-01", 10), p("2026-01-01", 12)]).xs).toHaveLength(2);
  });
  it("Legende erklärt Linien, Lücken und die Art der Bewertung", () => {
    const html = render("de", <TargetLegend drawn min />);
    for (const text of ["Ziel", "Mindestwert", "nach dem er bewertet wurde", "Wo die Linie fehlt"]) expect(html).toContain(text);
    expect(render("de", <TargetLegend drawn min mode="today" />)).toContain("Heutige Richtwerte");
    expect(render("de", <TargetLegend drawn={false} min />)).not.toContain("Linie");
    expect(render("en", <TargetLegend drawn min={false} />)).not.toContain("Minimum");
  });
});

describe("LoadBasis: Team, Methode und Abdeckung stehen dabei (#319)", () => {
  const settings = { method: "rolling" as const, zones: { low: 0.8, high: 1.304, veryHigh: 1.5 }, minDays: 14 };
  it("nennt Team und Einstellungen ungerundet", () => {
    const html = render("de", <LoadBasis team="U13 A" settings={settings} minimum />);
    expect(html).toContain("nach den Einstellungen von U13 A: Einfacher Durchschnitt, üblicher Bereich 0,8 bis 1,304.");
    expect(html).toContain("ab 14 erfassten der letzten 28 und 4 der letzten 7 Tage");
    expect(render("de", <LoadBasis team="U13 A" settings={settings} />)).not.toContain("erfassten");
  });
  it("ohne Team steht die Voreinstellung da", () => {
    expect(render("de", <LoadBasis team={null} settings={settings} />)).toContain("weil gerade kein Team zugeordnet ist");
    expect(render("en", <LoadBasis team={null} settings={settings} />)).toContain("because no team is assigned");
  });
});
