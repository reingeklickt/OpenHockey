import { describe, expect, it } from "vitest";
import { defaultEventsScope, invitedBy } from "./squad";

const T = "team-1", S = "sub-1";
const at = new Date("2027-01-10T17:00:00Z");
const m = (over: Partial<Parameters<typeof invitedBy>[1]["memberships"][number]> = {}) =>
  ({ teamId: T, validFrom: new Date("2026-08-01T00:00:00Z"), validTo: null, eventsScope: "all" as const, ...over });

describe("M14: Regel „eingeladen“ (reine Fassung)", () => {
  it("alle Termine: ohne Teilgruppe eingeladen, mit Teilgruppe nur als Mitglied", () => {
    expect(invitedBy({ teamId: T, subgroupId: null, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: false })).toBe(true);
    expect(invitedBy({ teamId: T, subgroupId: S, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: false })).toBe(false);
    expect(invitedBy({ teamId: T, subgroupId: S, startsAt: at }, { memberships: [m()], subgroupIds: [S], nominated: false })).toBe(true);
  });
  it("nur nominierte: nur mit Nominierung, dann auch außerhalb der Teilgruppe", () => {
    const p = { memberships: [m({ eventsScope: "nominated" })], subgroupIds: [S] };
    expect(invitedBy({ teamId: T, subgroupId: null, startsAt: at }, { ...p, nominated: false })).toBe(false);
    expect(invitedBy({ teamId: T, subgroupId: S, startsAt: at }, { ...p, nominated: false })).toBe(false);
    expect(invitedBy({ teamId: T, subgroupId: S, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: true })).toBe(true);
    // Termin nur für Nominierte: auch das Stammteam braucht eine Nominierung.
    expect(invitedBy({ teamId: T, subgroupId: null, nominatedOnly: true, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: false })).toBe(false);
    expect(invitedBy({ teamId: T, subgroupId: null, nominatedOnly: true, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: true })).toBe(true);
  });
  it("ohne Zugehörigkeit zum Terminbeginn nie, auch nicht nominiert", () => {
    const ended = m({ validTo: new Date("2027-01-01T00:00:00Z") });
    expect(invitedBy({ teamId: T, subgroupId: null, startsAt: at }, { memberships: [ended], subgroupIds: [], nominated: true })).toBe(false);
    expect(invitedBy({ teamId: "team-2", subgroupId: null, startsAt: at }, { memberships: [m()], subgroupIds: [], nominated: true })).toBe(false);
    const later = m({ validFrom: new Date("2027-02-01T00:00:00Z") });
    expect(invitedBy({ teamId: T, subgroupId: null, startsAt: at }, { memberships: [later], subgroupIds: [], nominated: false })).toBe(false);
  });
  it("Gast und Zweitteam starten mit „nur nominierte“, Stammteam mit allen", () => {
    expect(defaultEventsScope("primary")).toBe("all");
    expect(defaultEventsScope("secondary")).toBe("nominated");
    expect(defaultEventsScope("guest")).toBe("nominated");
  });
});
