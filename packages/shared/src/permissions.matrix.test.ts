/**
 * Rechte-Matrix: alle Beispiel-Personen × alle Aktionen × typische Ressourcen.
 * Die Datei __snapshots__/rechte-matrix.txt ist der festgeschriebene Stand der Rechte.
 * Ändert sich ein Recht (gewollt oder nicht), schlägt dieser Test fehl. Gewollte Änderungen
 * mit `vitest -u` übernehmen und im PR begründen.
 */
import { describe, expect, it } from "vitest";
import { can, GRANTABLE_ACTIONS, hasClubRelation, isGrantable, ROLE_PERMISSIONS, visibleTeamIds, WRITE_ACTIONS, type Action, type ActorContext, type Resource } from "./permissions";
import * as f from "./fixtures";
import { permissionOverview } from "./permission-labels";

/** Alle Aktionen. Als Record, damit der Typprüfer meldet, wenn eine neue Aktion fehlt. */
const ALL_ACTIONS: Record<Action, true> = {
  "club:settings": true, "team:view": true, "event:view": true, "event:create": true, "event:update": true,
  "rsvp:answer": true, "rsvp:view_names": true, "helper:view": true, "helper:signup": true, "helper:manage": true,
  "carpool:offer": true, "carpool:join": true, "carpool:view_riders": true, "user:invite": true,
  "player:view": true, "availability:view": true, "availability:create": true,
  "transfer:request": true, "transfer:decide": true, "transfer:view": true, "season:manage": true, "team:manage": true,
  "player:manage": true, "squad:manage": true, "privacy:export": true, "privacy:request": true, "privacy:erase": true,
  "consent:answer": true, "calendar:subscribe": true, "parent_access:decide": true, "role:manage": true,
  "profile:sport": true, "profile:self": true, "contacts:view": true, "pass:view": true, "venue:manage": true,
  "group:manage": true, "org:view": true, "announcement:send": true, "training:plan": true, "attendance:record": true, "attendance:view": true, "game:manage": true, "game:record": true, "stats:view": true, "metric:manage": true,
  "test:manage": true, "test:record": true, "test:view": true,
  "survey:manage": true, "survey:view": true, "wellness:view": true, "load:view": true, "fitness:import": true, "health:record": true, "health:status": true, "video:manage": true, "video:annotate": true, "video:view": true,
  "measure:manage": true, "partner:view": true, "partner:manage": true, "member:view": true, "member:manage": true, "member:export": true, "finance:view": true, "finance:manage": true, "finance:bank": true, "assessment:manage": true, "career:edit": true,
};
const ACTIONS = Object.keys(ALL_ACTIONS) as Action[];

const ACTORS: Record<string, ActorContext> = {
  admin: f.admin,
  squad: f.squad,
  squadParentU11: f.squadParentU11,
  coachU11: f.coachU11,
  assistantU11: f.assistantU11,
  managerU11: f.managerU11,
  caretakerU13ManagerU11: f.caretakerU13ManagerU11,
  coachU11ParentU13: f.coachU11ParentU13,
  adminOtherClub: f.adminOtherClub,
  parentTwoKids: f.parentTwoKids,
  parentRestricted: f.parentRestricted,
  parentOfTeen: f.parentOfTeen,
  parentOfTeenOptIn: f.parentOfTeenOptIn,
  parentExpiredLink: f.parentExpiredLink,
  parentOfMovedChild: f.parentOfMovedChild,
  teenOwnLogin: f.teenOwnLogin,
  nobody: f.nobody,
  youthBoard: f.youthBoard,
  helperGroupU11: f.helperGroupU11,
  treasurerOnly: f.treasurerOnly,
  groupWithForbidden: f.groupWithForbidden,
};

const BEFORE_MOVE = new Date("2026-10-01T09:00:00Z");
const ev = (teamId: string, startsAt?: Date, clubId = f.CLUB): Resource => ({ type: "event", clubId, teamId, startsAt });
const pl = (playerId: string, teamIds: string[], clubId = f.CLUB): Resource => ({ type: "player", clubId, playerId, teamIds });
const rs = (teamId: string, playerId: string, playerTeamIdsAtStart: string[], startsAt = f.NOW): Resource => ({
  type: "rsvp", clubId: f.CLUB, teamId, playerId, startsAt, playerTeamIdsAtStart,
});

const RESOURCES: Record<string, Resource> = {
  "club": { type: "club", clubId: f.CLUB },
  "club(B)": { type: "club", clubId: f.OTHER_CLUB },
  "team U11": { type: "team", clubId: f.CLUB, teamId: f.U11 },
  "team U13": { type: "team", clubId: f.CLUB, teamId: f.U13 },
  "team U11(B)": { type: "team", clubId: f.OTHER_CLUB, teamId: f.U11 },
  "event U11": ev(f.U11),
  "event U13": ev(f.U13),
  "event U11 vor Wechsel": ev(f.U11, BEFORE_MOVE),
  "event U13 vor Wechsel": ev(f.U13, BEFORE_MOVE),
  "event U11(B)": ev(f.U11, undefined, f.OTHER_CLUB),
  "rsvp U11 anna": rs(f.U11, "p-anna", [f.U11]),
  "rsvp U13 ben": rs(f.U13, "p-ben", [f.U13]),
  "rsvp U13 teen": rs(f.U13, "p-teen", [f.U13]),
  "rsvp U11 ben (nicht im Team)": rs(f.U11, "p-ben", [f.U13]),
  "rsvp U11 mia vor Wechsel": rs(f.U11, "p-mia", [f.U11], BEFORE_MOVE),
  "rsvp U13 mia vor Wechsel": rs(f.U13, "p-mia", [f.U11], BEFORE_MOVE),
  "player anna U11": pl("p-anna", [f.U11]),
  "player ben U13": pl("p-ben", [f.U13]),
  "player teen U13": pl("p-teen", [f.U13]),
  "player mia U13": pl("p-mia", [f.U13]),
  "player fremd": pl("p-x", []),
  "player anna(B)": pl("p-anna", [f.U11], f.OTHER_CLUB),
  "transfer": { type: "transfer", clubId: f.CLUB },
  "transfer U11": { type: "transfer", clubId: f.CLUB, teamId: f.U11 },
  "transfer U13": { type: "transfer", clubId: f.CLUB, teamId: f.U13 },
  "transfer(B)": { type: "transfer", clubId: f.OTHER_CLUB },
};

function matrix(): string {
  const res = Object.entries(RESOURCES);
  const lines: string[] = [
    "# Rechte-Matrix (1 = erlaubt, . = verboten)",
    "# Spalten:",
    ...res.map(([name], i) => `#  ${String(i + 1).padStart(2)} ${name}`),
    "",
  ];
  for (const [actorName, actor] of Object.entries(ACTORS)) {
    lines.push(`## ${actorName}`);
    for (const action of ACTIONS) {
      const row = res.map(([, r]) => (can(actor, action, r, f.NOW) ? "1" : ".")).join("");
      lines.push(`${action.padEnd(22)} ${row}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

describe("Rechte-Matrix", () => {
  it("kennt jede Aktion in can()", () => {
    // Unbekannte Aktionen gäben undefined statt boolean.
    for (const a of ACTIONS) expect(typeof can(f.admin, a, RESOURCES["club"]!, f.NOW)).toBe("boolean");
  });

  it("bleibt unverändert", async () => {
    await expect(matrix()).toMatchFileSnapshot("./__snapshots__/rechte-matrix.txt");
  });
});

describe("Rollenkatalog", () => {
  it("Team-Rollen haben nur Aktionen, die ein Team betreffen", () => {
    const clubOnly: Action[] = ["group:manage", "venue:manage", "club:settings", "user:invite", "role:manage", "season:manage", "team:manage", "player:manage", "squad:manage", "transfer:decide", "privacy:erase", "privacy:export"];
    for (const [role, def] of Object.entries(ROLE_PERMISSIONS)) {
      if (def.scope !== "team") continue;
      for (const a of clubOnly) expect(def.actions.has(a), `${role} hat ${a}`).toBe(false);
    }
  });

  it("jede schreibende Aktion gehört zu einer Rolle oder einer Sonderregel für Spieler/Eltern", () => {
    // v0.9.0 Teil J: `health:record` bekommt bewusst keine Standardrolle (nur über Gruppen, z. B. „Physio“).
    const special = new Set<Action>(["privacy:request", "consent:answer", "calendar:subscribe", "parent_access:decide", "rsvp:answer", "helper:signup", "carpool:offer", "carpool:join", "availability:create", "privacy:export", "profile:self", "career:edit", "health:record"]);
    for (const a of WRITE_ACTIONS) {
      const byRole = Object.values(ROLE_PERMISSIONS).some((d) => d.actions.has(a));
      expect(byRole || special.has(a), a).toBe(true);
    }
  });

  it("die Altlast club_role.team_manager gibt keine Rechte", () => {
    const legacy: ActorContext = { ...f.nobody, clubRoles: ["team_manager"] };
    for (const a of ACTIONS) for (const r of Object.values(RESOURCES)) {
      if (a === "calendar:subscribe" || a === "org:view") continue;
      expect(can(legacy, a, r, f.NOW), `${a}`).toBe(false);
    }
  });
});

describe("Rechte-Übersicht", () => {
  it("listet jede Rolle des Katalogs mit genau ihren Aktionen", () => {
    const o = permissionOverview(16);
    expect(o.roles.map((r) => r.id).sort()).toEqual(Object.keys(ROLE_PERMISSIONS).sort());
    for (const r of o.roles) expect(r.actions.map((x) => x.action).sort()).toEqual([...ROLE_PERMISSIONS[r.id].actions].sort());
    expect(o.rules.find((r) => r.id === "parent")!.description).toContain("Ab 16 Jahren");
  });
});

describe("Gruppenrechte (M11)", () => {
  const forbidden = ACTIONS.filter((a) => !GRANTABLE_ACTIONS.includes(a));

  it("nicht vergebbare Aktionen wirken nie, auch wenn sie im Bündel stehen", () => {
    for (const a of forbidden) for (const r of Object.values(RESOURCES)) {
      expect(can(f.groupWithForbidden, a, r, f.NOW), `${a}`).toBe(can(f.treasurerOnly, a, r, f.NOW));
    }
  });

  it("Admin-Schalter, Rollen, Gruppen und Rechte der betroffenen Person sind nicht vergebbar", () => {
    for (const a of ["club:settings", "user:invite", "role:manage", "group:manage", "privacy:erase", "privacy:export", "privacy:request", "consent:answer", "parent_access:decide", "profile:self", "career:edit", "calendar:subscribe", "org:view"] as Action[]) {
      expect(isGrantable(a), a).toBe(false);
    }
  });

  it("Teamgruppe gilt nur im eigenen Team, Vereinsgruppe im ganzen Verein", () => {
    expect(can(f.helperGroupU11, "helper:manage", RESOURCES["event U11"]!, f.NOW)).toBe(true);
    expect(can(f.helperGroupU11, "helper:manage", RESOURCES["event U13"]!, f.NOW)).toBe(false);
    expect(visibleTeamIds(f.helperGroupU11, f.NOW)).toEqual(new Set([f.U11]));
    expect(visibleTeamIds(f.youthBoard, f.NOW)).toBe("all");
    expect(can(f.youthBoard, "event:create", RESOURCES["event U13"]!, f.NOW)).toBe(true);
  });

  it("Gruppenmitglied ohne Rechte gehört zum Verein (Organigramm, Kalender-Abo), sieht aber keine Teams", () => {
    expect(hasClubRelation(f.treasurerOnly)).toBe(true);
    expect(can(f.treasurerOnly, "org:view", RESOURCES["club"]!, f.NOW)).toBe(true);
    expect(can(f.treasurerOnly, "org:view", RESOURCES["club(B)"]!, f.NOW)).toBe(false);
    expect(can(f.nobody, "org:view", RESOURCES["club"]!, f.NOW)).toBe(false);
    expect(visibleTeamIds(f.treasurerOnly, f.NOW)).toEqual(new Set());
  });
});

describe("Trainerstab je Team (M11, Betreuer)", () => {
  const a = f.caretakerU13ManagerU11;
  const team = (teamId: string): Resource => ({ type: "team", clubId: f.CLUB, teamId });
  it("Betreuer sieht Zusagen und Ausfälle seines Teams, plant aber keine Termine", () => {
    expect(can(a, "rsvp:view_names", ev(f.U13), f.NOW)).toBe(true);
    expect(can(a, "availability:view", pl("p-x", [f.U13]), f.NOW)).toBe(true);
    expect(can(a, "availability:create", pl("p-x", [f.U13]), f.NOW)).toBe(false);
    expect(can(a, "event:create", team(f.U13), f.NOW)).toBe(false);
    expect(can(a, "helper:manage", ev(f.U13), f.NOW)).toBe(false);
  });
  it("Rechte addieren sich je Team: Teammanager in U11 plant dort Termine", () => {
    expect(can(a, "event:create", team(f.U11), f.NOW)).toBe(true);
    expect(can(a, "transfer:request", team(f.U11), f.NOW)).toBe(false);
  });
  it("Betreuer-Bündel ist eine echte Teilmenge des Trainerstabs", () => {
    for (const x of ROLE_PERMISSIONS.caretaker.actions) expect(ROLE_PERMISSIONS.team_manager.actions.has(x)).toBe(true);
    expect(visibleTeamIds(a, f.NOW)).toEqual(new Set([f.U11, f.U13]));
  });
});

describe("v0.9.0 Teil J: Gesundheit", () => {
  it("keine Rolle hat health:record, auch Admin nicht; health:status nur Trainerstab und Teammanager", () => {
    for (const [role, d] of Object.entries(ROLE_PERMISSIONS)) {
      expect(d.actions.has("health:record"), role).toBe(false);
      expect(d.actions.has("health:status"), role).toBe(["head_coach", "assistant_coach", "team_manager"].includes(role));
    }
  });
});

describe("v0.9.0 Teil K–M: Video", () => {
  it("Video-Rechte nur Cheftrainer und Co-Trainer, Teammanager nur ansehen, Admin ohne Team nichts", () => {
    for (const [role, d] of Object.entries(ROLE_PERMISSIONS)) {
      const coach = ["head_coach", "assistant_coach"].includes(role);
      expect(d.actions.has("video:manage"), role).toBe(coach);
      expect(d.actions.has("video:annotate"), role).toBe(coach);
      expect(d.actions.has("video:view"), role).toBe(coach || role === "team_manager");
    }
  });
});
