/**
 * Rechtekern. Reine Funktionen: kein Datenbankzugriff.
 * Der ActorContext wird pro Anfrage einmal geladen; `now` ist Parameter.
 * can() und visible*() leben bewusst hier zusammen (eine Quelle der Regeln).
 */

/** `team_manager` ist eine Altlast im Datenbanktyp: nirgends geprüft, nicht vergebbar (Teamverantwortliche sind Trainerstab je Team). */
export type ClubRole = "admin" | "squad_manager" | "team_manager";
/** Vereinsrollen, die man vergeben kann. */
export const ASSIGNABLE_CLUB_ROLES = ["admin", "squad_manager"] as const;
export type StaffRole = "head_coach" | "assistant_coach" | "team_manager";

export type Action =
  | "club:settings"
  | "team:view"
  | "event:view"
  | "event:create"
  | "event:update"
  | "rsvp:answer"
  | "rsvp:view_names"
  | "helper:view"
  | "helper:signup"
  | "helper:manage"
  | "carpool:offer"
  | "carpool:join"
  | "carpool:view_riders"
  | "user:invite"
  | "player:view"
  | "availability:view"
  | "availability:create"
  | "transfer:request"
  | "transfer:decide"
  /** M4 Stammdaten: Saisons, Teams und Trainerstab (nur Admin). */
  | "season:manage"
  | "team:manage"
  /** Spieler anlegen, ändern, importieren (Admin, Kaderverantwortliche). */
  | "player:manage"
  /** Aufnahme, Austritt, Saisonwechsel (Admin, Kaderverantwortliche). */
  | "squad:manage"
  /** DSGVO-Auskunft zu einem Spieler (Admin, Eltern mit Stellvertretung, der Spieler selbst). */
  | "privacy:export"
  /** Löschantrag stellen (Eltern mit Stellvertretung, der Spieler selbst). */
  | "privacy:request"
  /** Spieler anonymisieren (nur Admin). */
  | "privacy:erase"
  /** Einwilligung geben oder widerrufen (Eltern mit Stellvertretung, der Spieler selbst). */
  | "consent:answer"
  /** M6: eigenes Kalender-Abo anlegen, neu erzeugen, widerrufen (jede Person mit Bezug zum Verein, nur für sich selbst). */
  | "calendar:subscribe"
  /** M7: Spieler ab der Altersgrenze entscheidet, ob ein Elternteil weiter sehen und antworten darf. Nur der Spieler selbst. */
  | "parent_access:decide"
  /** Vereinsrollen geben/entziehen, Eltern-Verknüpfung beenden, Person aus dem Verein entfernen (nur Admin). */
  | "role:manage";

/** Aktionen, die schreiben und deshalb ins audit_log gehören. */
export const WRITE_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "club:settings",
  "event:create",
  "event:update",
  "rsvp:answer",
  "helper:signup",
  "helper:manage",
  "carpool:offer",
  "carpool:join",
  "user:invite",
  "availability:create",
  "transfer:request",
  "transfer:decide",
  "season:manage",
  "team:manage",
  "player:manage",
  "squad:manage",
  // Auskunft schreibt nichts, wird aber protokolliert (wer hat wann welche Daten exportiert).
  "privacy:export",
  "privacy:request",
  "privacy:erase",
  "consent:answer",
  "calendar:subscribe",
  "parent_access:decide",
  "role:manage",
]);

export interface Membership {
  teamId: string;
  validFrom: Date;
  validTo: Date | null;
}

export interface ChildLink {
  playerId: string;
  birthDate: Date;
  validFrom: Date;
  validTo: Date | null;
  canViewSchedule: boolean;
  canRsvp: boolean;
  canViewHelperTasks: boolean;
  canViewInjuryNotice: boolean;
  /** Ab der Altersgrenze: Spieler hat dem Elternzugriff zugestimmt (M7, setzt nur der Spieler selbst). */
  playerOptIn: boolean;
  memberships: Membership[];
}

export interface OwnPlayer {
  playerId: string;
  memberships: Membership[];
}

export interface ActorContext {
  userId: string;
  clubId: string;
  clubRoles: ClubRole[];
  staff: { teamId: string; role: StaffRole }[];
  children: ChildLink[];
  ownPlayer: OwnPlayer | null;
  /** Aus club_settings.parent_proxy_age_limit, Standard 16. */
  parentProxyAgeLimit: number;
}

export type Resource =
  | { type: "club"; clubId: string }
  | { type: "team"; clubId: string; teamId: string }
  /** `startsAt`: Beginn des Termins (für Zugehörigkeit zum Team zum Terminbeginn); ohne Angabe gilt jetzt. */
  | { type: "event"; clubId: string; teamId: string; startsAt?: Date }
  /** Zusage eines Spielers zu einem Termin. `playerTeamIdsAtStart`: Teams des Spielers zum Terminbeginn (aus der DB). */
  | { type: "rsvp"; clubId: string; teamId: string; playerId: string; startsAt: Date; playerTeamIdsAtStart: string[] }
  | { type: "player"; clubId: string; playerId: string; teamIds: string[] }
  | { type: "transfer"; clubId: string; teamId?: string };

export function ageOn(birthDate: Date, on: Date): number {
  let age = on.getUTCFullYear() - birthDate.getUTCFullYear();
  const before =
    on.getUTCMonth() < birthDate.getUTCMonth() ||
    (on.getUTCMonth() === birthDate.getUTCMonth() && on.getUTCDate() < birthDate.getUTCDate());
  if (before) age -= 1;
  return age;
}

/** M7 (D1, Nico 12.12.): ab diesem Alter darf ein Spieler ein eigenes Konto haben. */
export const PLAYER_ACCOUNT_MIN_AGE = 14;
/** M7: erlaubte Werte der Altersgrenze für die Eltern-Stellvertretung je Verein. */
export const AGE_LIMIT_MIN = 14;
export const AGE_LIMIT_MAX = 18;

/**
 * Tag (JJJJ-MM-TT, UTC), ab dem `ageOn(birthDate, tag) >= limit` gilt. Gleiche Regel wie `ageOn`:
 * Wer am 29. Februar geboren ist, wird in Nicht-Schaltjahren am 1. März ein Jahr älter.
 */
export function ageLimitDate(birthDate: Date, limit: number): string {
  const y = birthDate.getUTCFullYear() + limit;
  const m = birthDate.getUTCMonth();
  const d = birthDate.getUTCDate();
  const day = new Date(Date.UTC(y, m, d));
  // Date.UTC rollt den 29.02. in Nicht-Schaltjahren selbst auf den 01.03.
  return day.toISOString().slice(0, 10);
}

function active(from: Date, to: Date | null, now: Date): boolean {
  return from <= now && (to === null || now < to);
}

/** Elternverknüpfung gilt jetzt und Eltern dürfen (noch) stellvertretend handeln. */
function parentMayAct(actor: ActorContext, link: ChildLink, now: Date): boolean {
  if (!active(link.validFrom, link.validTo, now)) return false;
  const underLimit = ageOn(link.birthDate, now) < actor.parentProxyAgeLimit;
  return underLimit || link.playerOptIn;
}

function teamIdsOf(memberships: Membership[], now: Date): string[] {
  return memberships.filter((m) => active(m.validFrom, m.validTo, now)).map((m) => m.teamId);
}

/**
 * Gehört der Nutzer über ein Kind (Eltern mit Flag) oder als Spieler selbst zum Team `teamId` zum Zeitpunkt `at`?
 * Eine Quelle für Helferdienste und Fahrgemeinschaften.
 */
function belongsToTeamAt(
  actor: ActorContext, teamId: string, at: Date, now: Date,
  flag: "canViewSchedule" | "canViewHelperTasks",
): boolean {
  const inTeam = (ms: Membership[]) => teamIdsOf(ms, at).includes(teamId);
  if (actor.ownPlayer && inTeam(actor.ownPlayer.memberships)) return true;
  return actor.children.some((c) => parentMayAct(actor, c, now) && c[flag] && inTeam(c.memberships));
}

const STAFF_ROLES_ALL: StaffRole[] = ["head_coach", "assistant_coach", "team_manager"];
const COACHES: StaffRole[] = ["head_coach", "assistant_coach"];

function staffHas(actor: ActorContext, teamId: string, roles: StaffRole[]): boolean {
  return actor.staff.some((s) => s.teamId === teamId && roles.includes(s.role));
}

/** Teams, in denen der Nutzer Spielerplan sehen darf. "all" = ganzer Verein. */
export function visibleTeamIds(actor: ActorContext, now: Date): Set<string> | "all" {
  if (actor.clubRoles.includes("admin") || actor.clubRoles.includes("squad_manager")) return "all";
  const ids = new Set<string>();
  for (const s of actor.staff) ids.add(s.teamId);
  for (const c of actor.children) {
    if (parentMayAct(actor, c, now) && c.canViewSchedule) {
      for (const t of teamIdsOf(c.memberships, now)) ids.add(t);
    }
  }
  if (actor.ownPlayer) for (const t of teamIdsOf(actor.ownPlayer.memberships, now)) ids.add(t);
  return ids;
}

/** Spieler (eigene Kinder bzw. man selbst), für die der Nutzer Zusagen sehen/geben darf. */
export function visiblePlayerIds(actor: ActorContext, now: Date): Set<string> {
  const ids = new Set<string>();
  for (const c of actor.children) if (parentMayAct(actor, c, now)) ids.add(c.playerId);
  if (actor.ownPlayer) ids.add(actor.ownPlayer.playerId);
  return ids;
}

export function can(actor: ActorContext, action: Action, resource: Resource, now: Date): boolean {
  if (resource.clubId !== actor.clubId) return false;

  const isAdmin = actor.clubRoles.includes("admin");
  const isSquad = actor.clubRoles.includes("squad_manager");
  const teamId = "teamId" in resource ? resource.teamId : undefined;

  switch (action) {
    case "club:settings":
      return isAdmin;

    case "transfer:decide":
      return isAdmin || isSquad;

    case "transfer:request":
      if (isAdmin || isSquad) return true;
      return teamId !== undefined && staffHas(actor, teamId, COACHES);

    case "team:view":
    case "event:view": {
      if (teamId === undefined) return false;
      const v = visibleTeamIds(actor, now);
      return v === "all" || v.has(teamId);
    }

    case "event:create":
    case "event:update":
      if (isAdmin) return true;
      return teamId !== undefined && staffHas(actor, teamId, STAFF_ROLES_ALL);

    case "player:view":
    case "availability:view":
    case "availability:create": {
      if (resource.type !== "player") return false;
      const pid = resource.playerId;
      const coachesPlayer = resource.teamIds.some((t) => staffHas(actor, t, STAFF_ROLES_ALL));
      if (action === "availability:create") {
        if (isAdmin || coachesPlayer) return true;
      } else if (isAdmin || isSquad || coachesPlayer) {
        return true;
      }
      if (actor.ownPlayer?.playerId === pid) return true;
      const link = actor.children.find((c) => c.playerId === pid);
      if (!link || !parentMayAct(actor, link, now)) return false;
      if (action === "player:view") return link.canViewSchedule;
      if (action === "availability:view") return link.canViewInjuryNotice;
      return link.canRsvp;
    }

    case "rsvp:answer":
    case "carpool:join": {
      // Wer für ein Kind zusagen darf, darf es auch in eine Fahrgemeinschaft eintragen.
      if (resource.type !== "rsvp") return false;
      const pid = resource.playerId;
      // Der Spieler muss zum Terminbeginn im Team des Termins sein, für jeden Antwortenden.
      if (!resource.playerTeamIdsAtStart.includes(resource.teamId)) return false;
      if (isAdmin || staffHas(actor, resource.teamId, STAFF_ROLES_ALL)) return true;
      const inTeam = (ms: Membership[]) => teamIdsOf(ms, resource.startsAt).includes(resource.teamId);
      if (actor.ownPlayer?.playerId === pid) return inTeam(actor.ownPlayer.memberships);
      const link = actor.children.find((c) => c.playerId === pid);
      return !!link && parentMayAct(actor, link, now) && link.canRsvp && inTeam(link.memberships);
    }

    case "helper:manage":
      return resource.type === "event" && teamId !== undefined && (isAdmin || staffHas(actor, teamId, STAFF_ROLES_ALL));

    case "helper:view":
    case "helper:signup": {
      if (resource.type !== "event" || teamId === undefined) return false;
      if (isAdmin || staffHas(actor, teamId, STAFF_ROLES_ALL)) return true;
      if (isSquad) return action === "helper:view";
      return belongsToTeamAt(actor, teamId, resource.startsAt ?? now, now, "canViewHelperTasks");
    }

    case "carpool:offer": {
      if (resource.type !== "event" || teamId === undefined) return false;
      if (isAdmin || staffHas(actor, teamId, STAFF_ROLES_ALL)) return true;
      return belongsToTeamAt(actor, teamId, resource.startsAt ?? now, now, "canViewSchedule");
    }

    case "carpool:view_riders":
      return teamId !== undefined && (isAdmin || isSquad || staffHas(actor, teamId, STAFF_ROLES_ALL));

    case "rsvp:view_names":
      if (teamId === undefined) return false;
      return isAdmin || isSquad || staffHas(actor, teamId, STAFF_ROLES_ALL);

    case "user:invite":
    case "role:manage":
    case "season:manage":
    case "team:manage":
    case "privacy:erase":
      return isAdmin;

    case "player:manage":
    case "squad:manage":
      return isAdmin || isSquad;

    case "parent_access:decide":
      // Nur die betroffene Person selbst: weder Eltern (sie würden über ihren eigenen Zugriff entscheiden) noch Admin oder Trainer.
      return resource.type === "player" && actor.ownPlayer?.playerId === resource.playerId;

    case "calendar:subscribe":
      // Nur das eigene Abo; was es zeigt, entscheidet visibleTeamIds bei jedem Abruf.
      return resource.type === "club";

    case "privacy:export":
    case "privacy:request":
    case "consent:answer": {
      // Betroffene Person (bzw. Eltern mit Stellvertretung). Trainer und Kaderverantwortliche sind keine betroffene Person.
      if (resource.type !== "player") return false;
      if (action === "privacy:export" && isAdmin) return true;
      if (actor.ownPlayer?.playerId === resource.playerId) return true;
      const link = actor.children.find((c) => c.playerId === resource.playerId);
      return !!link && parentMayAct(actor, link, now);
    }
  }
}
