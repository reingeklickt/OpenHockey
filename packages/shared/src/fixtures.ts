import type { ActorContext, ChildLink } from "./permissions";
import { activeModules } from "./modules";

export const NOW = new Date("2026-12-08T12:00:00Z");
const past = new Date("2026-08-01T00:00:00Z");
const d = (s: string) => new Date(s);

export const CLUB = "club-a";
export const OTHER_CLUB = "club-b";
export const U11 = "team-u11";
export const U13 = "team-u13";

function child(over: Partial<ChildLink> & { playerId: string }): ChildLink {
  return {
    birthDate: d("2016-05-01"),
    validFrom: past,
    validTo: null,
    canViewSchedule: true,
    canRsvp: true,
    canViewHelperTasks: true,
    canViewInjuryNotice: true,
    playerOptIn: false,
    memberships: [],
    ...over,
  };
}

const base = {
  clubId: CLUB,
  clubRoles: [],
  staff: [],
  children: [],
  ownPlayer: null,
  parentProxyAgeLimit: 16,
  groupGrants: [],
  groupIds: [],
  memberEntryIds: [],
  modules: activeModules([]),
  mfaMissing: false,
} satisfies Omit<ActorContext, "userId">;

export const admin: ActorContext = { ...base, userId: "u-admin", clubRoles: ["admin"] };
export const squad: ActorContext = { ...base, userId: "u-squad", clubRoles: ["squad_manager"] };
export const coachU11: ActorContext = {
  ...base,
  userId: "u-coach",
  staff: [{ teamId: U11, role: "head_coach" }],
};
export const assistantU11: ActorContext = {
  ...base,
  userId: "u-assist",
  staff: [{ teamId: U11, role: "assistant_coach" }],
};
/** Trainer in U11 und zugleich Elternteil eines Kindes in U13. */
export const coachU11ParentU13: ActorContext = {
  ...base,
  userId: "u-coach-parent",
  staff: [{ teamId: U11, role: "head_coach" }],
  children: [child({ playerId: "p-ben", birthDate: d("2013-03-01"), memberships: [{ teamId: U13, validFrom: past, validTo: null }] })],
};
/** Konto ohne jeden Bezug zum Verein (z. B. nach dem Entfernen). */
export const nobody: ActorContext = { ...base, userId: "u-nobody" };
export const managerU11: ActorContext = {
  ...base,
  userId: "u-mgr",
  staff: [{ teamId: U11, role: "team_manager" }],
};
/** M11 (Nico 15.12.): Elternteil eines Kindes in U13, dort Betreuer, und Teammanager in U11. */
export const caretakerU13ManagerU11: ActorContext = {
  ...base,
  userId: "u-care",
  staff: [{ teamId: U13, role: "caretaker" }, { teamId: U11, role: "team_manager" }],
  children: [child({ playerId: "p-ben", birthDate: d("2013-03-01"), memberships: [{ teamId: U13, validFrom: past, validTo: null }] })],
};
export const adminOtherClub: ActorContext = {
  ...base,
  clubId: OTHER_CLUB,
  userId: "u-admin-b",
  clubRoles: ["admin"],
};

/** Elternteil mit zwei Kindern in zwei Teams. */
export const parentTwoKids: ActorContext = {
  ...base,
  userId: "u-parent",
  children: [
    child({ playerId: "p-anna", memberships: [{ teamId: U11, validFrom: past, validTo: null }] }),
    child({
      playerId: "p-ben",
      birthDate: d("2013-03-01"),
      memberships: [{ teamId: U13, validFrom: past, validTo: null }],
    }),
  ],
};

/** Elternteil eines 17-Jährigen ohne Opt-in. */
export const parentOfTeen: ActorContext = {
  ...base,
  userId: "u-parent-teen",
  children: [
    child({
      playerId: "p-teen",
      birthDate: d("2009-01-01"),
      memberships: [{ teamId: U13, validFrom: past, validTo: null }],
    }),
  ],
};

export const parentExpiredLink: ActorContext = {
  ...base,
  userId: "u-parent-old",
  children: [
    child({
      playerId: "p-anna",
      validTo: d("2026-09-01"),
      memberships: [{ teamId: U11, validFrom: past, validTo: null }],
    }),
  ],
};

export const teenOwnLogin: ActorContext = {
  ...base,
  userId: "u-teen",
  ownPlayer: {
    playerId: "p-teen",
    memberships: [{ teamId: U13, validFrom: past, validTo: null }],
  },
};

/** Elternteil mit eingeschränkten Rechten (nur Terminplan, keine Zusage, keine Dienste, kein Ausfall). */
export const parentRestricted: ActorContext = {
  ...base,
  userId: "u-parent-restricted",
  children: [
    child({
      playerId: "p-anna",
      canRsvp: false,
      canViewHelperTasks: false,
      canViewInjuryNotice: false,
      memberships: [{ teamId: U11, validFrom: past, validTo: null }],
    }),
  ],
};

/** Elternteil eines 17-Jährigen, der dem Elternzugriff zugestimmt hat. */
export const parentOfTeenOptIn: ActorContext = {
  ...base,
  userId: "u-parent-teen-optin",
  children: [
    child({
      playerId: "p-teen",
      birthDate: d("2009-01-01"),
      playerOptIn: true,
      memberships: [{ teamId: U13, validFrom: past, validTo: null }],
    }),
  ],
};

/** Elternteil eines Kindes, das am 01.11. von U11 nach U13 gewechselt ist. */
export const parentOfMovedChild: ActorContext = {
  ...base,
  userId: "u-parent-moved",
  children: [
    child({
      playerId: "p-mia",
      memberships: [
        { teamId: U11, validFrom: past, validTo: d("2026-11-01") },
        { teamId: U13, validFrom: d("2026-11-01"), validTo: null },
      ],
    }),
  ],
};

/** Kaderverantwortliche, die zugleich Elternteil eines Kindes in U11 ist. */
export const squadParentU11: ActorContext = {
  ...base,
  userId: "u-squad-parent",
  clubRoles: ["squad_manager"],
  children: [child({ playerId: "p-anna", memberships: [{ teamId: U11, validFrom: past, validTo: null }] })],
};

/** M11: Jugendleitung (Vereinsgruppe): sieht alle Teams, Zusagen und Spieler, plant Termine. */
export const youthBoard: ActorContext = {
  ...base,
  userId: "u-jugend",
  groupIds: ["g-jugend"],
  groupGrants: [{ groupId: "g-jugend", teamId: null, actions: new Set(["team:view", "event:view", "rsvp:view_names", "player:view", "event:create"]) }],
};
/** M11: Betreuer U11 (Teamgruppe): sieht das Team, verwaltet Dienste und Fahrten nur dort. */
export const helperGroupU11: ActorContext = {
  ...base,
  userId: "u-betreuer",
  groupIds: ["g-betreuer-u11"],
  groupGrants: [{ groupId: "g-betreuer-u11", teamId: U11, actions: new Set(["team:view", "event:view", "helper:view", "helper:manage", "carpool:view_riders", "contacts:view"]) }],
};
/** M11: Vorstand ohne Rechte (z. B. Kassenwart): nur im Verein, sieht das Organigramm. */
export const treasurerOnly: ActorContext = { ...base, userId: "u-kasse", groupIds: ["g-vorstand"] };
/**
 * M11: Gruppe, in deren Bündel (z. B. durch einen Fehler direkt in der Datenbank) nicht vergebbare Aktionen stehen.
 * Muss genau so viel dürfen wie treasurerOnly plus team:view: die verbotenen Aktionen wirken nicht.
 */
export const groupWithForbidden: ActorContext = {
  ...base,
  userId: "u-boese",
  groupIds: ["g-boese"],
  groupGrants: [{
    groupId: "g-boese", teamId: null,
    actions: new Set(["team:view", "user:invite", "role:manage", "club:settings", "privacy:erase", "privacy:export", "consent:answer", "privacy:request", "group:manage", "parent_access:decide", "profile:self"]),
  }],
};
