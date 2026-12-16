import { describe, expect, it } from "vitest";
import { can, type ActorContext } from "./permissions";
import { attendanceSchema, exerciseSchema, normalizeTags, planSchema, prefillAttendance, reportQuerySchema } from "./training";
import * as f from "./fixtures";

const team = (teamId: string) => ({ type: "team" as const, clubId: f.CLUB, teamId });
const may = (a: ActorContext, action: "training:plan" | "attendance:record", teamId = f.U11) => can(a, action, team(teamId), f.NOW);

describe("M13 Rechte", () => {
  it("Trainingspläne: Trainer, Co-Trainer, Teammanager und Admin im eigenen Team; nicht Betreuer, Kader, Eltern", () => {
    expect([f.coachU11, f.assistantU11, f.managerU11, f.admin].map((a) => may(a, "training:plan"))).toEqual([true, true, true, true]);
    expect(may(f.coachU11, "training:plan", f.U13)).toBe(false);
    expect(may(f.caretakerU13ManagerU11, "training:plan", f.U13)).toBe(false);
    expect([f.squad, f.parentTwoKids, f.teenOwnLogin, f.adminOtherClub].map((a) => may(a, "training:plan"))).toEqual([false, false, false, false]);
  });
  it("Anwesenheit: Trainerstab inkl. Betreuer und Admin; Kaderverantwortliche und Eltern nicht", () => {
    expect(may(f.caretakerU13ManagerU11, "attendance:record", f.U13)).toBe(true);
    expect([f.coachU11, f.admin].map((a) => may(a, "attendance:record"))).toEqual([true, true]);
    expect([f.squad, f.parentTwoKids, f.nobody].map((a) => may(a, "attendance:record"))).toEqual([false, false, false]);
  });
  it("Rechte gelten nur mit Team", () => {
    expect(can(f.admin, "training:plan", { type: "club", clubId: f.CLUB }, f.NOW)).toBe(false);
  });
});

describe("M13 Vorbelegung der Anwesenheit", () => {
  it("ja → anwesend, nein → entschuldigt, sonst offen", () => {
    expect(prefillAttendance("yes", null, "2026-12-08")).toBe("present");
    expect(prefillAttendance("no", null, "2026-12-08")).toBe("excused");
    expect(prefillAttendance("maybe", null, "2026-12-08")).toBeNull();
    expect(prefillAttendance(undefined, null, "2026-12-08")).toBeNull();
  });
  it("Ausfallmeldung entschuldigt bis einschließlich ihres Datums, schlägt aber kein Ja", () => {
    expect(prefillAttendance(null, "2026-12-08", "2026-12-08")).toBe("excused");
    expect(prefillAttendance(null, "2026-12-07", "2026-12-08")).toBeNull();
    expect(prefillAttendance("yes", "2026-12-20", "2026-12-08")).toBe("present");
  });
});

describe("M13 Eingaben", () => {
  it("Schlagworte getrimmt, klein, ohne Dubletten, höchstens 10", () => {
    expect(normalizeTags([" Pass ", "pass", "", "Zwei  Gegen eins"])).toEqual(["pass", "zwei gegen eins"]);
    expect(exerciseSchema.safeParse({ title: "x", tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success).toBe(false);
    expect(exerciseSchema.parse({ title: "x", tags: ["A", "a"] }).tags).toEqual(["a"]);
  });
  it("Plan: Vorlage ohne Termin, Punkt braucht Titel oder Übung", () => {
    const teamId = "00000000-0000-4000-8000-000000000001";
    expect(planSchema.safeParse({ teamId, title: "x", isTemplate: true, eventId: teamId }).success).toBe(false);
    expect(planSchema.safeParse({ teamId, title: "x", items: [{ durationMin: 5 }] }).success).toBe(false);
    expect(planSchema.safeParse({ teamId, title: "x", items: [{ title: "Aufwärmen" }] }).success).toBe(true);
  });
  it("Anwesenheit: jeder Spieler nur einmal; Bericht höchstens 366 Tage", () => {
    const p = "00000000-0000-4000-8000-000000000002";
    expect(attendanceSchema.safeParse({ entries: [{ playerId: p, status: "present" }, { playerId: p, status: "excused" }] }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2026-08-01", to: "2027-07-31" }).success).toBe(true);
    expect(reportQuerySchema.safeParse({ from: "2026-01-01", to: "2027-12-31" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(false);
  });

  it("/qa M13: Bericht lehnt Tage ab, die es nicht gibt (sonst 500 aus Postgres); Planpunkt-ID nur einmal", () => {
    expect(reportQuerySchema.safeParse({ from: "2026-02-30", to: "2026-03-01" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2026-02-01", to: "2026-13-01" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2028-02-29", to: "2028-03-01" }).success).toBe(true);
    const id = "00000000-0000-4000-8000-000000000003";
    const team = "00000000-0000-4000-8000-000000000004";
    expect(planSchema.safeParse({ teamId: team, title: "P", items: [{ id, title: "A" }, { id, title: "B" }] }).success).toBe(false);
    expect(planSchema.safeParse({ teamId: team, title: "P", items: [{ id, title: "A" }, { title: "B" }, { title: "C" }] }).success).toBe(true);
  });
});
