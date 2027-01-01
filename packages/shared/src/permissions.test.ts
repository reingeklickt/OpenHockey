import { describe, expect, it } from "vitest";
import { can, mayAnswerForPlayer, mayVoteForPlayer, visiblePlayerIds, visibleTeamIds, ageOn, ageLimitDate, type Action, type Resource } from "./permissions";
import * as f from "./fixtures";
import type { ActorContext } from "./permissions";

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

describe("Eltern nach erneuter Einladung", () => {
  const kid = f.parentTwoKids.children[0]!;
  const ended = { ...kid, validTo: new Date("2026-10-01"), canViewSchedule: true };
  const again = { ...f.parentTwoKids, children: [ended, { ...kid, validFrom: new Date("2026-11-01"), validTo: null }] };
  const actions = ["player:view", "availability:view", "availability:create", "profile:self", "privacy:export", "privacy:request", "consent:answer"] as const;
  it("die beendete Verknüpfung verdeckt die laufende nicht, egal in welcher Reihenfolge", () => {
    for (const a of [again, { ...again, children: [...again.children].reverse() }]) {
      for (const action of actions) expect(can(a, action, player("p-anna", [f.U11]), f.NOW), action).toBe(true);
      expect(can(a, "rsvp:answer", rsvp(f.U11, "p-anna"), f.NOW)).toBe(true);
      expect(mayAnswerForPlayer(a, "p-anna", f.NOW)).toBe(true);
      expect(mayVoteForPlayer(a, "p-anna", [f.U11], [f.U11], f.NOW)).toBe(true);
    }
  });
  it("nur beendet: kein Zugriff; Rechte der beendeten gehen nicht auf die laufende über", () => {
    for (const action of actions) expect(can({ ...again, children: [ended] }, action, player("p-anna", [f.U11]), f.NOW), action).toBe(false);
    const narrowed = { ...again, children: [ended, { ...again.children[1]!, canViewSchedule: false }] };
    expect(can(narrowed, "player:view", player("p-anna", [f.U11]), f.NOW)).toBe(false);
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
    // Rollen geben/entziehen und Personen entfernen: nur Admin des eigenen Vereins.
    expect(can(f.admin, "role:manage", club, f.NOW)).toBe(true);
    for (const a of [f.squad, f.coachU11, f.parentTwoKids, f.adminOtherClub]) expect(can(a, "role:manage", club, f.NOW)).toBe(false);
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

describe("Helferdienste und Fahrgemeinschaften (M2)", () => {
  const ev = (teamId: string, clubId = f.CLUB): Resource => ({ type: "event", clubId, teamId, startsAt: START });

  it("Eltern tragen sich nur im Team ihres Kindes ein", () => {
    expect(can(f.parentTwoKids, "helper:signup", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "helper:signup", ev(f.U13), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "helper:signup", ev("team-other"), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "carpool:offer", ev("team-other"), f.NOW)).toBe(false);
  });
  it("ohne Flag can_view_helper_tasks kein Helferdienst, Fahrten gehen weiter", () => {
    const actor = { ...f.parentTwoKids, children: f.parentTwoKids.children.map((c) => ({ ...c, canViewHelperTasks: false })) };
    expect(can(actor, "helper:view", ev(f.U11), f.NOW)).toBe(false);
    expect(can(actor, "carpool:offer", ev(f.U11), f.NOW)).toBe(true);
  });
  it("Zugehörigkeit zählt zum Terminbeginn, nicht heute", () => {
    // Kind wechselt nach dem Termin ins Team: kein Zugang zu diesem Termin
    const later = new Date("2026-12-20T00:00:00Z");
    const actor = { ...f.parentTwoKids, children: [{ ...f.parentTwoKids.children[0]!, memberships: [{ teamId: f.U11, validFrom: later, validTo: null }] }] };
    expect(can(actor, "helper:signup", ev(f.U11), later)).toBe(false);
  });
  it("Eltern eines Teenagers ohne Opt-in und abgelaufene Verknüpfung haben keinen Zugriff", () => {
    expect(can(f.parentOfTeen, "helper:signup", ev(f.U13), f.NOW)).toBe(false);
    expect(can(f.parentExpiredLink, "carpool:offer", ev(f.U11), f.NOW)).toBe(false);
  });
  it("Trainerstab verwaltet Dienste im eigenen Team, Kader sieht nur", () => {
    expect(can(f.coachU11, "helper:manage", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.coachU11, "helper:manage", ev(f.U13), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "helper:manage", ev(f.U11), f.NOW)).toBe(false);
    expect(can(f.squad, "helper:view", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.squad, "helper:signup", ev(f.U11), f.NOW)).toBe(false);
    // Als Elternteil trägt sich eine Kaderverantwortliche für Dienste im Team ihres Kindes ein (wie bei Fahrten).
    expect(can(f.squadParentU11, "helper:signup", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.squadParentU11, "helper:signup", ev(f.U13), f.NOW)).toBe(false);
  });
  it("fremder Verein: alles verboten", () => {
    for (const a of ["helper:view", "helper:signup", "helper:manage", "carpool:offer", "carpool:view_riders"] as Action[]) {
      expect(can(f.adminOtherClub, a, ev(f.U11), f.NOW)).toBe(false);
    }
  });
  it("Mitfahrt buchen wie Zusagen: nur für das eigene Kind im richtigen Team", () => {
    expect(can(f.parentTwoKids, "carpool:join", rsvp(f.U11, "p-anna"), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "carpool:join", rsvp(f.U11, "p-ben"), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "carpool:join", rsvp(f.U11, "p-fremd"), f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "carpool:join", rsvp(f.U11, "p-anna", [f.U13]), f.NOW)).toBe(false);
  });
  it("Mitfahrernamen nur für Stab, Admin und Kader", () => {
    expect(can(f.coachU11, "carpool:view_riders", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.squad, "carpool:view_riders", ev(f.U11), f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "carpool:view_riders", ev(f.U11), f.NOW)).toBe(false);
  });
});

describe("M4 Stammdaten und Datenschutz", () => {
  const club = { type: "club" as const, clubId: f.CLUB };
  const anna = { type: "player" as const, clubId: f.CLUB, playerId: "p-anna", teamIds: [f.U11] };
  const teen = { type: "player" as const, clubId: f.CLUB, playerId: "p-teen", teamIds: [f.U13] };
  const table: [string, ActorContext, Action, boolean][] = [
    ["Admin legt Saisons an", f.admin, "season:manage", true],
    ["Kaderverantwortliche legen keine Saisons an", f.squad, "season:manage", false],
    ["Trainer legen keine Teams an", f.coachU11, "team:manage", false],
    ["Admin verwaltet Teams", f.admin, "team:manage", true],
    ["Kaderverantwortliche pflegen Athleten", f.squad, "player:manage", true],
    ["Kaderverantwortliche nehmen auf und machen den Saisonwechsel", f.squad, "squad:manage", true],
    ["Trainer pflegen keine Athleten", f.coachU11, "player:manage", false],
    ["Trainer nehmen nicht auf", f.coachU11, "squad:manage", false],
    ["Team-Manager nehmen nicht auf", f.managerU11, "squad:manage", false],
    ["Eltern pflegen keine Athleten", f.parentTwoKids, "player:manage", false],
    ["nur der Admin anonymisiert", f.admin, "privacy:erase", true],
    ["Kaderverantwortliche anonymisieren nicht", f.squad, "privacy:erase", false],
  ];
  for (const [name, actor, action, ok] of table) {
    it(name, () => expect(can(actor, action, action.startsWith("privacy") ? anna : club, f.NOW)).toBe(ok));
  }

  it("Auskunft: Admin, Eltern des Kindes und der Spieler selbst; Trainer und Kader nicht", () => {
    expect(can(f.admin, "privacy:export", anna, f.NOW)).toBe(true);
    expect(can(f.parentTwoKids, "privacy:export", anna, f.NOW)).toBe(true);
    expect(can(f.teenOwnLogin, "privacy:export", teen, f.NOW)).toBe(true);
    expect(can(f.coachU11, "privacy:export", anna, f.NOW)).toBe(false);
    expect(can(f.squad, "privacy:export", anna, f.NOW)).toBe(false);
    expect(can(f.parentTwoKids, "privacy:export", teen, f.NOW)).toBe(false);
  });

  it("Eltern ab der Altersgrenze ohne Opt-in und mit abgelaufener Verknüpfung bekommen keine Auskunft", () => {
    expect(can(f.parentOfTeen, "privacy:export", teen, f.NOW)).toBe(false);
    expect(can(f.parentExpiredLink, "privacy:export", anna, f.NOW)).toBe(false);
  });

  it("Löschantrag stellen Eltern und Spieler, nicht der Admin (der löscht selbst)", () => {
    expect(can(f.parentTwoKids, "privacy:request", anna, f.NOW)).toBe(true);
    expect(can(f.teenOwnLogin, "privacy:request", teen, f.NOW)).toBe(true);
    expect(can(f.admin, "privacy:request", anna, f.NOW)).toBe(false);
  });

  it("fremder Verein bekommt nichts", () => {
    expect(can(f.adminOtherClub, "player:manage", club, f.NOW)).toBe(false);
    expect(can(f.adminOtherClub, "privacy:export", anna, f.NOW)).toBe(false);
  });
});

describe("M7: Eltern-Zugriff ab der Altersgrenze", () => {
  it("nur der Spieler selbst entscheidet, für seinen eigenen Spieler", () => {
    expect(can(f.teenOwnLogin, "parent_access:decide", player("p-teen", [f.U13]), f.NOW)).toBe(true);
    expect(can(f.teenOwnLogin, "parent_access:decide", player("p-anna", [f.U11]), f.NOW)).toBe(false);
    expect(can(f.teenOwnLogin, "parent_access:decide", player("p-teen", [f.U13], f.OTHER_CLUB), f.NOW)).toBe(false);
    for (const a of [f.admin, f.squad, f.coachU11, f.parentOfTeen, f.parentTwoKids]) {
      expect(can(a, "parent_access:decide", player("p-teen", [f.U13]), f.NOW)).toBe(false);
    }
  });
});

describe("M7: Stichtag der Altersgrenze", () => {
  it("gleiche Regel wie ageOn, auch am 29. Februar", () => {
    expect(ageLimitDate(new Date("2010-05-20"), 16)).toBe("2026-05-20");
    expect(ageLimitDate(new Date("2008-02-29"), 16)).toBe("2024-02-29"); // Schaltjahr
    expect(ageLimitDate(new Date("2008-02-29"), 17)).toBe("2025-03-01");
    for (const [b, l] of [["2008-02-29", 17], ["2010-05-20", 16], ["2011-12-31", 14]] as const) {
      const day = new Date(ageLimitDate(new Date(b), l));
      expect(ageOn(new Date(b), day)).toBe(l);
      expect(ageOn(new Date(b), new Date(day.getTime() - 86400_000))).toBe(l - 1);
    }
  });
});
