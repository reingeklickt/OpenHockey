import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import de from "@openhockey/shared/messages/de.json";
import { hasTargets, isUnknown, judgementOf, RatingMark, useBasisText, useRatingNote, type Rated, type RatingMode } from "../lib/tests/rating";

const basis = { age: 12, ageBasis: "class" as const, position: "skater" as const, areaName: null };
const goal = (value: number) => ({ value, minValue: null, label: null });
const today = { target: goal(12), verdict: "missed" as const, gapPct: -8.3, basis: { ...basis, areaName: "Nachwuchs" } };
const recorded: Rated = { target: goal(10), verdict: "reached", gapPct: 10, rating: { state: "recorded", recordedAt: "2026-11-20T12:00:00Z", basis, corrected: null }, today };
const unknown: Rated = { target: null, verdict: null, gapPct: null, rating: { state: "unknown", recordedAt: null, basis: null, corrected: null }, today };

/** #321: Alle Ansichten lesen die Bewertung über `judgementOf`; Herkunft und Stand stehen in Worten dabei. */
describe("Bewertung am Testtag und mit heutigem Maßstab", () => {
  const note = (r: Rated, mode: RatingMode) => {
    const Note = () => <>{useRatingNote()(r, mode) ?? "–"}</>;
    return renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="Europe/Berlin"><Note /></NextIntlClientProvider>);
  };
  it("trennt beide Arten samt Abstand und Angaben", () => {
    expect(judgementOf(recorded, "then")).toMatchObject({ target: { value: 10 }, verdict: "reached", gapPct: 10, basis: { areaName: null } });
    expect(judgementOf(recorded, "today")).toMatchObject({ target: { value: 12 }, verdict: "missed", gapPct: -8.3, basis: { areaName: "Nachwuchs" } });
  });
  it("unbekannt bekommt nie das heutige Urteil untergeschoben", () => {
    expect(judgementOf(unknown, "then")).toEqual({ target: null, verdict: null, gapPct: null, basis: null });
    expect([isUnknown(unknown, "then"), isUnknown(unknown, "today"), isUnknown(recorded, "then")]).toEqual([true, false, false]);
    expect(note(unknown, "then")).toBe("Ursprüngliche Bewertung unbekannt");
    expect(note(unknown, "today")).toBe("–");
  });
  it("nennt „damals kein Richtwert“, vorläufig und berichtigt", () => {
    expect(note({ ...recorded, target: null, verdict: null }, "then")).toBe("Damals kein Richtwert");
    expect(note({ ...recorded, rating: { ...recorded.rating!, state: "provisional" } }, "then")).toContain("Vorläufig");
    expect(note({ ...recorded, rating: { ...recorded.rating!, corrected: { at: "2026-12-01T12:00:00Z", parts: ["position"], first: { target: null, verdict: null } } } }, "then")).toContain("Berichtigt am");
    expect(note(recorded, "then")).toBe("–");
  });
  it("Werte anderer ohne Freigabe der Bewertung lösen keinen Umschalter aus", () => {
    const other: Rated = { target: null, verdict: null, gapPct: null, rating: null, today: null };
    expect([hasTargets([other]), hasTargets([other, unknown]), hasTargets([{ ...recorded, today: null }])]).toEqual([false, true, true]);
    expect(note(other, "then")).toBe("–");
  });
  it("kurzer Hinweis in Tabellen: unbekannt, vorläufig und berichtigt, sonst nichts", () => {
    const mark = (r: Rated, mode: RatingMode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="Europe/Berlin"><RatingMark r={r} mode={mode} /></NextIntlClientProvider>).match(/>([^<]+)<\/abbr>$/)?.[1] ?? null;
    const corrected = { at: "2026-12-01T12:00:00Z", parts: ["position" as const], first: { target: null, verdict: null } };
    expect([mark(unknown, "then"), mark(unknown, "today"), mark(recorded, "then"), mark({ ...recorded, target: null, verdict: null }, "then")]).toEqual(["unbekannt", null, null, null]);
    expect([mark({ ...recorded, rating: { ...recorded.rating!, state: "provisional" } }, "then"), mark({ ...recorded, rating: { ...recorded.rating!, corrected } }, "then")]).toEqual(["vorläufig", "berichtigt"]);
  });
  it("schreibt die Angaben aus", () => {
    const Basis = () => <>{useBasisText()(today.basis)}</>;
    expect(renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="Europe/Berlin"><Basis /></NextIntlClientProvider>)).toBe("Alter 12 nach Jahrgang, Feldspieler, Bereich Nachwuchs");
  });
});
