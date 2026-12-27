import { afterEach, describe, expect, it, vi } from "vitest";
import { audienceSuffix, gameToRecord, mondayOf, nextSlotDay, nextWeekday, nobodyNominated, numericDay, plusMinutes, shortDay, spanOf, weekOffset, withEnd, withStart } from "../lib/views";

describe("Wochen der Terminliste (Vereinfachung Teil B)", () => {
  it("zählt Kalenderwochen von Montag bis Sonntag", () => {
    // 21.12.2026 ist ein Montag
    expect(weekOffset("2026-12-21", "2026-12-21")).toBe(0);
    expect(weekOffset("2026-12-27", "2026-12-21")).toBe(0); // Sonntag derselben Woche
    expect(weekOffset("2026-12-28", "2026-12-27")).toBe(1); // Sonntag → nächster Montag
    expect(weekOffset("2027-01-04", "2026-12-23")).toBe(2); // über den Jahreswechsel
  });
  it("findet den Montag der Woche", () => {
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(mondayOf("2026-03-29")).toBe("2026-03-23"); // Zeitumstellung spielt keine Rolle (UTC-Tage)
  });
});

describe("Termin nur für Nominierte (QA 27.12., ISSUE-001)", () => {
  const counts = (yes: number, open: number) => ({ yes, maybe: 0, no: 0, open });
  it("fällt auf, solange niemand ausgewählt ist, und nur dann", () => {
    expect(nobodyNominated({ nominatedOnly: true, counts: counts(0, 0) })).toBe(true);
    expect(nobodyNominated({ nominatedOnly: true, counts: counts(0, 1) })).toBe(false);
    expect(nobodyNominated({ nominatedOnly: false, counts: counts(0, 0) })).toBe(false);
  });
  it("Zusatz im Titel: Teilgruppe, nur Nominierte oder nichts", () => {
    expect(audienceSuffix({ subgroupName: "Torhüter", nominatedOnly: false })).toBe(", Torhüter");
    expect(audienceSuffix({ subgroupName: null, nominatedOnly: true })).toBe(", nur Nominierte");
    expect(audienceSuffix({})).toBe("");
  });
});

describe("Terminformular: Eiszeit als Vorschlag (Vereinfachung Teil E)", () => {
  it("nextWeekday: nächster passender Tag, heute nur vor Beginn", () => {
    // 2026-12-21 ist ein Montag
    expect(nextWeekday("2026-12-21", "10:00", 3, "17:00")).toBe("2026-12-23");
    expect(nextWeekday("2026-12-21", "10:00", 1, "17:00")).toBe("2026-12-21");
    expect(nextWeekday("2026-12-21", "18:00", 1, "17:00")).toBe("2026-12-28");
    expect(nextWeekday("2026-12-27", "08:00", 1, "17:00")).toBe("2026-12-28");
  });
  it("nextSlotDay: nur Tage, an denen der Block gilt (/review 22.12.)", () => {
    const wed = { weekday: 3, startsAt: "17:00", validFrom: "2026-09-01", validTo: null };
    expect(nextSlotDay(wed, "2026-12-21", "10:00")).toBe("2026-12-23");
    // Eiszeit der nächsten Saison: erster gültiger Mittwoch statt übermorgen (2027-09-01 ist ein Mittwoch)
    expect(nextSlotDay({ ...wed, validFrom: "2027-09-01" }, "2026-12-21", "18:00")).toBe("2027-09-01");
    // Endet am Dienstag davor: kein Vorschlag mehr; am letzten Tag selbst schon
    expect(nextSlotDay({ ...wed, validTo: "2026-12-22" }, "2026-12-21", "10:00")).toBeNull();
    expect(nextSlotDay({ ...wed, validTo: "2026-12-23" }, "2026-12-21", "10:00")).toBe("2026-12-23");
  });
  it("plusMinutes: über Mitternacht und Monatsende, leer bei ungültiger Eingabe", () => {
    expect(plusMinutes("2026-12-21T17:00", 75)).toBe("2026-12-21T18:15");
    expect(plusMinutes("2026-12-31T23:30", 75)).toBe("2027-01-01T00:45");
    expect(plusMinutes("", 75)).toBe("");
  });
});

// Regression: ISSUE-001, das Ende blieb nach „Eiszeit übernehmen“ und beim Verschieben auf dem alten Tag. Gefunden mit /qa am 22.12.2026.
describe("Beginn und Ende im Terminformular", () => {
  it("das Ende wandert mit dem Beginn mit, die Dauer bleibt", () => {
    expect(withStart(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "2027-01-11T17:00").end).toBe("2027-01-11T18:15");
    // Eigene Dauer nach dem Ändern des Endes
    const own = withEnd(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "2026-12-28T19:00");
    expect(withStart(own, "2026-12-31T23:00").end).toBe("2027-01-01T01:00");
  });
  it("Vorgabe ohne Ende, halb getipptes Datum, Ende zuerst eingetragen", () => {
    const fresh = { start: "", end: "", minutes: 75 };
    expect(withStart(fresh, "2026-12-28T17:00").end).toBe("2026-12-28T18:15");
    const gone = withStart(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "");
    expect(gone).toMatchObject({ start: "", end: "2026-12-28T18:15" });
    expect(withStart(gone, "2026-12-29T17:00").end).toBe("2026-12-29T18:15");
    const endFirst = withEnd(fresh, "2026-12-28T19:30");
    expect(withStart(endFirst, "2026-12-28T18:00")).toMatchObject({ start: "2026-12-28T18:00", end: "2026-12-28T19:30", minutes: 90 });
  });
  // Regression: /review zu PR #201, beim Verschieben mit dem Ende zuerst entstand ein acht Tage langer Termin.
  it("Verschieben mit dem Ende zuerst: das eingetragene Ende gilt, auch über Zwischenstände beim Tippen", () => {
    const saved = spanOf("2027-03-05T17:00", "2027-03-05T18:15");
    const later = withEnd(saved, "2027-03-12T18:15");
    expect(withStart(later, "2027-03-12T17:00")).toMatchObject({ end: "2027-03-12T18:15", minutes: 75 });
    // „12“ getippt: erst der 1., dann der 12.
    expect(withStart(withStart(later, "2027-03-01T17:00"), "2027-03-12T17:00").end).toBe("2027-03-12T18:15");
    const earlier = withEnd(saved, "2027-02-12T18:15");
    expect(withStart(withStart(earlier, "2027-02-01T17:00"), "2027-02-12T17:00")).toMatchObject({ end: "2027-02-12T18:15", minutes: 75 });
    // Neuer Termin, Ende zuerst, Minuten „15“ getippt: erst 18:01, dann 18:15
    const fresh = withEnd({ start: "", end: "", minutes: 75 }, "2027-03-12T19:30");
    expect(withStart(withStart(fresh, "2027-03-12T18:01"), "2027-03-12T18:15").end).toBe("2027-03-12T19:30");
  });
  it("mehrtägiges Turnier behält beim Verschieben seine Dauer", () => {
    const cup = withEnd(spanOf("2027-03-05T17:00", "2027-03-05T18:15"), "2027-03-07T16:00");
    expect(withStart(cup, "2027-03-19T17:00").end).toBe("2027-03-21T16:00");
  });
});

describe("„Live erfassen“ auf „Heute“ (/review 23.12.)", () => {
  it("nimmt beim Turnier das laufende Spiel, nicht das erste offene ohne Anwurfzeit", () => {
    const g = (id: string, status: string) => ({ id, status });
    expect(gameToRecord([g("a", "scheduled"), g("b", "final"), g("c", "live")])?.id).toBe("c");
    expect(gameToRecord([g("a", "final"), g("b", "cancelled"), g("c", "scheduled")])?.id).toBe("c");
    expect(gameToRecord([g("a", "final"), g("b", "cancelled")])).toBeUndefined();
  });
});

describe("Datum ohne Uhrzeit in der Sprache der Seite (QA 24.12.)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("leeres Datumsfeld bleibt leer (Trainerstab ohne Beginn)", () => { expect(numericDay("")).toBe(""); });
  it("vertipptes Jahr mit fünf Stellen stürzt nicht ab (/review PR #221)", () => { expect(numericDay("20261-01-01")).toBe("20261-01-01"); });
  it("Deutsch mit Punkten, Englisch mit Schrägstrichen, Jahr nur außerhalb des laufenden", () => {
    expect([numericDay("2027-01-06"), shortDay("2026-12-24", "2026-12-01"), shortDay("2027-01-06", "2026-12-01")]).toEqual(["06.01.2027", "24.12.", "06.01.2027"]);
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    expect([numericDay("2027-01-06"), shortDay("2026-12-24", "2026-12-01"), shortDay("2027-01-06", "2026-12-01")]).toEqual(["06/01/2027", "24/12", "06/01/2027"]);
  });
});
