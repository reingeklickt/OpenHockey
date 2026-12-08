import { describe, expect, it } from "vitest";
import { can, visiblePlayerIds, visibleTeamIds, ageOn, type Action, type Resource } from "./permissions";
import * as f from "./fixtures";

const team = (teamId: string, clubId = f.CLUB): Resource => ({ type: "team", clubId, teamId });
const event = (teamId: string, clubId = f.CLUB): Resource => ({ type: "event", clubId, teamId });
const player = (playerId: string, teamIds: string[], clubId = f.CLUB): Resource => ({
  type: "player",
  clubId,
  playerId,
  teamIds,
});

const START = new Date("2026-12-13T09:00:00Z");
const rsvp = (teamId: string, playerId: string, playerTeams: string[] = [teamId], clubId = f.CLUB): Resource => ({
  type: "rsvp", clubId, teamId, playerId, startsAt: START, playerTeamIdsAtStart: playerTeams,
});

describe("Mandantentrennung", () => {
  it("lehnt jede Ressource eines anderen Vereins ab, auch für Admins", () => {
    for (const action of ["team:view", "event:create", "transfer:decide", "club:settings"] as Action[]) {
      expect(can(f.adminOtherClub, action, team(f.U11), f.NOW)).toBe(false);
      expect(can(f.admin, action, team(f.U11, f.OTHER_CLUB), f.NOW)).toBe(false);
    }
  });
});

describe("Eltern mit zwei Kindern in zwei Teams", () => {
  it("sieht beide Terminpläne", () => {
    expect(can(f.parentTwoKids, "event:view", event(f.U11), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "event:view", event(f.U13), f.NOW)).toBe(true);
  });
  it("sieht kein fremdes Team und kein fremdes Kind", () => {
    expect(can(f.parentTwoKids, "event:view", event("team-other"), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "rsvp:answer", rsvp(f.U11, "p-fremd"), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "player:view", player("p-fremd", [f.U11]), f.NOW)).toBe(false);
  });
  it("darf für beide Kinder zusagen, aber keine Termine anlegen", () => {
    expect(can(f.parentTwoKids, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "rsvp:answer", rsvp(f.U13, "p-ben"), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "event:create", event(f.U11), f.NOW)).toBe(false);
  });
});

describe("Zusagen: Teamzugehörigkeit und Sichtbarkeit", () => {
  it("Eltern können nicht für ein Kind auf Termine eines fremden Teams zusagen", () => {
    // Anna spielt in U11, der Termin gehört zur U13
    expect(can(f.parentTwoKids, "rsvp:answer", rsvp(f.U13, "p-anna", [f.U11]), f.NOW)).toBe(false);
    // auch wenn die Datenbank fälschlich Teamzugehörigkeit meldet: Kontext des Elternteils entscheidet
    expect(can(f.parentTwoKids, "rsvp:answer", rsvp(f.U13, "p-anna", [f.U13]), f.NOW)).toBe(false);
  });
  it("Trainer und Admin dürfen nur für Spieler des eigenen Teams nachtragen", () => {
    expect(can(f.coachU11, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(true);
    expect(can(f.coachU11, "rsvp:answer", rsvp(f.U13, "p-ben"), f.NOW)).toBe(false);
    expect(can(f.coachU11, "rsvp:answer", rsvp(f.U11, "p-ben", [f.U13]), f.NOW)).toBe(false);
    expect(can(f.admin, "rsvp:answer", rsvp(f.U13, "p-ben"), f.NOW)).toBe(true);
    expect(can(f.adminOtherClub, "rsvp:answer", rsvp(f.U13, "p-ben"), f.NOW)).toBe(false);
  });
  it("Namen der Zusagen sehen nur Trainerstab, Kaderverantwortliche und Admins", () => {
    expect(can(f.coachU11, "rsvp:view_names", event(f.U11), f.NOW)).toBe(true);
    expect(can(f.managerU11, "rsvp:view_names", event(f.U11), f.NOW)).toBe(true);
    expect(can(f.coachU11, "rsvp:view_names", event(f.U13), f.NOW)).toBe(false);
    expect(can(f.squad, "rsvp:view_names", event(f.U13), f.NOW)).toBe(true);
    expect(can(f.admin, "rsvp:view_names", event(f.U13), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "rsvp:view_names", event(f.U11), f.NOW)).toBe(false);
    expect(can(f.teenOwnLogin, "rsvp:view_names", event(f.U13), f.NOW)).toBe(false);
  });
  it("Konten anlegen darf nur der Admin des eigenen Vereins", () => {
    const club: Resource = { type: "club", clubId: f.CLUB };
    expect(can(f.admin, "user:invite", club, f.NOW)).toBe(true);
    for (const a of [f.squad, f.coachU11, f.parentTwoKids, f.adminOtherClub]) expect(can(a, "user:invite", club, f.NOW)).toBe(false);
  });
  it("Zusage nach Teamwechsel: Termine nach dem Wechsel gehen nicht mehr fürs alte Team", () => {
    const moved = { ...f.parentTwoKids, children: f.parentTwoKids.children.map((c) => c.playerId === "p-anna"
      ? { ...c, memberships: [{ teamId: f.U11, validFrom: new Date("2026-08-01"), validTo: new Date("2026-12-10") }] } : c) };
    expect(can(moved, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(false); // Termin 13.12. liegt nach validTo (10.12.)
    const early: Resource = { ...(rsvp(f.U11, "p-anna") as Extract<Resource, { type: "rsvp" }>), startsAt: new Date("2026-12-09T09:00:00Z") };
    expect(can(moved, "rsvp:answer", early, f.NOW)).toBe(true);
  });
});

describe("Alter und Stellvertretung", () => {
  it("rechnet das Alter am Stichtag", () => {
    expect(ageOn(new Date("2010-12-08"), new Date("2026-12-08"))).toBe(16);
    expect(ageOn(new Date("2010-12-09"), new Date("2026-12-08"))).toBe(15);
  });
  it("Eltern eines Spielers ab Altersgrenze verlieren Zugriff ohne Opt-in", () => {
    expect(can(f.parentOfTeen, "rsvp:answer", rsvp(f.U13, "p-teen"), f.NOW)).toBe(false);
    expect(can(f.parentOfTeen, "event:view", event(f.U13), f.NOW)).toBe(false);
  });
  it("Spieler mit eigenem Login handelt selbst", () => {
    expect(can(f.teenOwnLogin, "rsvp:answer", rsvp(f.U13, "p-teen"), f.NOW)).toBe(true);
    expect(can(f.teenOwnLogin, "event:view", event(f.U13), f.NOW)).toBe(true);
  });
  it("Altersgrenze ist pro Verein konfigurierbar", () => {
    const strict = { ...f.parentTwoKids, parentProxyAgeLimit: 11 };
    expect(can(strict, "rsvp:answer", rsvp(f.U13, "p-ben"), f.NOW)).toBe(false); // Ben ist 13
    expect(can(strict, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(true); // Anna ist 10
  });
});

describe("Zeiträume", () => {
  it("abgelaufene Elternverknüpfung gilt nicht", () => {
    expect(can(f.parentExpiredLink, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(false);
  });
  it("Verknüpfung gilt vor dem Ablauf", () => {
    const before = new Date("2026-08-15T00:00:00Z");
    expect(can(f.parentExpiredLink, "rsvp:answer", rsvp(f.U11, "p-anna"), before)).toBe(true);
  });
});

describe("Trainerstab und Rollen", () => {
  it("Trainer sieht und plant nur eigene Teams", () => {
    expect(can(f.coachU11, "event:create", event(f.U11), f.NOW)).toBe(true);
    expect(can(f.coachU11, "event:create", event(f.U13), f.NOW)).toBe(false);
    expect(can(f.coachU11, "event:view", event(f.U13), f.NOW)).toBe(false);
  });
  it("Trainer beantragt Wechsel, Kaderverantwortlicher genehmigt", () => {
    const tr: Resource = { type: "transfer", clubId: f.CLUB, teamId: f.U11 };
    expect(can(f.coachU11, "transfer:request", tr, f.NOW)).toBe(true);
    expect(can(f.coachU11, "transfer:decide", tr, f.NOW)).toBe(false);
    expect(can(f.squad, "transfer:decide", tr, f.NOW)).toBe(true);
  });
  it("Team Manager darf nicht beantragen oder genehmigen", () => {
    const tr: Resource = { type: "transfer", clubId: f.CLUB, teamId: f.U11 };
    expect(can(f.managerU11, "transfer:request", tr, f.NOW)).toBe(false);
    expect(can(f.managerU11, "transfer:decide", tr, f.NOW)).toBe(false);
  });
  it("Vereinseinstellungen nur für Admin", () => {
    const c: Resource = { type: "club", clubId: f.CLUB };
    expect(can(f.admin, "club:settings", c, f.NOW)).toBe(true);
    expect(can(f.squad, "club:settings", c, f.NOW)).toBe(false);
    expect(can(f.coachU11, "club:settings", c, f.NOW)).toBe(false);
  });
  it("Ausfallmeldung: Stab des Teams und Eltern des eigenen Kindes, nicht andere Eltern", () => {
    expect(can(f.coachU11, "availability:view", player("p-anna", [f.U11]), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "availability:view", player("p-anna", [f.U11]), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "availability:view", player("p-fremd", [f.U11]), f.NOW)).toBe(false);
    expect(can(f.coachU11, "availability:view", player("p-x", [f.U13]), f.NOW)).toBe(false);
  });
});

describe("can() und visible*() sind konsistent", () => {
  const actors = [f.admin, f.squad, f.coachU11, f.managerU11, f.parentTwoKids, f.parentOfTeen, f.parentExpiredLink, f.teenOwnLogin];
  it.each(actors.map((a) => [a.userId, a] as const))("%s", (_id, a) => {
    const v = visibleTeamIds(a, f.NOW);
    for (const t of [f.U11, f.U13, "team-other"]) {
      const expected = v === "all" || v.has(t);
      expect(can(a, "event:view", event(t), f.NOW)).toBe(expected);
      expect(can(a, "team:view", team(t), f.NOW)).toBe(expected);
    }
    for (const p of visiblePlayerIds(a, f.NOW)) {
      const ms = a.children.find((c) => c.playerId === p)?.memberships ?? a.ownPlayer?.memberships ?? [];
      const team = ms[0]!.teamId;
      expect(can(a, "rsvp:answer", rsvp(team, p, [team]), f.NOW)).toBe(true);
    }
  });
});
