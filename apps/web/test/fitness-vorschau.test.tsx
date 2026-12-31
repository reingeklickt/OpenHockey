import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import de from "@openhockey/shared/messages/de.json";
import en from "@openhockey/shared/messages/en.json";
import { FitnessPreview } from "../lib/FitnessImport";

/** Vorschau des Fitnessimports: Zeilen statt Tage (#237) und sichtbarer Ausschnitt langer Listen (#235). */
const row = (line: number, day = "2026-12-01", duplicate = false) => ({ line, day, values: { load_minutes: 60 }, duplicate });
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i + 2));
const errors = (n: number) => Array.from({ length: n }, (_, i) => ({ line: i + 2, message: "Zeile ohne Werte" }));
const render = (locale: "de" | "en", over: Partial<Parameters<typeof FitnessPreview>[0]["preview"]>) => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === "de" ? de : en} timeZone="Europe/Berlin">
    <FitnessPreview preview={{ columns: [{ key: "load_minutes", name: "Minuten" }], hidden: [], errors: [], rows: [], ...over }} />
  </NextIntlClientProvider>);

describe("FitnessPreview", () => {
  it("zählt Zeilen, mit Einzahl und Mehrzahl in beiden Sprachen", () => {
    const cases: [ReturnType<typeof row>[], string, string][] = [
      [[row(2, "2026-12-01", true)], "0 neue Zeilen, 1 schon da", "0 new rows, 1 already there"],
      [[row(2)], "1 neue Zeile, 0 schon da", "1 new row, 0 already there"],
      [[row(2), row(3)], "2 neue Zeilen, 0 schon da", "2 new rows, 0 already there"], // zwei Zeilen am selben Tag
    ];
    for (const [r, german, english] of cases) {
      expect(render("de", { rows: r })).toContain(`>${german}</caption>`);
      expect(render("en", { rows: r })).toContain(`>${english}</caption>`);
    }
  });

  it("zeigt Werte so genau, wie sie übernommen werden (#357)", () => {
    const values = [12.31, 12.34, 60, 0, 8.5];
    const over = { rows: [...values.map((v, i) => ({ ...row(i + 2), values: { load_minutes: v } })), { ...row(9), values: {} as { load_minutes: number } }] };
    const cells = (html: string) => [...html.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(cells(render("de", over))).toEqual(["12,31", "12,34", "60", "0", "8,5", "–"]);
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    try { expect(cells(render("en", over))).toEqual(["12.31", "12.34", "60", "0", "8.5", "–"]); } finally { vi.unstubAllGlobals(); }
  });

  it("50 Zeilen ohne, 51 mit Hinweis und „Mehr anzeigen“", () => {
    expect(render("de", { rows: rows(50) })).not.toContain("Mehr anzeigen");
    const html = render("de", { rows: rows(51) });
    expect(html).toContain("50 von 51 Zeilen angezeigt.");
    expect(html).toContain("Mehr anzeigen");
    expect(html.match(/<th scope="row"/g)).toHaveLength(50);
    expect(render("en", { rows: rows(51) })).toContain("Showing 50 of 51 rows.");
  });

  it("20 Fehler ohne, 21 mit Hinweis und „Mehr anzeigen“", () => {
    expect(render("de", { errors: errors(20) })).not.toContain("Mehr anzeigen");
    const html = render("de", { errors: errors(21) });
    expect(html).toContain("20 von 21 Fehlern angezeigt.");
    expect(html.match(/<li[ >]/g)).toHaveLength(20);
    expect(render("en", { errors: errors(21) })).toContain("Showing 20 of 21 errors.");
  });
});
