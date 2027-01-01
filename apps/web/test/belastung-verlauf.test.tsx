import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { playerLoad } from "@openhockey/shared";
import de from "@openhockey/shared/messages/de.json";
import en from "@openhockey/shared/messages/en.json";
import { DayTable } from "../lib/DayTable";
import { LoadTable } from "../lib/LoadTable";

const render = (locale: "de" | "en", node: ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === "de" ? de : en} timeZone="Europe/Berlin">{node}</NextIntlClientProvider>);
const day = (i: number) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
const points = (n: number) => Array.from({ length: n }, (_, i) => ({ day: day(i), value: i }));

describe("DayTable: alle Tageswerte ohne Diagramm lesbar (#351, #352)", () => {
  it("14 Tage ohne, 15 mit Umfang und „Mehr anzeigen“, neueste zuerst", () => {
    expect(render("de", <DayTable points={points(14)} column="Schlaf (h)" decimals={1} />)).not.toContain("Mehr anzeigen");
    const html = render("de", <DayTable points={points(15)} column="Schlaf (h)" decimals={1} />);
    expect(html).toContain("14 von 15 Tagen angezeigt.");
    expect(html.match(/<th scope="row"/g)).toHaveLength(14);
    expect(html.indexOf("15.11.2026")).toBeLessThan(html.indexOf("14.11.2026"));
    expect(render("en", <DayTable points={points(15)} column="Sleep (h)" decimals={1} />)).toContain("Showing 14 of 15 days.");
  });
  it("ein einzelner Tag steht mit Datum und Einheit da, 0 ist nicht dasselbe wie keine Angabe", () => {
    const html = render("de", <DayTable points={[{ day: "2026-11-03", value: 120 }, { day: "2026-11-05", value: 0 }]} column="Belastung (AU)" decimals={0} hint="Tage ohne Angabe" />);
    expect(html).toContain("Belastung (AU)");
    expect(html).toMatch(/3\.11\.2026<\/th><td>120</);
    expect(html).toMatch(/5\.11\.2026<\/th><td>0</);
    expect(html).not.toContain("4.11.2026");
    expect(render("de", <DayTable points={[]} column="x" decimals={0} />)).toBe("");
  });
});

describe("LoadTable: Voraussetzungen und Tage mit Belastung 0 (#349, #394)", () => {
  /** `known`: Alter in Tagen (0 = heute) und Wert. */
  const row = (days: [number, number][], minDays: number) => {
    const to = "2026-11-28";
    return { playerId: "1", name: "Ada A", ...playerLoad(days.map(([age, value]) => ({ day: new Date(Date.parse(`${to}T12:00:00Z`) - age * 86_400_000).toISOString().slice(0, 10), value })), to, "rolling", undefined, minDays) };
  };
  const range = (from: number, n: number, value = 100) => Array.from({ length: n }, (_, i) => [from + i, value] as [number, number]);
  const table = (locale: "de" | "en", days: [number, number][], minDays: number) => render(locale, <LoadTable players={[row(days, minDays)]} minDays={minDays} />);

  it("nennt beide Mindestzahlen aus derselben Regel wie die Rechnung", () => {
    expect(table("de", [], 21)).toContain("Mindestens 21 der letzten 28 und 5 der letzten 7 Tage");
    expect(table("de", [], 14)).toContain("Mindestens 14 der letzten 28 und 4 der letzten 7 Tage");
    expect(table("en", [], 21)).toContain("at least 21 of the last 28 and 5 of the last 7 days");
    expect(table("en", [], 14)).toContain("at least 14 of the last 28 and 4 of the last 7 days");
  });
  it("sagt, was für ein Verhältnis fehlt", () => {
    expect(table("de", range(0, 4), 21)).toContain("noch keine 21 der letzten 28 Tage erfasst");
    expect(table("de", [...range(0, 4), ...range(7, 17)], 21)).toContain("noch keine 5 der letzten 7 Tage erfasst");
    expect(table("de", [...range(0, 5), ...range(7, 17)], 21)).toMatch(/<td[^>]*>1(,00)?<span/);
    expect(table("en", [...range(0, 3), ...range(7, 11)], 14)).toContain("fewer than 4 of the last 7 days recorded");
    expect(table("de", range(0, 28, 0), 21)).toContain("nur Tage mit Belastung 0");
  });
  it("Ruhetag und Einheit mit Belastung 0 zählen zusammen, eine weitere Einheit nimmt den Tag heraus", () => {
    expect(table("de", [[3, 0], [2, 0]], 21)).toContain("2 Tage mit Belastung 0");
    const html = table("de", [[3, 0], [2, 0], [2, 60]], 21);
    expect(html).toContain("1 Tag mit Belastung 0");
    expect(html).toContain("<td>60<span");
    expect(table("en", [[3, 0], [2, 0]], 21)).toContain("2 days with load 0");
    expect(html).toContain("bestätigte Ruhetage und Tage, deren Einheiten zusammen 0 ergeben");
  });
});
