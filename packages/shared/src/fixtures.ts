import type { ActorContext, ChildLink } from "./permissions";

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
} satisfies Omit<ActorContext, "userId">;

export const admin: ActorContext = { ...base, userId: "u-admin", clubRoles: ["admin"] };
export const squad: ActorContext = { ...base, userId: "u-squad", clubRoles: ["squad_manager"] };
export const coachU11: ActorContext = {
  ...base,
  userId: "u-coach",
  staff: [{ teamId: U11, role: "head_coach" }],
};
export const managerU11: ActorContext = {
  ...base,
  userId: "u-mgr",
  staff: [{ teamId: U11, role: "team_manager" }],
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
