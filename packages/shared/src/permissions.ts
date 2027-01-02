import { MFA_MODULES, type ModuleId } from "./modules";
import { ADULT_AGE } from "./wellness";
/**
 * Rechtekern. Reine Funktionen: kein Datenbankzugriff.
 * Der ActorContext wird pro Anfrage einmal geladen; `now` ist Parameter.
 * can() und visible*() leben bewusst hier zusammen (eine Quelle der Regeln).
 */

/** `team_manager` ist eine Altlast im Datenbanktyp: nirgends geprüft, nicht vergebbar (Teamverantwortliche sind Trainerstab je Team).
 * Vergebbar sind nur `admin` und `squad_manager` (inviteUserSchema, clubRoleChangeSchema). */
export type ClubRole = "admin" | "squad_manager" | "team_manager";
/** Trainerstab je Team (M11, Nico 15.12.): feste Funktionen mit festem Bündel. Eine Person kann in mehreren Teams verschiedene haben. */
export const STAFF_ROLES = ["head_coach", "assistant_coach", "team_manager", "caretaker"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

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
  /** Teamwechsel-Anträge in ein Team sehen (Trainerstab des Zielteams, Admin, Kaderverantwortliche). */
  | "transfer:view"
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
  | "role:manage"
  /** M10: sportliche Angaben (Position, Schusshand, Größe/Gewicht, Rückennummer) ändern. Trainerstab der Teams des Spielers, Admin, Kader. */
  | "profile:sport"
  /** M23: Spielerpass (Verband, Nummer, Gültigkeit) sehen. Trainerstab der Teams des Spielers, Admin, Kader, die Familie selbst. Eigene Aktion, weil `player:view` auch an Gruppen wie die Physiotherapie geht. */
  | "pass:view"
  /** M10: vom Verein freigegebene Felder selbst pflegen. Spieler selbst, Eltern mit Stellvertretung und Zusagerecht. Welche Felder: club_settings.self_edit_fields. */
  | "profile:self"
  /** M10: Kontaktliste eines Teams sehen (nur freigegebene Angaben). Trainerstab, Admin, Kader, Spieler und Eltern im Team. */
  | "contacts:view"
  /** M10: Hallen und Eisflächen pflegen (nur Admin). */
  | "venue:manage"
  /** M11: Gruppen, Funktionen, Mitglieder und Rechtebündel pflegen (nur Admin, nie an Gruppen vergebbar). */
  | "group:manage"
  /** M11: Organigramm „Wer ist wer“ öffnen (jede Person mit Bezug zum Verein; was sie sieht, regelt die Sichtbarkeit je Gruppe). */
  | "org:view"
  /** M12: Mitteilung (mit Abstimmung) senden. Team-Ressource: an das Team; Vereins-Ressource: an den Verein und alle Gruppen. */
  | "announcement:send"
  /** M13: Trainingspläne des Teams anlegen und ändern; Übungen anlegen darf, wer das in irgendeinem Team hat. Team-Ressource. */
  | "training:plan"
  /** M13: Anwesenheit eines Termins bestätigen und ändern (Trainerstab inkl. Betreuer). Team-Ressource. */
  | "attendance:record"
  /** M13 (nach /security-review): Anwesenheit und Berichte lesen. Eigene Aktion, nicht `rsvp:view_names` (an Gruppen für Zusagen vergebbar). */
  | "attendance:view"
  /** M15: Wettbewerbe, Spiele am Termin, Ergebnis und Aufstellung pflegen (Trainer, Co-Trainer, Teammanager, Admin). Team-Ressource. */
  | "game:manage"
  /** M15 Teil B: Spielereignisse erfassen (Live) und im Spielbericht korrigieren, Spiel starten und beenden. Auch Betreuer. Team-Ressource. */
  | "game:record"
  /** M15 Teil B: Statistik und Spielbericht mit allen Namen sehen (Trainerstab, Kaderverantwortlich, Admin). Team-Ressource. */
  | "stats:view"
  /** M15 Teil C: Wertekatalog des Vereins pflegen (eigene Werte anlegen, umbenennen, ausblenden; Standardwerte nicht umdefinieren). Vereins-Ressource. */
  | "metric:manage"
  /** M16 Teil B: Testtage anlegen, ändern, abschließen, wieder öffnen und löschen (Trainerstab ohne Betreuer, Admin). Team-Ressource. */
  | "test:manage"
  /** M16 Teil B: Versuche am Testtag erfassen und per CSV hochladen (Trainerstab inkl. Betreuer, Admin). Team-Ressource. */
  | "test:record"
  /** M16 Teil B: alle Testergebnisse eines Teams mit Namen sehen (Trainerstab, Kaderverantwortlich, Admin). Team-Ressource. */
  | "test:view"
  /** v0.9.0 Teil D: Fragebögen anlegen, ändern, löschen und alle Ergebnisse sehen (Trainerstab, Admin). Team-Ressource. */
  | "survey:manage"
  /** v0.9.0 Teil D: Ergebnisse der Fragebögen eines Teams sehen, ohne sie zu ändern. Team-Ressource. */
  | "survey:view"
  /** v0.9.0 Teil E: Wellness-Werte der Spieler eines Teams sehen. Standard nur Cheftrainer und Co-Trainer (nicht Admin ohne Teambezug). Team-Ressource. */
  | "wellness:view"
  /** v0.9.0 Teil G: Belastung und Belastungsverhältnis der Spieler eines Teams sehen (Cheftrainer, Co-Trainer). Team-Ressource. */
  | "load:view"
  /** v0.9.0 Teil I: Fitnessdaten (Datei) für einen Spieler des Teams übernehmen, nur mit dessen Einwilligung. Cheftrainer, Co-Trainer. Team-Ressource. */
  | "fitness:import"
  /** v0.9.0 Teil J: Verletzungen, Erkrankungen und Behandlungen der Spieler eines Teams anlegen, ändern, lesen und die Spielfähigkeit setzen. Keine Standardrolle, nur über Gruppen. Team-Ressource. */
  | "health:record"
  /** v0.9.0 Teil J: nur die Spielfähigkeit der Spieler eines Teams sehen, ohne Details (Trainerstab). Team-Ressource. */
  | "health:status"
  /** v0.9.0 Teil K: Videos hochladen, umbenennen und löschen, Knopfleiste pflegen (Cheftrainer, Co-Trainer). Team-Ressource. */
  | "video:manage"
  /** v0.9.0 Teil L/M: Marker, Clips, Playlists und Kommentare anlegen, Videos teilen (Cheftrainer, Co-Trainer). Team-Ressource. */
  | "video:annotate"
  /** v0.9.0 Teil L: alle Videos eines Teams sehen und abspielen (Trainerstab inkl. Teammanager). Team-Ressource. */
  | "video:view"
  /** #93: Maßnahmen über mehrere Teams (Lehrgang, Turnier, Fahrt) anlegen, Teilnehmer, Termine und Aufgaben pflegen (Admin, über Gruppen vergebbar). Vereins-Ressource. */
  | "measure:manage"
  /** M22: Partner des Vereins mit Ansprechpersonen und Absprachen lesen (Admin, über Gruppen vergebbar). Vereins-Ressource. */
  | "partner:view"
  /** M22: Partner, Ansprechpersonen und Absprachen anlegen, ändern, beenden, löschen (Admin, über Gruppen vergebbar). Vereins-Ressource. */
  | "partner:manage"
  /** M27: Adressbuch des Vereins lesen (Anschriften, Mitgliedschaften). Vereins-Ressource, über Gruppen vergebbar. */
  | "member:view"
  /** M27: Einträge und Mitgliedschaften anlegen und ändern (schließt Lesen ein). Nie Konten einladen (`user:invite`), nie endgültig löschen (`privacy:erase`). */
  | "member:manage"
  /** M27: Listen aus dem Adressbuch herunterladen. */
  | "member:export"
  /** M29: Rechnungen, Zahlungen und offene Posten des Vereins sehen; Bankverbindungen nur verkürzt. Vereins-Ressource, über Gruppen vergebbar. */
  | "finance:view"
  /** M29: Rechnungen ausstellen und stornieren, Zahlungen eintragen, Angaben des Vereins pflegen (schließt Sehen ein). */
  | "finance:manage"
  /** M29: Bankverbindungen des Vereins sehen und ändern. */
  | "finance:bank"
  /** Einschätzungen der Spieler eines Teams schreiben, lesen und für die Familie freigeben (Cheftrainer, Co-Trainer; Admin nicht automatisch). Team-Ressource. */
  | "assessment:manage"
  /** M24: Stationen und Erfolge der Karriere pflegen (Spieler selbst, Eltern mit Stellvertretung, wer `player:manage` hat). */
  | "career:edit";

/** Aktionen, die schreiben und deshalb ins audit_log gehören. */
export const WRITE_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "club:settings",
  "fitness:import",
  "health:record",
  "video:manage",
  "video:annotate",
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
  "profile:sport",
  "profile:self",
  "venue:manage",
  "group:manage",
  "announcement:send",
  "training:plan",
  "attendance:record",
  "game:manage",
  "game:record",
  "metric:manage",
  "test:manage",
  "test:record",
  "survey:manage",
  "measure:manage",
  "partner:manage",
  "member:manage",
  // Herunterladen schreibt nichts, wird aber protokolliert.
  "member:export",
  "finance:manage",
  "finance:bank",
  "assessment:manage",
  "career:edit",
]);

/**
 * M11: Aktionen, die ein Admin einer Gruppe oder Funktion als Häkchen geben darf (Positivliste).
 * Nie vergebbar: Admin-Rechte (`club:settings`, `user:invite` = Admin-Schalter und lädt Admins ein, `role:manage`,
 * `group:manage`, `privacy:erase`, `privacy:export`) und Rechte der betroffenen Person (`consent:answer`, `privacy:request`,
 * `parent_access:decide`, `profile:self`, `career:edit`, `calendar:subscribe`, `org:view`). Eine neue Aktion ist damit erst vergebbar,
 * wenn sie hier ausdrücklich steht. Der Lader (`loadActorContext`) filtert zusätzlich: eine nicht vergebbare Zeile in
 * `group_grants` wirkt nicht.
 */
export const GRANTABLE_ACTIONS: readonly Action[] = [
  "team:view", "event:view", "rsvp:view_names", "helper:view", "carpool:view_riders",
  "player:view", "pass:view", "availability:view", "transfer:view", "contacts:view",
  "event:create", "event:update",
  "helper:signup", "helper:manage", "carpool:offer", "carpool:join",
  "availability:create",
  "profile:sport", "player:manage", "squad:manage", "transfer:request", "transfer:decide",
  "season:manage", "team:manage", "venue:manage",
  "announcement:send",
  "training:plan", "attendance:record", "attendance:view",
  "game:manage", "game:record", "stats:view", "metric:manage",
  "test:manage", "test:record", "test:view",
  "survey:manage", "survey:view", "wellness:view", "load:view", "fitness:import", "health:record", "health:status",
  "video:manage", "video:annotate", "video:view",
  "measure:manage", "assessment:manage",
  "partner:view", "partner:manage",
  "member:view", "member:manage", "member:export",
  "finance:view", "finance:manage", "finance:bank",
];
const GRANTABLE: ReadonlySet<Action> = new Set(GRANTABLE_ACTIONS);
export const isGrantable = (a: string): a is Action => GRANTABLE.has(a as Action);

/** M11: Rechte aus einer laufenden Gruppenmitgliedschaft. `teamId` null = Vereinsgruppe (gilt im ganzen Verein). */
export interface GroupGrant {
  groupId: string;
  teamId: string | null;
  actions: ReadonlySet<Action>;
}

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
  /** M11: Rechte aus laufenden Gruppenmitgliedschaften (leer, wenn das Modul „groups“ aus ist). Nur vergebbare Aktionen. */
  groupGrants: GroupGrant[];
  /** M11: Laufende Gruppenmitgliedschaften (auch ohne Rechte), z. B. für Organigramm und Vereinsbezug. */
  groupIds: string[];
  /** M27 Teil C: Einträge mit laufender Mitgliedschaft, über die das Konto zum Verein gehört (eigener oder Kind unter 18; leer, wenn `member_area` aus ist). Gibt keine Rechte an Teams. */
  memberEntryIds: string[];
  /** M14: Teilgruppen-Mitgliedschaften der eigenen Spieler und Kinder (wer davon zählt, prüft `subgroupsSeen`). */
  playerSubgroups?: { playerId: string; subgroupId: string }[];
  /** M11: aktive Module des Vereins. Der Modul-Guard der API antwortet 404, wenn ein Endpunkt zu einem ausgeschalteten Modul gehört. */
  modules: ReadonlySet<ModuleId>;
  /**
   * #324: Ein sensibler Bereich ist an und das Konto hat keinen zweiten Faktor. Dann ruhen die Admin-Rolle und die Rechte auf
   * sensible Daten (`grantsOf`); alles andere und die eigenen Daten bleiben. Pflichtfeld, damit es niemand vergisst.
   */
  mfaMissing: boolean;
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

/** Rollen im Katalog. Vereinsrollen gelten im ganzen Verein, Team-Rollen (Trainerstab) nur für ihr Team. */
export type Role = "admin" | "squad_manager" | StaffRole;

export interface RoleDefinition {
  scope: "club" | "team";
  label: string;
  /** Kurz und verständlich, für die Rechte-Übersicht. */
  description: string;
  actions: ReadonlySet<Action>;
}

/** Was jede Rolle des Trainerstabs darf. Teammanager wie Trainer, aber ohne Teamwechsel beantragen. */
const TEAM_STAFF: Action[] = [
  "team:view", "event:view", "event:create", "event:update",
  "rsvp:answer", "rsvp:view_names",
  "helper:view", "helper:signup", "helper:manage",
  "carpool:offer", "carpool:join", "carpool:view_riders",
  "player:view", "pass:view", "availability:view", "availability:create",
  "transfer:view", "profile:sport", "contacts:view",
  "announcement:send",
  "training:plan", "attendance:record", "attendance:view",
  "game:manage", "game:record", "stats:view",
  "test:manage", "test:record", "test:view",
  "survey:manage", "survey:view",
];

/**
 * Rollenkatalog: eine Rolle ist ein benanntes Bündel von Aktionen mit Geltungsbereich.
 * Eine neue Rolle ist eine Zeile hier plus Tests (Rechte-Matrix), kein Umbau von can().
 * Eltern und Spieler sind keine Rollen: ihre Rechte hängen an Kind, Zeit, Altersgrenze und Opt-in (siehe selfOrParentMay).
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, RoleDefinition>> = {
  admin: {
    scope: "club",
    label: "Admin",
    description: "Verwaltet den Verein: Einstellungen, Personen und Rollen, Teams, Saisons, Athleten und alle Termine.",
    actions: new Set<Action>([
      "club:settings", "user:invite", "role:manage", "season:manage", "team:manage",
      "player:manage", "squad:manage", "transfer:request", "transfer:decide",
      "privacy:export", "privacy:erase", "venue:manage", "group:manage", "metric:manage", "measure:manage", "partner:view", "partner:manage",
      "member:view", "member:manage", "member:export", "finance:view", "finance:manage", "finance:bank",
      ...TEAM_STAFF,
    ]),
  },
  squad_manager: {
    scope: "club",
    label: "Kaderverantwortlich",
    description: "Pflegt Athleten und Kader aller Teams und entscheidet über Teamwechsel. Sieht Termine, Zusagen und Dienste, ändert sie aber nicht.",
    actions: new Set<Action>([
      "player:manage", "squad:manage", "transfer:request", "transfer:decide",
      "team:view", "event:view", "rsvp:view_names", "helper:view", "carpool:view_riders",
      "player:view", "pass:view", "availability:view", "transfer:view", "profile:sport", "contacts:view",
      "attendance:view", "stats:view", "test:view",
    ]),
  },
  head_coach: {
    scope: "team",
    label: "Cheftrainer",
    description: "Plant Termine des eigenen Teams, sieht Zusagen und Ausfälle, verwaltet Dienste und beantragt Teamwechsel.",
    actions: new Set<Action>([...TEAM_STAFF, "transfer:request", "wellness:view", "load:view", "fitness:import", "health:status", "video:manage", "video:annotate", "video:view", "assessment:manage"]),
  },
  assistant_coach: {
    scope: "team",
    label: "Co-Trainer",
    description: "Wie Cheftrainer, für das eigene Team.",
    actions: new Set<Action>([...TEAM_STAFF, "transfer:request", "wellness:view", "load:view", "fitness:import", "health:status", "video:manage", "video:annotate", "video:view", "assessment:manage"]),
  },
  team_manager: {
    scope: "team",
    label: "Teammanager",
    description: "Organisiert das eigene Team: Termine, Zusagen, Dienste und Fahrten. Beantragt keine Teamwechsel.",
    actions: new Set<Action>([...TEAM_STAFF, "health:status", "video:view"]),
  },
  caretaker: {
    scope: "team",
    label: "Betreuer",
    description: "Begleitet das eigene Team: sieht Termine, Zusagen, Ausfälle und Kontakte, übernimmt Dienste und Fahrten, bestätigt die Anwesenheit, erfasst Spiele und sieht die Statistik. Plant keine Termine.",
    actions: new Set<Action>([
      "team:view", "event:view", "rsvp:answer", "rsvp:view_names",
      "helper:view", "helper:signup", "carpool:offer", "carpool:join", "carpool:view_riders",
      "player:view", "pass:view", "availability:view", "contacts:view",
      "attendance:record", "attendance:view",
      "game:record", "stats:view", "test:record", "test:view",
    ]),
  },
};

/** Deutsche Namen der Rollen für die Oberfläche (eine Quelle statt Listen je Seite). */
export const ROLE_DE: Readonly<Record<Role, string>> = Object.fromEntries(Object.entries(ROLE_PERMISSIONS).map(([k, r]) => [k, r.label])) as Record<Role, string>;
/** Nur der Trainerstab, in fester Reihenfolge (Auswahl „Aufgabe“). */
export const STAFF_ROLE_DE: Readonly<Record<StaffRole, string>> = Object.fromEntries(STAFF_ROLES.map((r) => [r, ROLE_PERMISSIONS[r].label])) as Record<StaffRole, string>;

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

/**
 * Verknüpfungen, über die das Elternteil jetzt für dieses Kind handelt. Beendete bleiben als Verlauf stehen, nach erneuter Einladung
 * gibt es also mehrere je Kind: nie die erste nehmen, sonst verdeckt die beendete die laufende.
 */
function actingLinks(actor: ActorContext, playerId: string, now: Date): ChildLink[] {
  return actor.children.filter((c) => c.playerId === playerId && parentMayAct(actor, c, now));
}

/**
 * Elternteil, das wegen der Altersgrenze nicht mehr für das minderjährige Kind handelt. Seine früher gegebene Einwilligung zählt
 * aber bis 18 weiter (`consentState`), also muss es sie noch zurücknehmen können (Art. 7 Abs. 3 DSGVO). Nur Widerruf, kein Lesen.
 */
export function parentMayOnlyRevoke(actor: ActorContext, playerId: string, now: Date): boolean {
  if (actor.ownPlayer?.playerId === playerId) return false;
  // Beendete Verknüpfungen bleiben als Verlauf stehen: Nach erneuter Einladung zählt die laufende.
  const links = actor.children.filter((c) => c.playerId === playerId && active(c.validFrom, c.validTo, now));
  return links.some((l) => ageOn(l.birthDate, now) < ADULT_AGE) && !links.some((l) => parentMayAct(actor, l, now));
}

export function teamIdsOf(memberships: Membership[], now: Date): string[] {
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

/** Teams, in denen der Nutzer Spielerplan sehen darf. "all" = ganzer Verein. */
export function visibleTeamIds(actor: ActorContext, now: Date): Set<string> | "all" {
  const bundles = grantsOf(actor).filter((b) => b.actions.has("team:view"));
  if (bundles.some((b) => b.teamId === null)) return "all";
  const ids = new Set<string>();
  for (const b of bundles) ids.add(b.teamId!);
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

/** Welche Art Ressource eine Aktion verlangt. Passt sie nicht, ist die Aktion für alle verboten (auch für Admins). */
const ACTION_RESOURCE: Partial<Record<Action, Resource["type"] | "with-team" | "rsvp-in-team">> = {
  "team:view": "with-team",
  "event:view": "with-team",
  "rsvp:view_names": "with-team",
  "carpool:view_riders": "with-team",
  "transfer:view": "with-team",
  "helper:view": "event",
  "helper:signup": "event",
  "helper:manage": "event",
  "carpool:offer": "event",
  // Der Spieler muss zum Terminbeginn im Team des Termins sein, für jeden Antwortenden.
  "rsvp:answer": "rsvp-in-team",
  "carpool:join": "rsvp-in-team",
  "player:view": "player",
  "pass:view": "player",
  "availability:view": "player",
  "availability:create": "player",
  "privacy:export": "player",
  "privacy:request": "player",
  "consent:answer": "player",
  "parent_access:decide": "player",
  "calendar:subscribe": "club",
  "profile:sport": "player",
  "profile:self": "player",
  "career:edit": "player",
  "contacts:view": "with-team",
  "venue:manage": "club",
  "group:manage": "club",
  "org:view": "club",
  "training:plan": "with-team",
  "attendance:record": "with-team",
  "attendance:view": "with-team",
  "game:manage": "with-team",
  "game:record": "with-team",
  "stats:view": "with-team",
  "metric:manage": "club",
  "test:manage": "with-team",
  "test:record": "with-team",
  "test:view": "with-team",
  "survey:manage": "with-team",
  "survey:view": "with-team",
  "wellness:view": "with-team",
  "load:view": "with-team",
  "fitness:import": "with-team",
  "health:record": "with-team",
  "health:status": "with-team",
  "video:manage": "with-team",
  "video:annotate": "with-team",
  "video:view": "with-team",
  "measure:manage": "club",
  "partner:view": "club",
  "partner:manage": "club",
  "member:view": "club",
  "member:manage": "club",
  "member:export": "club",
  "finance:view": "club",
  "finance:manage": "club",
  "finance:bank": "club",
  "assessment:manage": "with-team",
};

function resourceFits(action: Action, r: Resource): boolean {
  const need = ACTION_RESOURCE[action];
  if (need === undefined) return true;
  if (need === "with-team") return "teamId" in r && r.teamId !== undefined;
  if (need === "rsvp-in-team") return r.type === "rsvp" && r.playerTeamIdsAtStart.includes(r.teamId);
  if (need === "event") return r.type === "event" && r.teamId !== undefined;
  return r.type === need;
}

/** Teams, für die eine Team-Rolle hier gelten würde. Bei Spieler-Aktionen alle Teams des Spielers. */
function teamsOf(action: Action, r: Resource): string[] {
  if (r.type === "player") return ACTION_RESOURCE[action] === "player" ? r.teamIds : [];
  return "teamId" in r && r.teamId !== undefined ? [r.teamId] : [];
}

/** Vereinsrollen, die im Katalog stehen (die Altlast club_role.team_manager zählt nicht). */
function clubRolesOf(actor: ActorContext): Role[] {
  return (actor.clubRoles as string[]).filter((r): r is Role => r in ROLE_PERMISSIONS && ROLE_PERMISSIONS[r as Role].scope === "club");
}

/** #324: Rechte auf sensible Daten und der Bereich, zu dem sie gehören. Sie ruhen ohne zweiten Faktor. */
export const SENSITIVE_ACTIONS = {
  "wellness:view": "wellness", "load:view": "load", "fitness:import": "fitness", "health:record": "health", "health:status": "health",
} as const satisfies Partial<Record<Action, ModuleId>>;
/** M27 (F2): alle Rechte, die ohne zweiten Faktor ruhen: sensible Daten, Adressbuch und Finanzen. Gehört zu `MFA_MODULES`. */
export const MFA_ACTIONS = { ...SENSITIVE_ACTIONS, "member:view": "members", "member:manage": "members", "member:export": "members", "finance:view": "finance", "finance:manage": "finance", "finance:bank": "finance" } as const satisfies Partial<Record<Action, ModuleId>>;
const NEEDS_MFA: ReadonlySet<Action> = new Set(Object.keys(MFA_ACTIONS) as Action[]);

/** Ein Rechtebündel mit Geltungsbereich: `teamId` null = ganzer Verein. */
export interface Bundle {
  teamId: string | null;
  actions: ReadonlySet<Action>;
}

/**
 * M11: Alle Rechtebündel des Nutzers aus einer Quelle: Vereinsrollen, Trainerstab und Gruppen.
 * `can()` (über roleGrants) und `visibleTeamIds` lesen nur hieraus; eine neue Rechtequelle ist eine Stelle hier.
 */
export function grantsOf(actor: ActorContext): Bundle[] {
  // #324: Ohne zweiten Faktor ruht die Admin-Rolle ganz (sonst gäbe sich ein übernommenes Konto die Rechte einfach selbst).
  const roles = clubRolesOf(actor).filter((r) => !actor.mfaMissing || r !== "admin");
  const allowed = (actions: Iterable<Action>) => new Set([...actions].filter((x) => !actor.mfaMissing || !NEEDS_MFA.has(x)));
  const out: Bundle[] = roles.map((r) => ({ teamId: null, actions: allowed(ROLE_PERMISSIONS[r].actions) }));
  for (const s of actor.staff) out.push({ teamId: s.teamId, actions: allowed(ROLE_PERMISSIONS[s.role].actions) });
  // Zweite Sicherung: nur vergebbare Aktionen, auch wenn der Kontext von Hand gebaut wurde.
  for (const g of actor.groupGrants) out.push({ teamId: g.teamId, actions: allowed([...g.actions].filter((a) => GRANTABLE.has(a))) });
  return out;
}

/**
 * #324: Braucht die Person hier den zweiten Faktor? Ja, sobald ein Bereich aus `MFA_MODULES` an ist, für Admins und für alle, die mit
 * ihren Rechten an Daten eines solchen eingeschalteten Bereichs kommen. Unabhängig davon, ob er schon eingerichtet ist.
 */
export function mfaRequired(actor: ActorContext): boolean {
  if (!MFA_MODULES.some((m) => actor.modules.has(m))) return false;
  if (actor.clubRoles.includes("admin")) return true;
  const full = grantsOf({ ...actor, mfaMissing: false });
  return Object.entries(MFA_ACTIONS).some(([x, m]) => actor.modules.has(m) && full.some((b) => b.actions.has(x as Action)))
    // Vitalwerte hängen an `test:manage` mit Teambezug (vitals.controller.ts).
    || (actor.modules.has("vital") && full.some((b) => b.teamId !== null && b.actions.has("test:manage")));
}

/** Teams, in denen der Nutzer `action` über ein Bündel hat. "all" = ein Vereinsbündel hat sie. */
export function teamsWithAction(actor: ActorContext, action: Action): Set<string> | "all" {
  const bundles = grantsOf(actor).filter((b) => b.actions.has(action));
  if (bundles.some((b) => b.teamId === null)) return "all";
  return new Set(bundles.map((b) => b.teamId!));
}

/**
 * Hat die Person irgendeinen Bezug zum Verein (Rolle, Trainerstab, Kind, eigener Spieler, laufende Gruppe, Mitgliedschaft)?
 * Eine Quelle für Kalender-Abo und ähnliche „gehört dazu“-Prüfungen.
 */
export function hasClubRelation(actor: ActorContext): boolean {
  return actor.clubRoles.length > 0 || actor.staff.length > 0 || actor.children.length > 0 || actor.ownPlayer !== null || actor.groupIds.length > 0 || actor.memberEntryIds.length > 0;
}

/** Hat der Nutzer ein Bündel, das diese Aktion für diese Ressource erlaubt? */
function roleGrants(actor: ActorContext, action: Action, r: Resource): boolean {
  const bundles = grantsOf(actor).filter((b) => b.actions.has(action));
  if (bundles.some((b) => b.teamId === null)) return true;
  const teams = teamsOf(action, r);
  if (teams.length === 0) return false;
  return bundles.some((b) => teams.includes(b.teamId!));
}

/** Sonderregeln, die keine Rolle sind: Spieler selbst und Eltern (Verknüpfung, Flags, Altersgrenze, Opt-in, Team zum Terminbeginn). */
function selfOrParentMay(actor: ActorContext, action: Action, r: Resource, now: Date): boolean {
  switch (action) {
    case "team:view":
    case "event:view": {
      const v = visibleTeamIds(actor, now);
      return v === "all" || v.has((r as { teamId: string }).teamId);
    }

    case "player:view":
    case "pass:view":
    case "availability:view":
    case "availability:create":
    case "profile:self": {
      if (r.type !== "player") return false;
      if (actor.ownPlayer?.playerId === r.playerId) return true;
      // availability:create, profile:self: wer für das Kind zusagen darf, pflegt auch seine Angaben.
      const flag = action === "player:view" || action === "pass:view" ? "canViewSchedule" : action === "availability:view" ? "canViewInjuryNotice" : "canRsvp";
      return actingLinks(actor, r.playerId, now).some((l) => l[flag]);
    }

    case "rsvp:answer":
    case "carpool:join": {
      // Wer für ein Kind zusagen darf, darf es auch in eine Fahrgemeinschaft eintragen.
      if (r.type !== "rsvp") return false;
      const inTeam = (ms: Membership[]) => teamIdsOf(ms, r.startsAt).includes(r.teamId);
      if (actor.ownPlayer?.playerId === r.playerId) return inTeam(actor.ownPlayer.memberships);
      return actingLinks(actor, r.playerId, now).some((l) => l.canRsvp && inTeam(l.memberships));
    }

    case "contacts:view":
      // Spieler im Team bzw. Eltern, die die Termine eines Kinds im Team sehen dürfen (Stand jetzt).
      return "teamId" in r && r.teamId !== undefined && belongsToTeamAt(actor, r.teamId, now, now, "canViewSchedule");

    case "helper:view":
    case "helper:signup":
      return r.type === "event" && belongsToTeamAt(actor, r.teamId, r.startsAt ?? now, now, "canViewHelperTasks");

    case "carpool:offer":
      return r.type === "event" && belongsToTeamAt(actor, r.teamId, r.startsAt ?? now, now, "canViewSchedule");

    case "parent_access:decide":
      // Nur die betroffene Person selbst: weder Eltern (sie würden über ihren eigenen Zugriff entscheiden) noch Admin oder Trainer.
      return r.type === "player" && actor.ownPlayer?.playerId === r.playerId;

    case "calendar:subscribe":
      // Jede Person, nur das eigene Abo; was es zeigt, entscheidet visibleTeamIds bei jedem Abruf.
      return true;

    case "org:view":
      // Jede Person mit Bezug zum Verein; welche Gruppen sie sieht, regelt die Sichtbarkeit je Gruppe (organigramm.controller).
      return hasClubRelation(actor);

    case "privacy:export":
    case "privacy:request":
    case "consent:answer": {
      // Betroffene Person (bzw. Eltern mit Stellvertretung). Trainer und Kaderverantwortliche sind keine betroffene Person.
      if (r.type !== "player") return false;
      if (actor.ownPlayer?.playerId === r.playerId) return true;
      return actingLinks(actor, r.playerId, now).length > 0;
    }

    case "career:edit":
      // Die Familie, oder der Verein für sie: gleiche Personen, die auch die Stammdaten des Spielers pflegen.
      return r.type === "player" && (actor.ownPlayer?.playerId === r.playerId || actingLinks(actor, r.playerId, now).length > 0
        || roleGrants(actor, "player:manage", { type: "club", clubId: r.clubId }));

    default:
      return false;
  }
}

/**
 * Die einzige Prüfstelle. Reihenfolge: Vereinsgrenze, passende Ressource, Rolle aus dem Katalog,
 * danach Sonderregeln für Spieler und Eltern.
 */
export function can(actor: ActorContext, action: Action, resource: Resource, now: Date): boolean {
  if (resource.clubId !== actor.clubId) return false;
  if (!resourceFits(action, resource)) return false;
  if (roleGrants(actor, action, resource)) return true;
  return selfOrParentMay(actor, action, resource, now);
}

/** M14: Teilgruppen, in denen der eigene Spieler oder ein Kind ist, dessen Plan die Person sehen darf (wie `visibleTeamIds`). */
export function subgroupsSeen(actor: ActorContext, now: Date): Set<string> {
  const players = schedulePlayerIds(actor, now);
  return new Set((actor.playerSubgroups ?? []).filter((x) => players.has(x.playerId)).map((x) => x.subgroupId));
}

/** M14: Spieler, über die die Person Termine sieht (Kinder mit Sicht auf den Plan, eigener Spieler); gleiche Regel wie `visibleTeamIds`. */
export function schedulePlayerIds(actor: ActorContext, now: Date): Set<string> {
  const players = new Set<string>();
  for (const c of actor.children) if (parentMayAct(actor, c, now) && c.canViewSchedule) players.add(c.playerId);
  if (actor.ownPlayer) players.add(actor.ownPlayer.playerId);
  return players;
}

/** M14: Teams, die die Person über ein Rechtebündel sieht; "all" bei Vereinsrecht. */
export function bundleTeamIds(actor: ActorContext): Set<string> | "all" {
  const bundles = grantsOf(actor).filter((b) => b.actions.has("team:view"));
  if (bundles.some((b) => b.teamId === null)) return "all";
  return new Set(bundles.map((b) => b.teamId!));
}

/** M14: Sieht die Person das Team über ein Rechtebündel (Trainerstab, Gruppe, Admin), nicht nur über Kind oder eigenen Spieler? */
export function teamBundleSees(actor: ActorContext, teamId: string): boolean {
  return grantsOf(actor).some((b) => b.actions.has("team:view") && (b.teamId === null || b.teamId === teamId));
}

/** M12: Ziel einer Mitteilung. `club`: ganzer Verein. */
export type AnnouncementTarget = { teamId: string } | { groupId: string } | { club: true } | { subgroupId: string; subgroupTeamId: string };

/**
 * M12: Darf die Person eine Mitteilung mit diesen Zielen lesen? Eine Quelle der Regel; die SQL-Liste in der API
 * (`announcement-access.ts`) bildet sie nach, ein Test vergleicht beide. Sicht beim Öffnen, nicht beim Senden:
 * Team wie Termine (`visibleTeamIds`), Gruppe = laufende Mitgliedschaft, Verein = irgendein Bezug. Absender sieht immer.
 */
export function canReadAnnouncement(actor: ActorContext, targets: readonly AnnouncementTarget[], authorId: string | null, now: Date): boolean {
  if (authorId !== null && authorId === actor.userId) return true;
  const teams = visibleTeamIds(actor, now);
  return targets.some((t) => {
    // M14: Teilgruppe: Mitglieder (Spieler selbst, Eltern, die den Plan sehen) und wer im Team Termine sieht, ohne nur über ein Kind dabei zu sein.
    if ("subgroupId" in t) return subgroupsSeen(actor, now).has(t.subgroupId) || teamBundleSees(actor, t.subgroupTeamId);
    if ("teamId" in t) return teams === "all" || teams.has(t.teamId);
    if ("groupId" in t) return actor.groupIds.includes(t.groupId);
    return hasClubRelation(actor);
  });
}

/**
 * M12: Darf die Person an diese Gruppe senden? Admin bzw. Vereinsrecht `announcement:send` (an alle Gruppen),
 * Teamrecht für eine Gruppe dieses Teams, oder Mitglied der Gruppe, wenn diese Gruppe selbst das Recht hat.
 */
export function canSendToGroup(actor: ActorContext, group: { id: string; teamId: string | null }, now: Date): boolean {
  if (can(actor, "announcement:send", { type: "club", clubId: actor.clubId }, now)) return true;
  if (group.teamId && can(actor, "announcement:send", { type: "team", clubId: actor.clubId, teamId: group.teamId }, now)) return true;
  return actor.groupGrants.some((g) => g.groupId === group.id && g.actions.has("announcement:send"));
}

/**
 * M12: Darf die Person bei einer Team-Abstimmung für diesen Spieler stimmen? Nur der Spieler selbst oder Eltern mit
 * Stellvertretung und Zusagerecht (wie bei Zusagen), und der Spieler ist jetzt in einem der Ziel-Teams.
 * Trainerstab stimmt bewusst nicht für Spieler ab (anders als bei Zusagen).
 */
export function mayVoteForPlayer(actor: ActorContext, playerId: string, playerTeamIdsNow: readonly string[], targetTeamIds: readonly string[], now: Date): boolean {
  if (!playerTeamIdsNow.some((t) => targetTeamIds.includes(t))) return false;
  if (actor.ownPlayer?.playerId === playerId) return true;
  return actingLinks(actor, playerId, now).some((l) => l.canRsvp);
}

/**
 * v0.9.0 Teil D: Darf die Person für diesen Spieler einen Fragebogen beantworten? Der Spieler selbst oder Eltern mit
 * Stellvertretung und Zusagerecht (Regel wie bei Zusagen und Abstimmungen). Ob der Spieler gefragt ist, prüft der Aufrufer.
 */
export function mayAnswerForPlayer(actor: ActorContext, playerId: string, now: Date): boolean {
  if (actor.ownPlayer?.playerId === playerId) return true;
  return actingLinks(actor, playerId, now).some((l) => l.canRsvp);
}
