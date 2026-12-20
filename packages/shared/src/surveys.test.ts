import { describe, expect, it } from "vitest";
import { checkAnswer, openRoundsAt, summarize, surveyCreateSchema, surveyQuestionSchema, type SurveyPlan, type SurveyQuestion } from "./surveys";

const TZ = "Europe/Berlin";
const plan = (p: Partial<SurveyPlan>): SurveyPlan => ({ schedule: "daily", weekdays: [], timeLocal: "08:00", openHours: 12, startsOn: "2026-12-01", endsOn: null, ...p });
const q = (p: Partial<SurveyQuestion>): SurveyQuestion => ({
  id: "q1", type: "scale", label: "Wie geht es dir?", min: 1, max: 5, minLabel: null, maxLabel: null, options: [], required: false, metricId: null, ...p,
});
const base = {
  teamId: "6f0e4b4e-1d1a-4c55-9f7e-0c6a2b1d9e01", title: "Saisonfeedback", anonymous: false, results: "staff" as const, schedule: "once" as const,
  timeLocal: "18:00", openHours: 48, startsOn: "2026-12-21", questions: [{ type: "text" as const, label: "Was war gut?" }],
};

describe("v0.9.0 Teil D: Zeitplan der Durchgänge", () => {
  it("täglich: offen ab 08:00 Ortszeit für 12 Stunden", () => {
    expect(openRoundsAt(plan({}), new Date("2026-12-20T06:59:00Z"), TZ)).toEqual([]);
    const r = openRoundsAt(plan({}), new Date("2026-12-20T07:00:00Z"), TZ);
    expect(r).toEqual([{ opensAt: new Date("2026-12-20T07:00:00Z"), closesAt: new Date("2026-12-20T19:00:00Z") }]);
    expect(openRoundsAt(plan({}), new Date("2026-12-20T19:00:00Z"), TZ)).toEqual([]);
  });

  it("Sommerzeit: 08:00 bleibt 08:00 Ortszeit (UTC verschiebt sich)", () => {
    expect(openRoundsAt(plan({ startsOn: "2026-01-01" }), new Date("2026-07-01T06:30:00Z"), TZ)[0]!.opensAt).toEqual(new Date("2026-07-01T06:00:00Z"));
    // Lücke 29.03.2026 02:00–03:00: 02:30 gibt es nicht, es gilt die nächste gültige Zeit.
    const gap = openRoundsAt(plan({ timeLocal: "02:30", startsOn: "2026-01-01" }), new Date("2026-03-29T05:00:00Z"), TZ);
    expect(gap).toHaveLength(1);
    expect(gap[0]!.opensAt.getTime()).toBeGreaterThanOrEqual(new Date("2026-03-29T01:00:00Z").getTime());
  });

  it("wöchentlich nur an den gewählten Tagen; einmalig nur am Starttag; Ende zählt", () => {
    // 21.12.2026 ist ein Montag.
    const weekly = plan({ schedule: "weekly", weekdays: [1] });
    expect(openRoundsAt(weekly, new Date("2026-12-21T10:00:00Z"), TZ)).toHaveLength(1);
    expect(openRoundsAt(weekly, new Date("2026-12-22T10:00:00Z"), TZ)).toHaveLength(0);
    const once = plan({ schedule: "once", startsOn: "2026-12-21", openHours: 72 });
    expect(openRoundsAt(once, new Date("2026-12-23T10:00:00Z"), TZ)).toHaveLength(1);
    expect(openRoundsAt(once, new Date("2026-12-28T10:00:00Z"), TZ)).toHaveLength(0);
    expect(openRoundsAt(plan({ endsOn: "2026-12-19" }), new Date("2026-12-20T10:00:00Z"), TZ)).toHaveLength(0);
    expect(openRoundsAt(plan({ startsOn: "2026-12-21" }), new Date("2026-12-20T10:00:00Z"), TZ)).toHaveLength(0);
  });

  it("lange offene Durchgänge überlappen: täglich mit 36 Stunden ergibt zwei offene", () => {
    expect(openRoundsAt(plan({ openHours: 36 }), new Date("2026-12-20T10:00:00Z"), TZ)).toHaveLength(2);
  });

  it("nach dem Termin: kein Zeitplan", () => {
    expect(openRoundsAt(plan({ schedule: "after_event", timeLocal: null }), new Date(), TZ)).toEqual([]);
  });
});

describe("v0.9.0 Teil D: Schemas", () => {
  it("Skala braucht Anfang und Ende, höchstens 11 Stufen", () => {
    expect(surveyQuestionSchema.safeParse({ type: "scale", label: "x" }).success).toBe(false);
    expect(surveyQuestionSchema.safeParse({ type: "scale", label: "x", min: 0, max: 10 }).success).toBe(true);
    expect(surveyQuestionSchema.safeParse({ type: "scale", label: "x", min: 0, max: 11 }).success).toBe(false);
    // QA 0.9.0: Ende vor dem Anfang nennt genau das, nicht „2 bis 11 Stufen“.
    const swapped = surveyQuestionSchema.safeParse({ type: "scale", label: "x", min: 5, max: 3 });
    expect(swapped.success ? [] : swapped.error.issues.map((i) => i.message)).toEqual(["Ende muss größer als der Anfang sein"]);
    expect(surveyQuestionSchema.safeParse({ type: "choice", label: "x", options: ["a"] }).success).toBe(false);
    expect(surveyQuestionSchema.safeParse({ type: "text", label: "x", metricId: "6f0e4b4e-1d1a-4c55-9f7e-0c6a2b1d9e01" }).success).toBe(false);
  });

  it("Zeitplan: wöchentlich braucht Tage, nach dem Termin Terminarten, sonst eine Uhrzeit", () => {
    expect(surveyCreateSchema.safeParse(base).success).toBe(true);
    expect(surveyCreateSchema.safeParse({ ...base, schedule: "weekly" }).success).toBe(false);
    expect(surveyCreateSchema.safeParse({ ...base, schedule: "after_event", timeLocal: undefined }).success).toBe(false);
    expect(surveyCreateSchema.safeParse({ ...base, schedule: "after_event", timeLocal: undefined, eventTypes: ["training"] }).success).toBe(true);
    expect(surveyCreateSchema.safeParse({ ...base, timeLocal: undefined }).success).toBe(false);
    expect(surveyCreateSchema.safeParse({ ...base, endsOn: "2026-12-20" }).success).toBe(false);
    expect(surveyCreateSchema.safeParse({ ...base, startsOn: "2026-02-30" }).success).toBe(false);
  });

  it("anonym ohne Messwert", () => {
    const withMetric = { ...base, anonymous: true, questions: [{ type: "scale", label: "x", min: 1, max: 5, metricId: "6f0e4b4e-1d1a-4c55-9f7e-0c6a2b1d9e01" }] };
    const r = surveyCreateSchema.safeParse(withMetric);
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.message)).toContain("Anonyme Fragebögen schreiben keine Messwerte");
  });
});

describe("v0.9.0 Teil D: Antworten prüfen und zusammenfassen", () => {
  it("prüft Typ, Grenzen und Pflicht", () => {
    expect(checkAnswer(q({}), 3)).toEqual({ num: 3 });
    expect(checkAnswer(q({}), 6)).toEqual({ error: "Höchstens 5" });
    expect(checkAnswer(q({}), 2.5)).toEqual({ error: "Ungültiger Wert" });
    expect(checkAnswer(q({}), "3")).toEqual({ error: "Ungültiger Wert" });
    expect(checkAnswer(q({}), null)).toEqual({});
    expect(checkAnswer(q({ required: true }), null)).toEqual({ error: "Pflichtfeld fehlt" });
    expect(checkAnswer(q({ type: "number", min: 0, max: null }), 2.5)).toEqual({ num: 2.5 });
    expect(checkAnswer(q({ type: "yesno" }), false)).toEqual({ num: 0 });
    expect(checkAnswer(q({ type: "choice", options: ["A", "B"] }), "C")).toEqual({ error: "Ungültige Auswahl" });
    expect(checkAnswer(q({ type: "text", required: true }), "   ")).toEqual({ error: "Pflichtfeld fehlt" });
    expect(checkAnswer(q({ type: "text" }), " gut ")).toEqual({ text: "gut" });
  });

  it("Mittel, Verteilung und Freitext", () => {
    const qs = [q({ id: "a" }), q({ id: "b", type: "yesno" }), q({ id: "c", type: "choice", options: ["X", "Y"] }), q({ id: "d", type: "text" })];
    const r = summarize(qs, [
      { questionId: "a", num: 2, text: null }, { questionId: "a", num: 4, text: null },
      { questionId: "b", num: 1, text: null }, { questionId: "b", num: 0, text: null }, { questionId: "b", num: 1, text: null },
      { questionId: "c", num: null, text: "X" }, { questionId: "d", num: null, text: "toll" },
    ]);
    expect(r[0]).toMatchObject({ count: 2, mean: 3, counts: { "2": 1, "4": 1 } });
    expect(r[1]!.mean).toBeCloseTo(2 / 3);
    expect(r[2]).toMatchObject({ count: 1, mean: null, counts: { X: 1 } });
    expect(r[3]).toMatchObject({ texts: ["toll"] });
  });
});
