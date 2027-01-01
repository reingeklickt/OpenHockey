import { describe, expect, it } from "vitest";
import { canReadAnnouncement, canSendToGroup, mayVoteForPlayer, type ActorContext, type AnnouncementTarget } from "./permissions";
import * as f from "./fixtures";

/** M12: Sicht, Senden an Gruppen und Stimmrecht. Die SQL-Seite prüft `apps/api/src/m12.test.ts` gegen dieselben Regeln. */
const team = (teamId: string): AnnouncementTarget => ({ teamId });
const grp = (groupId: string): AnnouncementTarget => ({ groupId });
const club: AnnouncementTarget = { club: true };

describe("canReadAnnouncement", () => {
  const cases: [string, ActorContext, AnnouncementTarget[], boolean][] = [
    ["Admin sieht jede Team-Mitteilung", f.admin, [team(f.U13)], true],
    ["Trainer U11 sieht U11", f.coachU11, [team(f.U11)], true],
    ["Trainer U11 sieht U13 nicht", f.coachU11, [team(f.U13)], false],
    ["Eltern sehen Team des Kindes", f.parentTwoKids, [team(f.U11)], true],
    ["Eltern ohne Zusagerecht sehen die Mitteilung (Plan-Recht reicht)", f.parentRestricted, [team(f.U11)], true],
    ["Eltern sehen fremdes Team nicht", f.parentRestricted, [team(f.U13)], false],
    ["Eltern über Altersgrenze ohne Opt-in sehen nichts", f.parentOfTeen, [team(f.U13)], false],
    ["Eltern mit Opt-in sehen", f.parentOfTeenOptIn, [team(f.U13)], true],
    ["Athleten mit eigenem Konto", f.teenOwnLogin, [team(f.U13)], true],
    ["Gruppenmitglied sieht Gruppe", f.treasurerOnly, [grp("g-vorstand")], true],
    ["Nichtmitglied sieht Gruppe nicht", f.coachU11, [grp("g-vorstand")], false],
    ["Admin sieht fremde Gruppe nicht (nur ihre Mitglieder)", f.admin, [grp("g-vorstand")], false],
    ["Verein: jede Person mit Bezug", f.parentTwoKids, [club], true],
    ["Verein: ohne Bezug nicht", f.nobody, [club], false],
    ["mehrere Ziele: eines reicht", f.coachU11, [team(f.U13), team(f.U11)], true],
  ];
  it.each(cases)("%s", (_n, actor, targets, want) => {
    expect(canReadAnnouncement(actor, targets, "u-jemand", f.NOW)).toBe(want);
  });
  it("Absender sieht seine Mitteilung immer, auch ohne Bezug zum Ziel", () => {
    expect(canReadAnnouncement(f.coachU11, [team(f.U13)], f.coachU11.userId, f.NOW)).toBe(true);
    expect(canReadAnnouncement(f.coachU11, [team(f.U13)], null, f.NOW)).toBe(false);
  });
});

describe("canSendToGroup", () => {
  it("Admin an jede Gruppe, Trainer nur an Gruppen seines Teams, Mitglied nur mit Gruppenrecht", () => {
    expect(canSendToGroup(f.admin, { id: "g-vorstand", teamId: null }, f.NOW)).toBe(true);
    expect(canSendToGroup(f.coachU11, { id: "g-x", teamId: f.U11 }, f.NOW)).toBe(true);
    expect(canSendToGroup(f.coachU11, { id: "g-x", teamId: f.U13 }, f.NOW)).toBe(false);
    expect(canSendToGroup(f.coachU11, { id: "g-vorstand", teamId: null }, f.NOW)).toBe(false);
    expect(canSendToGroup(f.treasurerOnly, { id: "g-vorstand", teamId: null }, f.NOW)).toBe(false);
    const board: ActorContext = { ...f.treasurerOnly, groupGrants: [{ groupId: "g-vorstand", teamId: null, actions: new Set(["announcement:send"]) }] };
    expect(canSendToGroup(board, { id: "g-vorstand", teamId: null }, f.NOW)).toBe(true);
    // Vereinsgruppe mit dem Recht darf an den ganzen Verein und damit an alle Gruppen
    expect(canSendToGroup(board, { id: "g-anders", teamId: null }, f.NOW)).toBe(true);
  });
  it("Betreuer und Kaderverantwortliche senden nicht", () => {
    expect(canSendToGroup(f.squad, { id: "g-x", teamId: f.U11 }, f.NOW)).toBe(false);
  });
});

describe("mayVoteForPlayer", () => {
  it("Eltern mit Zusagerecht für ihr Kind im Ziel-Team, nicht für fremde Kinder oder andere Teams", () => {
    const kid = f.parentTwoKids.children[0]!;
    const teams = kid.memberships.map((m) => m.teamId);
    expect(mayVoteForPlayer(f.parentTwoKids, kid.playerId, teams, teams, f.NOW)).toBe(true);
    expect(mayVoteForPlayer(f.parentTwoKids, "p-fremd", teams, teams, f.NOW)).toBe(false);
    expect(mayVoteForPlayer(f.parentTwoKids, kid.playerId, teams, ["team-andere"], f.NOW)).toBe(false);
  });
  it("Trainer stimmt nicht für Spieler, Spieler selbst schon, Eltern über der Grenze ohne Opt-in nicht", () => {
    expect(mayVoteForPlayer(f.coachU11, "p-anna", [f.U11], [f.U11], f.NOW)).toBe(false);
    const own = f.teenOwnLogin.ownPlayer!;
    expect(mayVoteForPlayer(f.teenOwnLogin, own.playerId, [f.U13], [f.U13], f.NOW)).toBe(true);
    const teen = f.parentOfTeen.children[0]!;
    expect(mayVoteForPlayer(f.parentOfTeen, teen.playerId, [f.U13], [f.U13], f.NOW)).toBe(false);
  });
  it("Eltern ohne Zusagerecht stimmen nicht", () => {
    const c = f.parentRestricted.children.find((x) => !x.canRsvp);
    if (c) expect(mayVoteForPlayer(f.parentRestricted, c.playerId, [f.U11, f.U13], [f.U11, f.U13], f.NOW)).toBe(false);
  });
});
