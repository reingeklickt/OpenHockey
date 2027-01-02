import { sql } from "drizzle-orm";
import type { CareerSection } from "@openhockey/shared";
import {
  bigint, boolean, check, customType, date, foreignKey, integer, numeric, primaryKey, time, jsonb, pgEnum, pgTable, pgView, text, timestamp, uuid, uniqueIndex, index, type AnyPgColumn,
} from "drizzle-orm/pg-core";

import type { FinanceHold, InvoiceRecipient, InvoiceSender, ApplicationData, MemberRequestWanted, ProposalKind, RemoteGame, TargetRow, TaxGroup } from "@openhockey/shared";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const ts = (name: string) => timestamp(name, { withTimezone: true });
/** Binärdaten (M13: Bilder an Übungen). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const clubRoleEnum = pgEnum("club_role", ["admin", "squad_manager", "team_manager"]);
export const staffRoleEnum = pgEnum("staff_role", ["head_coach", "assistant_coach", "team_manager", "caretaker"]);
export const eventTypeEnum = pgEnum("event_type", ["training", "game", "tournament"]);
export const eventStatusEnum = pgEnum("event_status", ["planned", "cancelled"]);
export const rsvpStatusEnum = pgEnum("rsvp_status", ["yes", "no", "maybe"]);
export const notificationStatusEnum = pgEnum("notification_status", ["pending", "sent", "failed"]);
export const transferStatusEnum = pgEnum("transfer_status", ["requested", "approved", "rejected"]);
/** M10: Position im Eishockey. Bewusst grob (Nachwuchs); feinere Positionen später per Migration. */
export const playerPositionEnum = pgEnum("player_position", ["goalie", "defense", "forward"]);
/** M10: Schusshand (bei Torhütern die Fanghand). */
export const shootsEnum = pgEnum("shoots", ["left", "right"]);
/** M10: Leihe. `in`: Spieler eines anderen Vereins spielt bei uns; `out`: unser Spieler spielt bei einem anderen Verein. */
export const loanDirectionEnum = pgEnum("loan_direction", ["in", "out"]);
/** M10: Art der Halle bzw. Fläche. */
/** M14: Art der Teamzugehörigkeit. Höchstens ein laufendes Stammteam je Spieler (Ausschlusszwang, Migration 0026). */
export const membershipKindEnum = pgEnum("membership_kind", ["primary", "secondary", "guest"]);
/** M14: Zu welchen Terminen des Teams der Spieler eingeladen ist: alle oder nur, wenn nominiert. */
export const eventsScopeEnum = pgEnum("events_scope", ["all", "nominated"]);
export const venueKindEnum = pgEnum("venue_kind", ["ice", "hall", "other"]);
/** M11: Wer eine Gruppe im Organigramm sieht. `group`: nur Mitglieder und Admins (Standard); `team`: alle mit Bezug zum Team; `club`: alle im Verein. */
export const groupVisibilityEnum = pgEnum("group_visibility", ["group", "team", "club"]);

/** Tabellen users/sessions/accounts/verifications folgen dem Schema von Better Auth. */
export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    locale: text("locale").notNull().default("de"),
    /** Benachrichtigungen per E-Mail (M1). Standard an, jede Person kann abbestellen. */
    notifyEmail: boolean("notify_email").notNull().default(true),
    /** Web Push (M3). Unabhängig von der E-Mail abschaltbar, wirkt erst mit einem Abo. */
    notifyPush: boolean("notify_push").notNull().default(true),
    /** Erinnerungen vor Terminen und Diensten (M5). Standard an; wirkt über Mail- und Push-Schalter. */
    notifyReminders: boolean("notify_reminders").notNull().default(true),
    /**
     * Seit wann das Konto keinen Bezug mehr zu einem Verein hat (Austritt). Der Löschlauf setzt und löscht den Wert
     * (`apps/api/src/retention.ts`); nach ACCOUNT_ARCHIVE_DAYS wird das Konto deaktiviert (anonymisiert).
     */
    archivedAt: ts("archived_at"),
    /** #324: zweiter Faktor eingerichtet und bestätigt. Setzt nur Better Auth bzw. `resetTwoFactor`. */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`)],
);

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  /** Nur Testsysteme (TEST_ROLE_SWITCH): Sitzung der Admin-Person, die in dieses Konto gewechselt ist. Endet sie, endet auch diese. */
  switchedFrom: uuid("switched_from").references((): AnyPgColumn => sessions.id, { onDelete: "cascade" }),
  /**
   * M26: Anmeldung über das Vereinskonto. Gilt nur im Verein dieser Verknüpfung und endet fest mit `office_expires_at`, auch wenn
   * Better Auth `expires_at` bei Benutzung verschiebt. Beide leer: Anmeldung mit Passwort. Fällt die Verknüpfung weg, endet die Sitzung.
   */
  officeIdentityId: uuid("office_identity_id").references((): AnyPgColumn => officeIdentities.id, { onDelete: "cascade" }),
  officeExpiresAt: ts("office_expires_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  index("sessions_switched_from_idx").on(t.switchedFrom),
  index("sessions_office_identity_idx").on(t.officeIdentityId),
  check("sessions_office_complete", sql`(${t.officeIdentityId} IS NULL) = (${t.officeExpiresAt} IS NULL)`),
]);

export const accounts = pgTable("accounts", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const verifications = pgTable("verifications", {
  id: id(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * #324: zweiter Faktor je Konto (Better-Auth-Plugin `twoFactor`, Feldnamen gibt das Plugin vor). Geheimnis und Wiederherstellungscodes
 * liegen verschlüsselt mit APP_SECRET. `verified` false = begonnen, aber noch nicht mit einem Code bestätigt.
 */
export const twoFactors = pgTable("two_factors", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  verified: boolean("verified").notNull().default(false),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const clubs = pgTable("clubs", {
  id: id(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Europe/Berlin"),
});

export const clubSettings = pgTable("club_settings", {
  clubId: uuid("club_id").primaryKey().references(() => clubs.id, { onDelete: "cascade" }),
  parentProxyAgeLimit: integer("parent_proxy_age_limit").notNull().default(16),
  /** Veraltet (M23): nie benutzt, ersetzt durch `connections`. Fällt eine Version später weg, damit der Rückweg auf 0.12 offen bleibt. */
  hockeydataApiKeyEncrypted: text("hockeydata_api_key_encrypted"),
  hockeydataEnabled: boolean("hockeydata_enabled").notNull().default(false),
  /** Einwilligungstext für Eltern (M4). NULL: keine Einwilligung abgefragt. Version steigt bei jeder Änderung. */
  consentText: text("consent_text"),
  consentVersion: integer("consent_version").notNull().default(0),
  /** Vorlauf der Erinnerungen in Stunden (M5). 0 = diese Erinnerung ist aus. */
  reminderRsvpHours: integer("reminder_rsvp_hours").notNull().default(48),
  reminderHelperHours: integer("reminder_helper_hours").notNull().default(24),
  reminderOpenHours: integer("reminder_open_hours").notNull().default(72),
  /** Vereinsfarbe (M9), `#RRGGBB`. NULL = Standardfarbe aus DESIGN.md. Nur geprüfte Hexwerte (clubAppearanceSchema). */
  color: text("color"),
  /** Akzentfarben (31.12.), `#RRGGBB`, höchstens zwei, Reihenfolge zählt. Nur Schmuck: nie Text darauf, nie klickbar. */
  accentColors: text("accent_colors").array().notNull().default(sql`'{}'::text[]`),
  /** M10: Größe und Gewicht erfassen. Standard aus (bei Kindern heikel); Ausschalten löscht vorhandene Werte. */
  bodyMetricsEnabled: boolean("body_metrics_enabled").notNull().default(false),
  /** M10: Felder, die Spieler (bzw. Eltern mit Stellvertretung) selbst pflegen dürfen. Teilmenge von SELF_EDIT_FIELDS. */
  selfEditFields: text("self_edit_fields").array().notNull().default(sql`'{}'::text[]`),
  /** M10: Ehemalige gelten nach so vielen Monaten ohne Team als „zur Löschung fällig“ (nur Hinweis, nichts automatisch). NULL = aus. */
  formerReviewMonths: integer("former_review_months"),
  /** M24: Seit wann die Frist so gilt. Wer da schon fällig war oder es in 30 Tagen wurde, bekommt keine Erinnerung von selbst. */
  formerReviewSetAt: ts("former_review_set_at").defaultNow().notNull(),
  /** v0.9.0 Teil E: Wellness und Belastung auch für Minderjährige (mit Einwilligung der Eltern). Standard aus. */
  wellnessMinors: boolean("wellness_minors").notNull().default(false),
  /** M21 Teil A: Alter für Richtwerte nach Jahrgang (`class`) oder am Testtag (`day`). */
  testAgeBasis: text("test_age_basis").notNull().default("class"),
  /** M21 Teil A: eigenes Raster der Altersklassen (Name, Alter von–bis); null = Standardraster. */
  ageClasses: jsonb("age_classes").$type<{ name: string; ageFrom: number; ageTo: number }[] | null>(),
  /** v0.9.0 Teil K: Speicher für Videos in GB und Löschfrist in Monaten nach dem Hochladen. */
  videoQuotaGb: integer("video_quota_gb").notNull().default(50),
  videoRetentionMonths: integer("video_retention_months").notNull().default(6),
  /** #55: automatische Erkennung erlaubt (nur wirksam, wenn der Betreiber einen Analyse-Dienst eingerichtet hat). */
  videoAnalysis: boolean("video_analysis").notNull().default(false),
});

/** Vereinslogo (31.12.), beim Hochladen verkleinert, als WebP ohne Metadaten. Eigene Tabelle, damit Einstellungen ohne Bilddaten laden. */
export const clubLogos = pgTable("club_logos", {
  clubId: uuid("club_id").primaryKey().references(() => clubs.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  bytes: bytea("bytes").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const clubRoles = pgTable(
  "club_roles",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    role: clubRoleEnum("role").notNull(),
  },
  (t) => [uniqueIndex("club_roles_uq").on(t.userId, t.clubId, t.role)],
);

/** Keine Überschneidung je Verein und Ende nach Beginn: Ausschlusszwang und CHECK in Migration 0006. */
export const seasons = pgTable("seasons", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  /** Wechselfrist des Vereins für diese Saison (Tage inklusive, beide oder keiner; Regel per CHECK in Migration 0047). Kein mitgelieferter Wert. */
  transferFrom: date("transfer_from"),
  transferTo: date("transfer_to"),
},
  // Name je Verein eindeutig (ohne Groß-/Kleinschreibung und Leerzeichen am Rand), sonst verwechselt man Saisons im Saisonwechsel und in Filtern.
  (t) => [
    uniqueIndex("seasons_club_name_uq").on(t.clubId, sql`lower(trim(${t.name}))`),
    /** M15: Ziel für zusammengesetzte Fremdschlüssel (Wettbewerb nur in einer Saison desselben Vereins). */
    uniqueIndex("seasons_id_club_uq").on(t.id, t.clubId),
  ],
);

/**
 * M14: Bereich des Vereins (z. B. Nachwuchs, Erwachsene, Damen). Gilt über Saisons hinweg, Teams einer Saison hängen daran.
 * Gruppen am Bereich geben ihre Rechte für alle Teams des Bereichs (Auflösung im Lader). Name je Verein eindeutig (Migration 0025).
 */
export const areas = pgTable(
  "areas",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    /** M27: Nummer des Fachverbands für die Bestandsmeldung (Modul „Mitglieder und Adressen“). */
    federationCode: text("federation_code"),
    /** Archivierte Bereiche bleiben an Teams und Gruppen stehen, neue Zuordnungen sind nicht mehr möglich. */
    archivedAt: ts("archived_at"),
  },
  (t) => [index("areas_club_idx").on(t.clubId), uniqueIndex("areas_id_club_uq").on(t.id, t.clubId)],
);

/** Teams werden nie gelöscht (Termine hängen per Cascade daran), nur archiviert. */
export const teams = pgTable(
  "teams",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id").notNull().references(() => seasons.id),
    name: text("name").notNull(),
    ageGroup: text("age_group").notNull(),
    /** Ab diesem Zeitpunkt schreibgeschützt (keine neuen Termine, keine Aufnahme). Der Saisonwechsel setzt den Saisonstart. */
    archivedAt: ts("archived_at"),
    /** Vorgängerteam aus der letzten Saison (Saisonwechsel). Unique je Saison: kein doppelter Rollover. */
    previousTeamId: uuid("previous_team_id").references((): AnyPgColumn => teams.id),
    /** M14: Bereich (optional). Zusammengesetzter Fremdschlüssel: Bereich desselben Vereins. */
    areaId: uuid("area_id"),
  },
  (t) => [
    uniqueIndex("teams_season_previous_uq").on(t.seasonId, t.previousTeamId), index("teams_club_idx").on(t.clubId),
    index("teams_area_idx").on(t.areaId),
    foreignKey({ columns: [t.areaId, t.clubId], foreignColumns: [areas.id, areas.clubId], name: "teams_area_club_fk" }),
    // M11: Ziel des zusammengesetzten Fremdschlüssels groups(team_id, club_id): Teamgruppe nur im Verein des Teams.
    uniqueIndex("teams_id_club_uq").on(t.id, t.clubId),
  ],
);

export const players = pgTable(
  "players",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    birthDate: date("birth_date").notNull(),
    /** Eigenes Spielerkonto (M7, ab 14). Ein Konto ist je Verein höchstens ein Spieler. */
    userId: uuid("user_id").references(() => users.id),
    anonymizedAt: ts("anonymized_at"),
    /** M10: sportliche Angaben. Alle optional; Anonymisieren leert sie. Grenzen per CHECK in Migration 0012. */
    position: playerPositionEnum("position"),
    shoots: shootsEnum("shoots"),
    heightCm: integer("height_cm"),
    weightKg: integer("weight_kg"),
    /** M24: letzte Erinnerung der Familie an die Karrieredatei. Zählt nur, wenn sie nach dem letzten Austritt liegt. */
    careerRemindedAt: ts("career_reminded_at"),
  },
  (t) => [
    uniqueIndex("players_club_user_uq").on(t.clubId, t.userId).where(sql`${t.userId} is not null`),
    /** M15: Ziel für zusammengesetzte Fremdschlüssel (Aufstellung, Ereignisse, Messungen nur mit Spielern desselben Vereins). */
    uniqueIndex("players_id_club_uq").on(t.id, t.clubId),
  ],
);

/** M10: Rückennummer je Team (Mitgliedschaften wechseln, die Nummer im Team bleibt). Eindeutig im Team. */
export const playerNumbers = pgTable(
  "player_numbers",
  {
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
  },
  (t) => [uniqueIndex("player_numbers_pk").on(t.teamId, t.playerId), uniqueIndex("player_numbers_team_number_uq").on(t.teamId, t.number)],
);

/** M10: Leihspieler mit Zeitraum und anderem Verein. Keine Überschneidung je Spieler (Ausschlusszwang in Migration 0014). */
export const playerLoans = pgTable(
  "player_loans",
  {
    id: id(),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    direction: loanDirectionEnum("direction").notNull(),
    otherClub: text("other_club").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("player_loans_player_idx").on(t.playerId)],
);

/**
 * Vereinswechsel: Zugang von oder Abgang zu einem anderen Verein, mit Tag des Wechsels. Nur der Nachweis; Kader und Austritt laufen
 * weiter über `team_memberships`. (Teamwechsel im eigenen Verein: `transfer_requests`.)
 */
export const playerClubTransfers = pgTable(
  "player_club_transfers",
  {
    id: id(),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    direction: loanDirectionEnum("direction").notNull(),
    otherClub: text("other_club").notNull(),
    transferredOn: date("transferred_on").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("player_club_transfers_uq").on(t.playerId, t.direction, t.transferredOn)],
);

/**
 * M23 Teil A: Spielerpass eines Verbands. Die Nummer ist Text (führende Nullen), eine Verlängerung ändert die Gültigkeit in derselben
 * Zeile. Der Stand (gültig, läuft ab, abgelaufen) wird gerechnet (`passStatus`), nicht gespeichert. Keine Verbindung zu einem Anbieter.
 */
export const playerPasses = pgTable(
  "player_passes",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    association: text("association").notNull(),
    number: text("number").notNull(),
    validFrom: date("valid_from"),
    /** null = unbefristet. */
    validTo: date("valid_to"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("player_passes_club_number_uq").on(t.clubId, sql`lower(${t.association})`, sql`lower(${t.number})`),
    index("player_passes_player_idx").on(t.playerId),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "player_passes_player_club_fk" }).onDelete("cascade"),
    check("player_passes_range_ck", sql`${t.validTo} >= ${t.validFrom}`),
  ],
);

/**
 * M24: Station bei einem anderen Verein oder Erfolg eines Spielers, von Hand eingetragen. Stationen im eigenen Verein stehen in
 * `team_memberships`. `season` ist Text: Saisons anderer Vereine gibt es hier nicht.
 */
export const careerEntries = pgTable(
  "career_entries",
  {
    id: id(),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["station", "honour"] }).notNull(),
    /** Pflicht bei Erfolgen. */
    title: text("title"),
    /** Pflicht bei Stationen; bei Erfolgen leer = dieser Verein. */
    clubName: text("club_name"),
    team: text("team"),
    season: text("season"),
    /** Wer es eingetragen hat: Angaben der Familie sind nicht vom Verein geprüft. */
    enteredBy: text("entered_by", { enum: ["family", "club"] }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("career_entries_player_idx").on(t.playerId),
    check("career_entries_kind_ck", sql`(${t.kind} = 'station' AND ${t.clubName} IS NOT NULL AND ${t.title} IS NULL) OR (${t.kind} = 'honour' AND ${t.title} IS NOT NULL)`),
    check("career_entries_by_ck", sql`${t.enteredBy} IN ('family', 'club')`),
  ],
);

/**
 * M24: Abschnitt eines früheren Vereins aus einer Karrieredatei (docs/Karrieredatei.md). Wird als Ganzes geschrieben, gezeigt und weitergegeben,
 * nie mit eigenen Werten verrechnet. Entfernt wird über `id`: `section_id` ist nach erneutem Einlesen dieselbe.
 */
export const careerSections = pgTable(
  "career_sections",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    /** Kennung aus der Datei, Text: zeigt auf nichts in dieser Datenbank. */
    sectionId: text("section_id").notNull(),
    clubName: text("club_name").notNull(),
    content: jsonb("content").$type<CareerSection>().notNull(),
    /** Stand laut Datei. */
    updatedOnSource: ts("updated_on_source").notNull(),
    importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
    importedAt: ts("imported_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("career_sections_player_section_uq").on(t.playerId, t.sectionId),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "career_sections_player_club_fk" }).onDelete("cascade"),
  ],
);

/** M7: Vorlauf-Mail an die Eltern vor dem Stichtag der Altersgrenze, genau einmal je Spieler und Stichtag. */
export const ageLimitNotices = pgTable(
  "age_limit_notices",
  {
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    limitDate: date("limit_date").notNull(),
    sentAt: ts("sent_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("age_limit_notices_uq").on(t.playerId, t.limitDate)],
);

/** Keine Überschneidung pro (Spieler, Team): Exclusion Constraint in Migration 0001. */
export const teamMemberships = pgTable(
  "team_memberships",
  {
    id: id(),
    playerId: uuid("player_id").notNull().references(() => players.id),
    teamId: uuid("team_id").notNull().references(() => teams.id),
    roleInTeam: text("role_in_team").notNull().default("player"),
    validFrom: ts("valid_from").notNull(),
    validTo: ts("valid_to"),
    /** M14: Stammteam, Zweitteam oder Gast. */
    kind: membershipKindEnum("kind").notNull().default("primary"),
    /** M14: Position in diesem Team; leer = Position am Spieler (M10). */
    position: playerPositionEnum("position"),
    /** M14: alle Termine oder nur nominierte (Regel „eingeladen“ in events.ts). */
    eventsScope: eventsScopeEnum("events_scope").notNull().default("all"),
  },
  (t) => [index("team_memberships_player_idx").on(t.playerId), index("team_memberships_team_idx").on(t.teamId)],
);

/** M14: Benannte Teilgruppe eines Teams (z. B. Torhüter). Gehört zu einem Team einer Saison. */
export const teamSubgroups = pgTable(
  "team_subgroups",
  {
    id: id(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("team_subgroups_team_idx").on(t.teamId),
    uniqueIndex("team_subgroups_id_team_uq").on(t.id, t.teamId),
    uniqueIndex("team_subgroups_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "team_subgroups_team_club_fk" }).onDelete("cascade"),
  ],
);

export const teamSubgroupMembers = pgTable(
  "team_subgroup_members",
  {
    subgroupId: uuid("subgroup_id").notNull().references(() => teamSubgroups.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.subgroupId, t.playerId] }), index("team_subgroup_members_player_idx").on(t.playerId)],
);

/**
 * Trainerstab je Team. M14: mit Zeitraum; Rechte gibt nur ein laufender Eintrag (`activeStaff`). Beenden setzt `valid_to`,
 * die Historie bleibt. Keine überlappenden Zeiträume derselben Person in derselben Funktion im selben Team (Ausschlusszwang, Migration 0025).
 */
export const staffAssignments = pgTable(
  "staff_assignments",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    role: staffRoleEnum("role").notNull(),
    /** M10: Funktion im Team als Freitext, z. B. „Torwarttrainer“. Sichtbar für das Team. */
    title: text("title"),
    validFrom: ts("valid_from").notNull().defaultNow(),
    validTo: ts("valid_to"),
  },
  (t) => [index("staff_user_idx").on(t.userId), index("staff_team_idx").on(t.teamId)],
);

export const parentPlayerLinks = pgTable(
  "parent_player_links",
  {
    id: id(),
    parentUserId: uuid("parent_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id),
    relation: text("relation").notNull().default("parent"),
    canViewSchedule: boolean("can_view_schedule").notNull().default(true),
    canRsvp: boolean("can_rsvp").notNull().default(true),
    canViewHelperTasks: boolean("can_view_helper_tasks").notNull().default(true),
    canViewInjuryNotice: boolean("can_view_injury_notice").notNull().default(true),
    playerOptIn: boolean("player_opt_in").notNull().default(false),
    validFrom: ts("valid_from").notNull().defaultNow(),
    validTo: ts("valid_to"),
  },
  (t) => [index("ppl_parent_idx").on(t.parentUserId)],
);

export const consents = pgTable(
  "consents",
  {
  id: id(),
  playerId: uuid("player_id").notNull().references(() => players.id),
  guardianUserId: uuid("guardian_user_id").references(() => users.id),
  purpose: text("purpose").notNull(),
  /** Version des Einwilligungstexts (club_settings.consent_version), dem zugestimmt wurde. */
  textVersion: integer("text_version"),
  grantedAt: ts("granted_at").notNull(),
  revokedAt: ts("revoked_at"),
  },
  (t) => [index("consents_player_idx").on(t.playerId)],
);

export const transferRequests = pgTable("transfer_requests", {
  id: id(),
  playerId: uuid("player_id").notNull().references(() => players.id),
  fromTeamId: uuid("from_team_id").notNull().references(() => teams.id),
  toTeamId: uuid("to_team_id").notNull().references(() => teams.id),
  requestedBy: uuid("requested_by").notNull().references(() => users.id),
  status: transferStatusEnum("status").notNull().default("requested"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: ts("decided_at"),
  note: text("note"),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** Ab wann der Wechsel gilt (Entscheidung setzt es, Standard: jetzt). */
  effectiveAt: ts("effective_at"),
});

/**
 * M22: Externer Partner des Vereins (Physiopraxis, Hallenbetreiber, Kooperationsverein). `kind` ist Text mit Vorschlägen
 * (`PARTNER_KINDS`), eigene Arten sind erlaubt. Gibt selbst keine Rechte: Zugang läuft nur über Gruppen (`groups.partner_id`).
 * Beendet ab Beginn des Tages `ends_on`; Löschfrist 12 Monate danach (`retention.ts`).
 */
export const partners = pgTable(
  "partners",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    description: text("description"),
    website: text("website"),
    address: text("address"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    visibility: text("visibility", { enum: ["managers", "club"] }).notNull().default("managers"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("partners_club_name_uq").on(t.clubId, sql`lower(${t.name})`),
    uniqueIndex("partners_id_club_uq").on(t.id, t.clubId),
    index("partners_club_kind_idx").on(t.clubId, t.kind),
    check("partners_range_ck", sql`${t.endsOn} >= ${t.startsOn}`),
    check("partners_visibility_ck", sql`${t.visibility} IN ('managers', 'club')`),
  ],
);

/** M22: Ansprechperson eines Partners, meist ohne Konto. `user_id` nur, wenn die Person auch in OpenHockey arbeitet. */
export const partnerContacts = pgTable(
  "partner_contacts",
  {
    id: id(),
    partnerId: uuid("partner_id").notNull(),
    clubId: uuid("club_id").notNull(),
    name: text("name").notNull(),
    role: text("role"),
    phone: text("phone"),
    email: text("email"),
    note: text("note"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    sort: integer("sort").notNull().default(0),
    endsOn: date("ends_on"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("partner_contacts_partner_idx").on(t.partnerId),
    index("partner_contacts_user_idx").on(t.userId),
    foreignKey({ columns: [t.partnerId, t.clubId], foreignColumns: [partners.id, partners.clubId], name: "partner_contacts_partner_club_fk" }).onDelete("cascade"),
  ],
);

/** M22: Absprache mit einem Partner als Text mit Ablageort des Originals (D1, Nico 22.12.: keine Dateien; bewusst keine Beträge). */
export const partnerAgreements = pgTable(
  "partner_agreements",
  {
    id: id(),
    partnerId: uuid("partner_id").notNull(),
    clubId: uuid("club_id").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    content: text("content"),
    filedAt: text("filed_at"),
    status: text("status", { enum: ["draft", "active", "ended"] }).notNull().default("active"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("partner_agreements_partner_idx").on(t.partnerId),
    check("partner_agreements_range_ck", sql`${t.validTo} >= ${t.validFrom}`),
    check("partner_agreements_status_ck", sql`${t.status} IN ('draft', 'active', 'ended')`),
    foreignKey({ columns: [t.partnerId, t.clubId], foreignColumns: [partners.id, partners.clubId], name: "partner_agreements_partner_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * M10: Hallen und Eisflächen des Vereins als Ressource. Archivierte Hallen bleiben an alten Terminen stehen,
 * neue Termine können sie nicht wählen. Keine Personendaten.
 */
export const venues = pgTable(
  "venues",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: venueKindEnum("kind").notNull().default("ice"),
    address: text("address"),
    /** M22: Betreiber der Halle. Partner gelöscht: Halle bleibt (SET NULL nur für partner_id, Migration 0055). */
    partnerId: uuid("partner_id"),
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("venues_club_name_uq").on(t.clubId, sql`lower(${t.name})`),
    index("venues_partner_idx").on(t.partnerId),
    foreignKey({ columns: [t.partnerId, t.clubId], foreignColumns: [partners.id, partners.clubId], name: "venues_partner_club_fk" }).onDelete("set null"),
  ],
);

/**
 * M10 Teil E: Eiszeit-Kontingente. Fester wöchentlicher Block in einer Halle (Wochentag, Uhrzeit in Vereinszeit, gültig von/bis),
 * einem Team zugeteilt. Termine des Teams außerhalb seiner Blöcke in dieser Halle bekommen eine Warnung (keine Sperre).
 */
export const iceSlots = pgTable(
  "ice_slots",
  {
    id: id(),
    venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    /** ISO-Wochentag: 1 = Montag … 7 = Sonntag. */
    weekday: integer("weekday").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ice_slots_venue_idx").on(t.venueId, t.weekday), index("ice_slots_team_idx").on(t.teamId)],
);

export const events = pgTable(
  "events",
  {
    id: id(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    type: eventTypeEnum("type").notNull(),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    location: text("location").notNull(),
    /** M10: optionale Halle; `location` bleibt Freitext (Standard: Hallenname) für Mails, Push und Kalender-Abo. */
    venueId: uuid("venue_id").references(() => venues.id),
    status: eventStatusEnum("status").notNull().default("planned"),
    note: text("note"),
    /** Gemeinsame Kennung aller Termine einer Serie (beim Anlegen aufgelöst, kein RRULE). */
    seriesId: uuid("series_id"),
    /** M14: Termin nur für eine Teilgruppe des Teams (eingeladen sind deren Mitglieder plus Nominierte). */
    subgroupId: uuid("subgroup_id"),
    /** Eingeladen sind nur die zu diesem Termin nominierten Spieler (z. B. Kader für ein Spiel oder Turnier). Nie zusammen mit einer Teilgruppe. */
    nominatedOnly: boolean("nominated_only").notNull().default(false),
    /** M13: Zahlen der bestätigten Anwesenheit. Bleiben, wenn die Namen nach 24 Monaten gelöscht sind (D3, Nico 16.12.). */
    attendancePresent: integer("attendance_present"),
    attendanceTotal: integer("attendance_total"),
    createdBy: uuid("created_by").references(() => users.id),
    /** M5: Erinnerung "Zusage fehlt" entfällt bei frisch angelegten Terminen. Alte Zeilen: Zeitpunkt der Migration. */
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("events_team_start_idx").on(t.teamId, t.startsAt),
    index("events_start_status_idx").on(t.startsAt).where(sql`${t.status} = 'planned'`),
    index("events_venue_start_idx").on(t.venueId, t.startsAt).where(sql`${t.venueId} IS NOT NULL`),
    foreignKey({ columns: [t.subgroupId, t.teamId], foreignColumns: [teamSubgroups.id, teamSubgroups.teamId], name: "events_subgroup_team_fk" }).onDelete("set null"),
    /** M15: Ziel für games(event_id, team_id): ein Spiel gehört zum Team seines Termins. */
    uniqueIndex("events_id_team_uq").on(t.id, t.teamId),
  ],
);

/** M14: Nominierung eines Spielers zu einem Termin (lädt Zweitteam/Gast mit „nur nominiert“ ein). */
export const eventNominations = pgTable(
  "event_nominations",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    nominatedBy: uuid("nominated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.playerId] }), index("event_nominations_player_idx").on(t.playerId)],
);

/**
 * Planer-Protokoll der Erinnerungen (M5): je Termin und Art eine Zeile. Unique sorgt für "genau einmal",
 * auch bei zwei API-Instanzen. `starts_at` ist die Startzeit, zu der zuletzt erinnert wurde (wesentliche Verschiebung = neue Erinnerung).
 * Keine Personendaten; fällt mit dem Termin weg.
 */
export const reminderRuns = pgTable(
  "reminder_runs",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // reminder_rsvp | reminder_helper | reminder_open
    startsAt: ts("starts_at").notNull(),
    sentAt: ts("sent_at").notNull().defaultNow(),
    /** true: bewusst ohne Versand entschieden (z. B. Termin gerade erst angelegt). */
    skipped: boolean("skipped").notNull().default(false),
  },
  (t) => [uniqueIndex("reminder_runs_uq").on(t.eventId, t.kind)],
);

export const rsvps = pgTable(
  "rsvps",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id),
    status: rsvpStatusEnum("status").notNull(),
    answeredByUserId: uuid("answered_by_user_id").notNull().references(() => users.id),
    answeredAt: ts("answered_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rsvps_uq").on(t.eventId, t.playerId)],
);

/** Outbox: Ereignisse werden in derselben Transaktion wie die Änderung eingereiht, ein Worker versendet sie. */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    /** Leer nur bei Mails zum Aufnahmeantrag: Dort steht stattdessen `confirmation_id` (CHECK: genau eines von beiden, F7). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** M27 Teil D: Empfänger ohne Konto. Adresse und Link entstehen erst beim Versand; mit dem Antrag geht auch die Zeile. */
    confirmationId: uuid("confirmation_id").references((): AnyPgColumn => applicationConfirmations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // event_created | event_updated | event_cancelled
    /** Eine Zeile je Kanal, damit ein Fehler im einen Kanal den anderen nicht wiederholt. */
    channel: text("channel").notNull().default("email"), // email | push (CHECK in Migration 0005)
    payload: jsonb("payload").notNull(),
    status: notificationStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    sentAt: ts("sent_at"),
  },
  (t) => [
    index("notifications_due_idx").on(t.status, t.nextAttemptAt),
    index("notifications_confirmation_idx").on(t.confirmationId).where(sql`${t.confirmationId} is not null`),
    check("notifications_recipient_ck", sql`(${t.userId} IS NULL) <> (${t.confirmationId} IS NULL) AND (${t.confirmationId} IS NULL OR ${t.channel} = 'email')`),
  ],
);

/** Web-Push-Abos. Hängen am Konto, nicht am Verein (ein Gerät, mehrere Vereine). `auth_enc` per secretbox verschlüsselt. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    authEnc: text("auth_enc").notNull(),
    deviceLabel: text("device_label").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastSuccessAt: ts("last_success_at"),
    lastError: text("last_error"),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/**
 * Kalender-Abo (M6): ein geheimer Link je Konto und Verein. Der Token liegt nur als SHA-256-Hash vor.
 * Kalender-Apps rufen ohne Anmeldung ab, die Rechte werden bei jedem Abruf neu geprüft.
 */
export const calendarFeeds = pgTable(
  "calendar_feeds",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Höchstens einmal je Stunde geschrieben. Ohne Abruf seit 180 Tagen wird das Abo gelöscht. */
    lastFetchedAt: ts("last_fetched_at"),
  },
  (t) => [uniqueIndex("calendar_feeds_token_uq").on(t.tokenHash), uniqueIndex("calendar_feeds_user_club_uq").on(t.userId, t.clubId)],
);

/**
 * Offene Einladungen für Konten, die schon existieren. Rollen und Kinder werden erst
 * übernommen, wenn die Person die Einladung angemeldet bestätigt. Der Token liegt nur als Hash vor.
 */
export const clubInvitations = pgTable(
  "club_invitations",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    /** E-Mail und Name, wie der Admin sie eingegeben hat (nicht aus dem Konto). */
    email: text("email").notNull(),
    name: text("name").notNull(),
    grants: jsonb("grants").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("club_invitations_token_uq").on(t.tokenHash), index("club_invitations_club_idx").on(t.clubId)],
);

/**
 * M10: Kontaktdaten und Profil einer Person je Verein (Mandantentrennung: pro Verein eigene Freigabe, Austritt löscht die Zeile).
 * Telefon in E.164. Sichtbar im Team nur, was freigegeben ist (Standard: nichts). Lizenzen sehen nur die Person und Admins.
 */
export const personProfiles = pgTable(
  "person_profiles",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    phone: text("phone"),
    sharePhone: boolean("share_phone").notNull().default(false),
    shareEmail: boolean("share_email").notNull().default(false),
    /** M11: freigegebene Angaben auch im Organigramm „Wer ist wer“ zeigen (für alle, die die Gruppe sehen). Eigene Einwilligung, Standard aus. */
    shareInOrg: boolean("share_in_org").notNull().default(false),
    /** Liste { name, validUntil? }; wird immer als Ganzes gelesen und geschrieben (licensesSchema). */
    licenses: jsonb("licenses").notNull().default(sql`'[]'::jsonb`),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("person_profiles_pk").on(t.userId, t.clubId)],
);

export const auditLog = pgTable("audit_log", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id),
  actorId: uuid("actor_id").references(() => users.id),
  action: text("action").notNull(),
  subject: jsonb("subject").notNull(),
  at: ts("at").notNull().defaultNow(),
}, (t) => [
  // Abfragen „letzte Aktion X im Verein“ (Familien erinnern bei jedem Aufruf der Terminseite, Löschanträge, Ablehnungen).
  index("audit_log_club_action_at_idx").on(t.clubId, t.action, t.at),
]);

/** Ausfallmeldung: nur "nicht verfügbar bis ca. Datum", bewusst kein Freitext und keine Art (DSGVO Art. 9). */
export const availabilityNotices = pgTable(
  "availability_notices",
  {
    id: id(),
    playerId: uuid("player_id").notNull().references(() => players.id),
    untilDate: date("until_date").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    clearedAt: ts("cleared_at"),
  },
  // Pro Spieler höchstens eine aktive Meldung (partieller Unique in Migration 0004).
  (t) => [index("availability_player_idx").on(t.playerId)],
);

export const helperTasks = pgTable(
  "helper_tasks",
  {
    id: id(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // frei: Zeitnahme, Strafbank, Kabine, Catering ...
    slots: integer("slots").notNull().default(1),
    note: text("note"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    /** Für die Schonfrist von "Offene Dienste": frisch angelegte Dienste sind natürlich noch offen. */
    createdAt: ts("created_at").notNull().defaultNow(),
    /** M12: Dienst gehört einer Gruppe (z. B. Kampfgericht). Gruppe gelöscht: Dienst ist wieder für alle im Team offen. */
    groupId: uuid("group_id").references((): AnyPgColumn => groups.id, { onDelete: "set null" }),
  },
  (t) => [index("helper_tasks_event_idx").on(t.eventId), index("helper_tasks_group_idx").on(t.groupId).where(sql`${t.groupId} IS NOT NULL`)],
);

export const helperSignups = pgTable(
  "helper_signups",
  {
    taskId: uuid("task_id").notNull().references(() => helperTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Für welches Kind der Elternteil den Dienst übernimmt (NULL: Trainerstab/Admin). Wichtig für die Neuverteilung beim Teamwechsel. */
    forPlayerId: uuid("for_player_id").references(() => players.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** M5 Diensttausch: gesetzt = zur Übernahme angeboten ("sucht Ersatz"). Bis zur Übernahme bleibt die Person zuständig. */
    offeredAt: ts("offered_at"),
  },
  (t) => [uniqueIndex("helper_signups_uq").on(t.taskId, t.userId)],
);

export const carpools = pgTable(
  "carpools",
  {
    id: id(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    driverUserId: uuid("driver_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    seats: integer("seats").notNull(),
    departurePlace: text("departure_place").notNull(),
    departsAt: ts("departs_at").notNull(),
    note: text("note"),
  },
  (t) => [index("carpools_event_idx").on(t.eventId)],
);

export const carpoolRiders = pgTable(
  "carpool_riders",
  {
    carpoolId: uuid("carpool_id").notNull().references(() => carpools.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id),
    requestedBy: uuid("requested_by").notNull().references(() => users.id),
  },
  (t) => [uniqueIndex("carpool_riders_uq").on(t.carpoolId, t.playerId)],
);

/**
 * M11: Modulschalter je Verein. Keine Zeile = Standard aus dem Modulkatalog (`packages/shared/src/modules.ts`).
 * Ausschalten löscht keine Daten. Das Kalender-Abo (früher club_settings.calendar_feeds_enabled) ist hier `calendar_feed`.
 */
export const clubModules = pgTable(
  "club_modules",
  {
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    moduleId: text("module_id").notNull(),
    enabled: boolean("enabled").notNull(),
    changedAt: ts("changed_at").notNull().defaultNow(),
    changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.moduleId] })],
);

/**
 * M11: Gruppe des Vereins (team_id NULL) oder eines Teams. Frei benannt (Vorstand, Jugendleitung, Betreuer U13).
 * Zusammengesetzter Fremdschlüssel: das Team muss zum selben Verein gehören (Mandantentrennung in der Datenbank).
 * Name je Verein bzw. Team eindeutig (ohne Groß/Klein), siehe Migration 0018.
 */
export const groups = pgTable(
  "groups",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id"),
    /** M14: Gruppe eines Bereichs (z. B. Jugendleitung). Höchstens eines von team_id und area_id (CHECK in Migration 0025). */
    areaId: uuid("area_id"),
    /** M22: Gruppe eines externen Partners. Partner gelöscht: Gruppe bleibt (SET NULL nur für partner_id, Migration 0055). */
    partnerId: uuid("partner_id"),
    name: text("name").notNull(),
    description: text("description"),
    visibility: groupVisibilityEnum("visibility").notNull().default("group"),
    sort: integer("sort").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("groups_club_idx").on(t.clubId),
    /** M12: Ziel für zusammengesetzte Fremdschlüssel (Mitteilung an eine Gruppe desselben Vereins). */
    uniqueIndex("groups_id_club_uq").on(t.id, t.clubId),
    index("groups_team_idx").on(t.teamId),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "groups_team_club_fk" }).onDelete("cascade"),
    index("groups_area_idx").on(t.areaId),
    foreignKey({ columns: [t.areaId, t.clubId], foreignColumns: [areas.id, areas.clubId], name: "groups_area_club_fk" }).onDelete("cascade"),
    index("groups_partner_idx").on(t.partnerId),
    foreignKey({ columns: [t.partnerId, t.clubId], foreignColumns: [partners.id, partners.clubId], name: "groups_partner_club_fk" }).onDelete("set null"),
  ],
);

/** M11: Funktion (Amt) in einer Gruppe, z. B. 1. Vorsitz, Kasse, Teammanager. Reihenfolge für die Anzeige. */
export const groupFunctions = pgTable(
  "group_functions",
  {
    id: id(),
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("group_functions_group_idx").on(t.groupId)],
);

/**
 * M11: Mitgliedschaft mit Amtszeit. Beenden setzt valid_to (Historie bleibt), nur laufende geben Rechte.
 * Keine überlappenden Amtszeiten derselben Person in derselben Funktion (Ausschlusszwang in Migration 0018).
 */
export const groupMembers = pgTable(
  "group_members",
  {
    id: id(),
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    functionId: uuid("function_id").references(() => groupFunctions.id, { onDelete: "set null" }),
    validFrom: ts("valid_from").notNull().defaultNow(),
    validTo: ts("valid_to"),
  },
  (t) => [index("group_members_user_idx").on(t.userId), index("group_members_group_idx").on(t.groupId)],
);

/**
 * M11: Rechtebündel. function_id NULL = gilt für alle Mitglieder der Gruppe, sonst nur für Mitglieder mit dieser Funktion.
 * `action` als Text: der Katalog lebt im Code. Nur GRANTABLE_ACTIONS sind erlaubt (geprüft beim Schreiben und beim Laden).
 */
export const groupGrants = pgTable(
  "group_grants",
  {
    id: id(),
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    functionId: uuid("function_id").references(() => groupFunctions.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
  },
  (t) => [index("group_grants_group_idx").on(t.groupId)],
);

/**
 * M12: Mitteilung an Teams, Gruppen oder den ganzen Verein. Wer sie sieht, entscheidet `canReadAnnouncement` beim Öffnen
 * (Ziele, nicht Empfängerliste). Optional mit Abstimmung (`poll_question` gesetzt). Löschfrist 12 Monate (`retention.ts`).
 */
export const announcements = pgTable(
  "announcements",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Gegen Doppelsenden: gleiche Kennung vom selben Absender = dieselbe Mitteilung (Unique in Migration 0022). */
    clientId: uuid("client_id").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    pollQuestion: text("poll_question"),
    pollMulti: boolean("poll_multi").notNull().default(false),
    pollAnonymous: boolean("poll_anonymous").notNull().default(false),
    pollClosesAt: ts("poll_closes_at"),
  },
  (t) => [
    index("announcements_club_created_idx").on(t.clubId, t.createdAt),
    uniqueIndex("announcements_client_uq").on(t.authorUserId, t.clientId),
    uniqueIndex("announcements_id_club_uq").on(t.id, t.clubId),
  ],
);

/** M12: Ziel einer Mitteilung. Beide NULL = ganzer Verein. Team und Gruppe zeigen per zusammengesetztem Schlüssel nur in denselben Verein. */
export const announcementTargets = pgTable(
  "announcement_targets",
  {
    id: id(),
    announcementId: uuid("announcement_id").notNull(),
    clubId: uuid("club_id").notNull(),
    teamId: uuid("team_id"),
    groupId: uuid("group_id"),
    /** M14: Teilgruppe eines Teams als Ziel. */
    subgroupId: uuid("subgroup_id"),
  },
  (t) => [
    index("announcement_targets_subgroup_idx").on(t.subgroupId),
    foreignKey({ columns: [t.subgroupId, t.clubId], foreignColumns: [teamSubgroups.id, teamSubgroups.clubId], name: "announcement_targets_subgroup_club_fk" }).onDelete("cascade"),
    index("announcement_targets_ann_idx").on(t.announcementId),
    index("announcement_targets_team_idx").on(t.teamId),
    index("announcement_targets_group_idx").on(t.groupId),
    foreignKey({ columns: [t.announcementId, t.clubId], foreignColumns: [announcements.id, announcements.clubId], name: "announcement_targets_ann_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "announcement_targets_team_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.groupId, t.clubId], foreignColumns: [groups.id, groups.clubId], name: "announcement_targets_group_club_fk" }).onDelete("cascade"),
  ],
);

/** M12: Wer eine Mitteilung geöffnet hat (für den Absender). Zeilen entstehen erst beim Öffnen. */
export const announcementReads = pgTable(
  "announcement_reads",
  {
    announcementId: uuid("announcement_id").notNull().references(() => announcements.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    readAt: ts("read_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.userId] }), index("announcement_reads_user_idx").on(t.userId)],
);

export const pollOptions = pgTable(
  "poll_options",
  {
    id: id(),
    announcementId: uuid("announcement_id").notNull().references(() => announcements.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    sort: integer("sort").notNull().default(0),
    /** M12: Stimmen anonymer Abstimmungen nur als Zähler (keine Zeile je Stimme, also auch keine Reihenfolge, die etwas verrät). */
    anonymousCount: integer("anonymous_count").notNull().default(0),
  },
  (t) => [index("poll_options_ann_idx").on(t.announcementId)],
);

/**
 * M12: WER abgestimmt hat. `voter_key` = `p:<spieler>` (Team-Abstimmung, Eltern stellvertretend) oder `u:<konto>`.
 * Bei anonymen Abstimmungen die einzige Spur der Person: die Stimme selbst (`poll_votes`) trägt dann keinen Schlüssel.
 */
export const pollBallots = pgTable(
  "poll_ballots",
  {
    announcementId: uuid("announcement_id").notNull().references(() => announcements.id, { onDelete: "cascade" }),
    voterKey: text("voter_key").notNull(),
    answeredByUserId: uuid("answered_by_user_id").references(() => users.id, { onDelete: "set null" }),
    answeredAt: ts("answered_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.voterKey] })],
);

/**
 * M12: WAS gewählt wurde, nur bei offenen Abstimmungen (änderbar bis zur Frist). Anonyme Abstimmungen schreiben hier nie:
 * sie zählen nur `poll_options.anonymous_count` hoch, damit weder Zeile, Zeit noch Reihenfolge eine Zuordnung zu
 * `poll_ballots` erlauben (D1, Nico 16.12.: wirklich anonym).
 */
export const pollVotes = pgTable(
  "poll_votes",
  {
    id: id(),
    optionId: uuid("option_id").notNull().references(() => pollOptions.id, { onDelete: "cascade" }),
    voterKey: text("voter_key").notNull(),
  },
  (t) => [index("poll_votes_option_idx").on(t.optionId)],
);

/** M12: Erinnerung vor Fristende genau einmal je Abstimmung (auch bei zwei API-Instanzen). Keine Personendaten. */
export const pollReminderRuns = pgTable("poll_reminder_runs", {
  announcementId: uuid("announcement_id").primaryKey().references(() => announcements.id, { onDelete: "cascade" }),
  sentAt: ts("sent_at").notNull().defaultNow(),
});

/**
 * M13: Übung im Katalog des Vereins. `private`: nur die Person, die sie angelegt hat; `club`: alle, die im Verein Training planen.
 * Archiviert = nicht mehr wählbar, alte Pläne zeigen sie weiter (Titel als Kopie im Planpunkt).
 */
export const exercises = pgTable(
  "exercises",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    durationMin: integer("duration_min"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    visibility: text("visibility").notNull().default("club"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    index("exercises_club_idx").on(t.clubId, t.archivedAt),
    index("exercises_tags_idx").using("gin", t.tags),
  ],
);

/**
 * M13 (D1, Nico 16.12.): Bild zu einer Übung, beim Hochladen verkleinert, als WebP ohne Metadaten (kein GPS).
 * In Postgres, damit die vorhandene Sicherung es mitnimmt.
 */
export const exerciseImages = pgTable(
  "exercise_images",
  {
    /** Eigene ID und Reihenfolge: mehrere Bilder je Übung brauchen später nur das Entfernen des Eindeutig-Index, keinen Umbau. */
    id: id(),
    exerciseId: uuid("exercise_id").notNull().references(() => exercises.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("exercise_images_exercise_uq").on(t.exerciseId)],
);

/** M13: Trainingsplan eines Teams. Mit Termin = Einheit; `is_template` = Vorlage ohne Termin. */
export const trainingPlans = pgTable(
  "training_plans",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    /** Leer = Vereinsvorlage (für alle Teams, nur als Vorlage, nie an einem Termin). */
    teamId: uuid("team_id"),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    note: text("note").notNull().default(""),
    isTemplate: boolean("is_template").notNull().default(false),
    visibleToPlayers: boolean("visible_to_players").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("training_plans_event_idx").on(t.eventId),
    index("training_plans_team_idx").on(t.teamId, t.isTemplate),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "training_plans_team_club_fk" }).onDelete("cascade"),
  ],
);

/** M13: Punkt eines Plans. `title_snapshot` hält den Plan lesbar, wenn die Übung später geändert oder gelöscht wird. */
export const trainingPlanItems = pgTable(
  "training_plan_items",
  {
    id: id(),
    planId: uuid("plan_id").notNull().references(() => trainingPlans.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull(),
    exerciseId: uuid("exercise_id").references(() => exercises.id, { onDelete: "set null" }),
    titleSnapshot: text("title_snapshot").notNull(),
    durationMin: integer("duration_min"),
    note: text("note").notNull().default(""),
  },
  (t) => [index("training_plan_items_plan_idx").on(t.planId, t.sort)],
);

/** M13: Teilgruppe oder Einzelne eines Plans. Keine Zeile = ganzes Team. */
export const trainingPlanPlayers = pgTable(
  "training_plan_players",
  {
    planId: uuid("plan_id").notNull().references(() => trainingPlans.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.planId, t.playerId] }), index("training_plan_players_player_idx").on(t.playerId)],
);

/**
 * M13: Bestätigte Anwesenheit je Termin und Spieler, getrennt von der Zusage (was geplant war ≠ was passiert ist).
 * Mit Namen 24 Monate nach dem Termin, danach nur `events.attendance_present/total` (D3, Nico 16.12.; `retention.ts`).
 */
export const attendance = pgTable(
  "attendance",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id),
    status: text("status").notNull(),
    /** Nicht im Kader des Termins (Gast aus einem anderen Team des Vereins). */
    guest: boolean("guest").notNull().default(false),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.playerId] }), index("attendance_player_idx").on(t.playerId)],
);

/**
 * M15 Teil A: Wettbewerb eines Teams (Liga, Pokal, Turnier, Freundschaftsspiele). `season_id` = Saison des Teams (vom Server gesetzt).
 * Nie löschen, nur archivieren: Spiele behalten ihren Wettbewerb. Art per CHECK in Migration 0027.
 */
export const competitions = pgTable(
  "competitions",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    seasonId: uuid("season_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("competitions_team_idx").on(t.teamId),
    uniqueIndex("competitions_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "competitions_team_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.seasonId, t.clubId], foreignColumns: [seasons.id, seasons.clubId], name: "competitions_season_club_fk" }),
  ],
);

/**
 * M15 Teil A: Spiel an einem Termin (Spiel: höchstens eines, Turnier: mehrere). Gegner nur als Name des Vereins/Teams, nie Personen.
 * Endstand von Hand (`score_source = 'manual'`) oder ab Teil B aus den Ereignissen. Grenzen per CHECK in Migration 0027.
 */
export const games = pgTable(
  "games",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    teamId: uuid("team_id").notNull(),
    competitionId: uuid("competition_id"),
    opponent: text("opponent").notNull(),
    /** true = Heimspiel, false = Auswärts, null = neutral (Turnier). */
    home: boolean("home"),
    /** Nur bei mehreren Spielen an einem Termin: Anwurf dieses Spiels. */
    startsAt: ts("starts_at"),
    periods: integer("periods").notNull().default(3),
    periodMinutes: integer("period_minutes").notNull().default(20),
    /** Länge einer Verlängerung in Minuten; null = keine Verlängerung vorgesehen. */
    overtimeMinutes: integer("overtime_minutes"),
    status: text("status").notNull().default("scheduled"),
    goalsFor: integer("goals_for"),
    goalsAgainst: integer("goals_against"),
    scoreSource: text("score_source").notNull().default("events"),
    /** Entschieden in der Verlängerung (`ot`) oder im Penaltyschießen (`so`). */
    overtime: text("overtime"),
    /** Teil D (Adapter): Herkunft und Kennung beim Anbieter, eindeutig je Verein. */
    externalId: text("external_id"),
    source: text("source").notNull().default("manual"),
    /** M15 Teil B: wann das Spiel auf „Beendet“ gesetzt wurde (Nachsenden von der Live-Seite noch 24 Stunden danach). */
    finishedAt: ts("finished_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("games_event_idx").on(t.eventId),
    index("games_team_status_idx").on(t.teamId, t.status),
    index("games_competition_idx").on(t.competitionId),
    uniqueIndex("games_id_club_uq").on(t.id, t.clubId),
    uniqueIndex("games_external_uq").on(t.clubId, t.source, t.externalId).where(sql`${t.externalId} is not null`),
    foreignKey({ columns: [t.eventId, t.teamId], foreignColumns: [events.id, events.teamId], name: "games_event_team_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "games_team_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.competitionId, t.clubId], foreignColumns: [competitions.id, competitions.clubId], name: "games_competition_club_fk" }),
  ],
);

/**
 * M15 Teil A: Aufstellung je Spiel. Reihe 1–4 mit Position (LW, C, RW, LD, RD), Torhüter (G, Reihenfolge 1 = Starter),
 * X = ohne feste Reihe. `dressed`: im Spielbericht (zählt als Spiel); false = nur im Kader. Grenzen per CHECK in Migration 0027.
 */
export const gameLineups = pgTable(
  "game_lineups",
  {
    gameId: uuid("game_id").notNull(),
    clubId: uuid("club_id").notNull(),
    playerId: uuid("player_id").notNull(),
    line: integer("line"),
    slot: text("slot").notNull(),
    dressed: boolean("dressed").notNull().default(true),
    goalieOrder: integer("goalie_order"),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.playerId] }),
    index("game_lineups_player_idx").on(t.playerId),
    foreignKey({ columns: [t.gameId, t.clubId], foreignColumns: [games.id, games.clubId], name: "game_lineups_game_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "game_lineups_player_club_fk" }),
  ],
);

/**
 * M15 Teil B: Wertekatalog je Verein (keine Personendaten). Standardwerte kommen aus der Vorlage Eishockey
 * (`template_key`, Definition fest); eigene Werte legt der Verein an. Nie löschen, nur archivieren.
 */
export const metricDefinitions = pgTable(
  "metric_definitions",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    short: text("short").notNull(),
    unit: text("unit"),
    valueType: text("value_type").notNull(),
    better: text("better").notNull().default("higher"),
    category: text("category").notNull().default("game"),
    origin: text("origin").notNull(),
    positions: text("positions").array().notNull().default(sql`'{}'::text[]`),
    scope: text("scope").notNull().default("player"),
    definition: jsonb("definition").notNull(),
    templateKey: text("template_key"),
    /** Vom Verband vorgegeben (nur Tests): Kennzeichnung des Vereins zum Finden und Filtern. */
    prescribed: boolean("prescribed").notNull().default(false),
    /** Für welches Alter ein Test gedacht ist (nur Tests; beide null = jedes Alter). */
    ageFrom: integer("age_from"),
    ageTo: integer("age_to"),
    sort: integer("sort").notNull().default(0),
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("metric_definitions_club_key_uq").on(t.clubId, t.key),
    uniqueIndex("metric_definitions_id_club_uq").on(t.id, t.clubId),
    check("metric_definitions_age_chk", sql`(${t.ageFrom} IS NULL) = (${t.ageTo} IS NULL) AND (${t.ageFrom} IS NULL OR ${t.ageFrom} <= ${t.ageTo})`),
  ],
);

/**
 * M16 Teil A/B: Testtag eines Teams (optional nur eine Teilgruppe, optional am Termin). Teilnehmer: Eingeladene des Termins,
 * sonst Kader bzw. Teilgruppe zum Datum. Abgeschlossen = keine Eingaben mehr ohne Wieder-Öffnen.
 * Termin und Teilgruppe mit einfachem Fremdschlüssel (set null), das passende Team prüft der Server.
 */
export const testDays = pgTable(
  "test_days",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    subgroupId: uuid("subgroup_id").references(() => teamSubgroups.id, { onDelete: "set null" }),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
    heldOn: date("held_on").notNull(),
    name: text("name").notNull(),
    closedAt: ts("closed_at"),
    /** #321: Schon vor Migration 0075 einmal abgeschlossen. Der damalige Maßstab ist unbekannt und wird auch später nicht erfunden. */
    ratingUnknown: boolean("rating_unknown").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("test_days_id_club_uq").on(t.id, t.clubId),
    index("test_days_team_held_idx").on(t.teamId, t.heldOn),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "test_days_team_club_fk" }).onDelete("cascade"),
  ],
);

/** M16: Tests eines Testtags in Reihenfolge. */
export const testDayMetrics = pgTable(
  "test_day_metrics",
  {
    testDayId: uuid("test_day_id").notNull().references(() => testDays.id, { onDelete: "cascade" }),
    metricId: uuid("metric_id").notNull(),
    clubId: uuid("club_id").notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.testDayId, t.metricId] }),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "test_day_metrics_metric_club_fk" }),
  ],
);

/**
 * M21 Teil B: Testprogramm je Altersklasse (Vorschlag beim Anlegen eines Testtags). Altersspanne wie bei den Richtwerten
 * (Jahrgang oder Alter am Testtag nach Vereinseinstellung); vorgeschlagen wird das Programm, das das Alter der meisten im Team abdeckt.
 */
export const testPrograms = pgTable(
  "test_programs",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ageFrom: integer("age_from").notNull(),
    ageTo: integer("age_to").notNull(),
    sort: integer("sort").notNull().default(0),
    /** Schlüssel der mitgelieferten Vorlage (null = eigenes Programm). Eindeutig je Verein, damit das Einspielen idempotent ist. */
    templateKey: text("template_key"),
    prescribed: boolean("prescribed").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("test_programs_id_club_uq").on(t.id, t.clubId),
    uniqueIndex("test_programs_template_uq").on(t.clubId, t.templateKey),
    check("test_programs_age_chk", sql`${t.ageFrom} <= ${t.ageTo}`),
  ],
);

/** M21 Teil B: Tests eines Testprogramms in Reihenfolge. */
export const testProgramMetrics = pgTable(
  "test_program_metrics",
  {
    programId: uuid("program_id").notNull(),
    metricId: uuid("metric_id").notNull(),
    clubId: uuid("club_id").notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.programId, t.metricId] }),
    foreignKey({ columns: [t.programId, t.clubId], foreignColumns: [testPrograms.id, testPrograms.clubId], name: "test_program_metrics_program_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "test_program_metrics_metric_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * M16 Teil C (D1, Nico 19.12.): wer im Team die Testergebnisse anderer sieht. own = Spieler und Eltern nur eigene Werte (Standard),
 * team = alle Testergebnisse des Teams. Körpermaße anderer nie (stehen nicht in Testtagen).
 */
export const testSettings = pgTable(
  "test_settings",
  {
    teamId: uuid("team_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerVisibility: text("player_visibility").notNull().default("own"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "test_settings_team_club_fk" }).onDelete("cascade"),
  ],
);

/** v0.9.0 Teil G: Belastung je Team: Rechenart und Bereiche für den Hinweis (keine Personendaten). */
export const loadSettings = pgTable(
  "load_settings",
  {
    teamId: uuid("team_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    method: text("method").notNull().default("ewma"),
    low: numeric("low").notNull().default("0.8"),
    high: numeric("high").notNull().default("1.3"),
    veryHigh: numeric("very_high").notNull().default("1.5"),
    /** #280: so viele der letzten 28 Tage müssen bekannt sein, bevor es ein Verhältnis gibt. */
    minDays: integer("min_days").notNull().default(21),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "load_settings_team_club_fk" }).onDelete("cascade"),
    check("load_settings_method_chk", sql`${t.method} in ('ewma', 'rolling')`),
    check("load_settings_min_days_chk", sql`${t.minDays} between 14 and 28`),
  ],
);

/** v0.9.0 Teil J: Verletzung oder Erkrankung eines Spielers (Gesundheitsdaten, nur `health:record` und die betroffene Person). */
export const healthRecords = pgTable(
  "health_records",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    bodyRegion: text("body_region"),
    occurredOn: date("occurred_on").notNull(),
    note: text("note").notNull().default(""),
    closedOn: date("closed_on"),
    /** Seit wann keine gültige Einwilligung mehr vorliegt (setzt der stündliche Löschlauf); nach 12 Monaten wird der Eintrag gelöscht. */
    consentLapsedAt: ts("consent_lapsed_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("health_records_id_club_uq").on(t.id, t.clubId),
    index("health_records_player_idx").on(t.playerId),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "health_records_player_club_fk" }).onDelete("cascade"),
    check("health_records_kind_chk", sql`${t.kind} in ('injury', 'illness', 'other')`),
  ],
);

/** Behandlung oder Verlauf zu einem Eintrag; fällt mit dem Eintrag. */
export const healthTreatments = pgTable(
  "health_treatments",
  {
    id: id(),
    recordId: uuid("record_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    treatedOn: date("treated_on").notNull(),
    note: text("note").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("health_treatments_record_idx").on(t.recordId),
    foreignKey({ columns: [t.recordId, t.clubId], foreignColumns: [healthRecords.id, healthRecords.clubId], name: "health_treatments_record_club_fk" }).onDelete("cascade"),
  ],
);

/** Spielfähigkeit ohne Details (für den Trainerstab), eine Zeile je Spieler. */
export const playerFitnessStatus = pgTable(
  "player_fitness_status",
  {
    playerId: uuid("player_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    untilDate: date("until_date"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "player_fitness_status_player_club_fk" }).onDelete("cascade"),
    check("player_fitness_status_chk", sql`${t.status} in ('fit', 'limited', 'unfit')`),
  ],
);

/** #171: Zugangsdaten des Vereins zur Schnittstelle eines Fitness-Anbieters. Geheimnis per secretbox verschlüsselt, nie ausgeben. */
export const fitnessProviders = pgTable(
  "fitness_providers",
  {
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    adapter: text("adapter").notNull(),
    clientId: text("client_id").notNull(),
    clientSecretEnc: text("client_secret_enc").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.adapter] })],
);

/**
 * #171: Verbindung eines Spielers mit seinem Konto beim Anbieter. Beendet (`ended_at`): ohne Spieler, die Zeile bleibt nur, bis die
 * Freigabe auch beim Anbieter gelöscht ist (`fitness-sync.ts`).
 */
export const fitnessConnections = pgTable(
  "fitness_connections",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id"),
    adapter: text("adapter").notNull(),
    remoteUserId: text("remote_user_id").notNull(),
    accessTokenEnc: text("access_token_enc").notNull(),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    connectedAt: ts("connected_at").notNull().defaultNow(),
    lastSyncAt: ts("last_sync_at"),
    nextSyncAt: ts("next_sync_at").notNull().defaultNow(),
    /** `reauth`: Freigabe beim Anbieter erloschen, neu verbinden. `unavailable`: Anbieter nicht erreichbar, nächster Versuch läuft von selbst. */
    lastError: text("last_error"),
    endedAt: ts("ended_at"),
  },
  (t) => [
    uniqueIndex("fitness_connections_player_uq").on(t.playerId, t.adapter),
    uniqueIndex("fitness_connections_remote_uq").on(t.clubId, t.adapter, t.remoteUserId).where(sql`${t.endedAt} is null`),
    index("fitness_connections_due_idx").on(t.nextSyncAt),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "fitness_connections_player_club_fk" }).onDelete("cascade"),
    check("fitness_connections_error_chk", sql`${t.lastError} in ('reauth', 'unavailable')`),
    check("fitness_connections_ended_chk", sql`(${t.playerId} is null) = (${t.endedAt} is not null)`),
  ],
);

/**
 * M23 Teil B: Verbindung zu einem fremden System (z. B. dem des Verbands). Ein Verein kann mehrere haben, auch zum selben Anbieter
 * mit eigenem Schlüssel. Zugangsdaten per secretbox verschlüsselt, nie ausgeben.
 */
export const connections = pgTable(
  "connections",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    name: text("name").notNull(),
    credentialsEnc: text("credentials_enc").notNull(),
    credentialsAt: ts("credentials_at").notNull().defaultNow(),
    /** Tag der schriftlichen Bestätigung durch Liga oder Verband, falls der Anbieter sie verlangt. */
    approvedOn: date("approved_on"),
    enabled: boolean("enabled").notNull().default(false),
    nextSyncAt: ts("next_sync_at").notNull().defaultNow(),
    /** Letzter Versuch, auch ein gescheiterter („Jetzt abrufen“ höchstens alle zehn Minuten). */
    lastTryAt: ts("last_try_at"),
    lastSyncAt: ts("last_sync_at"),
    /** `reauth`: Zugangsdaten abgelehnt. `unavailable`: nicht erreichbar oder Antwort unbrauchbar, der nächste Versuch läuft von selbst. */
    lastError: text("last_error"),
    /** Seit wann der Abruf scheitert, und wann die Admins davon erfahren haben (einmal je Störung). */
    failingSince: ts("failing_since"),
    notifiedAt: ts("notified_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("connections_id_club_uq").on(t.id, t.clubId),
    index("connections_club_idx").on(t.clubId),
    index("connections_due_idx").on(t.nextSyncAt).where(sql`${t.enabled}`),
    check("connections_error_chk", sql`${t.lastError} in ('reauth', 'unavailable')`),
  ],
);

/** M23 Teil B: welches Team (je Saison) welchem Team in welchem Wettbewerb beim Anbieter entspricht. Ein Team kann mehrere haben (Liga, Pokal). */
export const connectionTeamLinks = pgTable(
  "connection_team_links",
  {
    id: id(),
    clubId: uuid("club_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    teamId: uuid("team_id").notNull(),
    remoteCompetitionId: text("remote_competition_id").notNull(),
    remoteTeamId: text("remote_team_id").notNull(),
    /** Name beim Anbieter, zur Anzeige. */
    label: text("label").notNull(),
  },
  (t) => [
    uniqueIndex("connection_team_links_uq").on(t.connectionId, t.teamId, t.remoteCompetitionId, t.remoteTeamId),
    uniqueIndex("connection_team_links_id_club_uq").on(t.id, t.clubId),
    index("connection_team_links_team_idx").on(t.teamId),
    foreignKey({ columns: [t.connectionId, t.clubId], foreignColumns: [connections.id, connections.clubId], name: "connection_team_links_connection_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "connection_team_links_team_fk" }).onDelete("cascade"),
  ],
);

/**
 * M23 Teil B: Eingang für Spiele von außen. Der Abruf schreibt nur hierher; Termine und Spiele ändert erst eine Person. Gegner nur als
 * Teamname, nie Personen. `accepted`, `proposal`, `dismissed`: Stand im neutralen Format (`RemoteGame`), immer als Ganzes geschrieben.
 */
export const connectionGameLinks = pgTable(
  "connection_game_links",
  {
    id: id(),
    clubId: uuid("club_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    remoteGameId: text("remote_game_id").notNull(),
    /** Spielen zwei eigene Teams gegeneinander, hat jedes seinen Eintrag. */
    teamId: uuid("team_id").notNull(),
    /** Zuordnung, über die das Spiel kam. NULL: Die Zuordnung ist entfernt, das übernommene Spiel bleibt. */
    teamLinkId: uuid("team_link_id"),
    /** NULL: noch nicht übernommen, oder das Spiel wurde hier gelöscht. */
    gameId: uuid("game_id"),
    accepted: jsonb("accepted").$type<RemoteGame>(),
    proposalKind: text("proposal_kind").$type<ProposalKind>(),
    proposal: jsonb("proposal").$type<RemoteGame>(),
    dismissedKind: text("dismissed_kind").$type<ProposalKind>(),
    dismissed: jsonb("dismissed").$type<RemoteGame>(),
    seenAt: ts("seen_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("connection_game_links_uq").on(t.connectionId, t.remoteGameId, t.teamId),
    /** Je Verbindung gehört ein Spiel zu höchstens einem Eintrag. */
    uniqueIndex("connection_game_links_game_uq").on(t.connectionId, t.gameId),
    index("connection_game_links_game_idx").on(t.gameId),
    index("connection_game_links_open_idx").on(t.teamId).where(sql`${t.proposalKind} is not null`),
    foreignKey({ columns: [t.connectionId, t.clubId], foreignColumns: [connections.id, connections.clubId], name: "connection_game_links_connection_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "connection_game_links_team_fk" }).onDelete("cascade"),
    // In der Migration steht `ON DELETE SET NULL (team_link_id)` bzw. `(game_id)`: club_id bleibt.
    foreignKey({ columns: [t.teamLinkId, t.clubId], foreignColumns: [connectionTeamLinks.id, connectionTeamLinks.clubId], name: "connection_game_links_team_link_fk" }).onDelete("set null"),
    foreignKey({ columns: [t.gameId, t.clubId], foreignColumns: [games.id, games.clubId], name: "connection_game_links_game_fk" }).onDelete("set null"),
    check("connection_game_links_kind_chk", sql`${t.proposalKind} in ('new', 'changed', 'cancelled', 'missing') and ${t.dismissedKind} in ('new', 'changed', 'cancelled', 'missing')`),
    check("connection_game_links_proposal_chk", sql`(${t.proposal} is not null) = (${t.proposalKind} is not null and ${t.proposalKind} <> 'missing')`),
  ],
);

/** #171: begonnene Anmeldung beim Anbieter (10 Minuten, einmal gültig). Gespeichert ist nur der Hash des `state`. */
export const fitnessOauthStates = pgTable(
  "fitness_oauth_states",
  {
    stateHash: text("state_hash").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    adapter: text("adapter").notNull(),
    expiresAt: ts("expires_at").notNull(),
  },
);

/** #56: Erweiterung im Verein eingeschaltet. `scopes`: vom Admin bestätigt; mehr als das liest sie nie, auch wenn eine neue Version mehr will. */
export const clubExtensions = pgTable(
  "club_extensions",
  {
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    scopes: text("scopes").array().notNull(),
    enabledAt: ts("enabled_at").notNull().defaultNow(),
    enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.key] })],
);

/** #56: Öffnen der Seite einer Erweiterung (eine Minute, einmal gültig). Gespeichert ist nur der Hash. */
export const extensionLaunches = pgTable("extension_launches", {
  tokenHash: text("token_hash").primaryKey(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
});

/** #56: Meldungen an Erweiterungen (eingeschaltet, ausgeschaltet, Spieler oder Person gelöscht). Bleiben, bis sie zugestellt sind, höchstens 30 Tage. */
export const extensionEvents = pgTable(
  "extension_events",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    attempts: integer("attempts").notNull().default(0),
    nextTryAt: ts("next_try_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("extension_events_due_idx").on(t.nextTryAt), check("extension_events_type_chk", sql`${t.type} in ('club.enabled', 'club.disabled', 'player.erased', 'person.erased')`)],
);

/**
 * Jeder Lesezugriff auf Einträge und Behandlungen durch andere als die betroffene Person (Liste, Eintrag, Auskunft). Nur
 * Einfügen, kein Ändern oder Löschen über die API; `record_id` ohne Fremdschlüssel, damit die Zeile das Löschen überdauert.
 */
/**
 * M21 Teil B: Lesezugriffe auf Vitalwerte (wer, wann, welcher Spieler). Wie `health_access_log`, aber eigene Tabelle, damit das
 * Modul Gesundheit unberührt bleibt. Gelöscht mit dem Spieler; Frist wie das Gesundheitsprotokoll (Löschkonzept).
 */
export const vitalAccessLog = pgTable(
  "vital_access_log",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    index("vital_access_log_player_idx").on(t.playerId, t.at),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "vital_access_log_player_club_fk" }).onDelete("cascade"),
    check("vital_access_log_action_chk", sql`${t.action} in ('view', 'add', 'remove')`),
  ],
);

/**
 * #325: Lesezugriffe des Trainerstabs auf Wellness, Belastung und Fitnessdaten: wer, welcher Spieler, wofür, an welchem Tag, wie oft
 * (ohne Werte). Eine Zeile je Person, Spieler, Zweck, Ansicht und Tag, weil diese Seiten oft geöffnet werden; geschrieben nur über
 * `logSensitiveAccess`. Zeilen ohne Person (Betreiber, gelöschtes Konto) fallen nie zusammen, weil NULL in Postgres nie gleich ist.
 */
export const sensitiveAccessLog = pgTable(
  "sensitive_access_log",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    purpose: text("purpose").notNull(),
    view: text("view").notNull(),
    /** Kalendertag in der Zeitzone des Vereins. */
    day: date("day").notNull(),
    /** Letzter Zugriff an diesem Tag. */
    at: ts("at").notNull().defaultNow(),
    count: integer("count").notNull().default(1),
  },
  (t) => [
    uniqueIndex("sensitive_access_log_uq").on(t.actorUserId, t.playerId, t.purpose, t.view, t.day),
    index("sensitive_access_log_player_idx").on(t.playerId, t.at),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "sensitive_access_log_player_club_fk" }).onDelete("cascade"),
    check("sensitive_access_log_purpose_chk", sql`${t.purpose} in ('wellness', 'load', 'fitness:csv')`),
    check("sensitive_access_log_view_chk", sql`${t.view} in ('team', 'player', 'survey', 'export')`),
  ],
);

export const healthAccessLog = pgTable(
  "health_access_log",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    recordId: uuid("record_id"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    index("health_access_log_player_idx").on(t.playerId, t.at),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "health_access_log_player_club_fk" }).onDelete("cascade"),
    check("health_access_log_action_chk", sql`${t.action} in ('view_list', 'view_record', 'export')`),
  ],
);

/** M16 Teil C (D2, Nico 19.12.): Richtwerte des Vereins je Test und Altersspanne (keine mitgelieferten Normwerte, kein Geschlecht). */
export const metricTargets = pgTable(
  "metric_targets",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    metricId: uuid("metric_id").notNull(),
    ageFrom: integer("age_from").notNull(),
    ageTo: integer("age_to").notNull(),
    /** Zielwert. */
    value: numeric("value").notNull(),
    /** M21: Mindestwert (optional, auf der schlechteren Seite des Ziels). */
    minValue: numeric("min_value"),
    /** M21: nur für Feldspieler oder Torhüter (`all` = alle). */
    position: text("position").notNull().default("all"),
    /** M21 D1: nur für Teams dieses Bereichs (z. B. Damen); null = alle. */
    areaId: uuid("area_id"),
    label: text("label"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("metric_targets_metric_idx").on(t.metricId),
    foreignKey({ columns: [t.areaId, t.clubId], foreignColumns: [areas.id, areas.clubId], name: "metric_targets_area_club_fk" }).onDelete("cascade"),
    check("metric_targets_position_chk", sql`${t.position} in ('all', 'skater', 'goalie')`),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "metric_targets_metric_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * v0.9.0 Teil D: Fragebogen eines Teams (optional einer Teilgruppe). `kind`: survey, wellness (Teil E), session_load (Teil G).
 * Zeitplan `schedule` mit `weekdays` (ISO 1–7), `time_local` in der Vereinszeitzone und `open_hours`; `after_event` öffnet zum Terminende.
 */
export const surveys = pgTable(
  "surveys",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    subgroupId: uuid("subgroup_id"),
    kind: text("kind").notNull().default("survey"),
    title: text("title").notNull(),
    anonymous: boolean("anonymous").notNull().default(false),
    results: text("results").notNull().default("staff"),
    schedule: text("schedule").notNull(),
    weekdays: integer("weekdays").array().notNull().default(sql`'{}'::int[]`),
    timeLocal: text("time_local"),
    openHours: integer("open_hours").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    eventTypes: text("event_types").array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    index("surveys_team_idx").on(t.teamId),
    uniqueIndex("surveys_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "surveys_team_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subgroupId, t.clubId], foreignColumns: [teamSubgroups.id, teamSubgroups.clubId], name: "surveys_subgroup_club_fk" }).onDelete("cascade"),
  ],
);

/** v0.9.0 Teil D: Fragen eines Fragebogens in Reihenfolge. `metric_id`: die Antwort wird Messwert (nicht bei anonymen). */
export const surveyQuestions = pgTable(
  "survey_questions",
  {
    id: id(),
    surveyId: uuid("survey_id").notNull(),
    clubId: uuid("club_id").notNull(),
    sort: integer("sort").notNull(),
    type: text("type").notNull(),
    label: text("label").notNull(),
    min: integer("min"),
    max: integer("max"),
    minLabel: text("min_label"),
    maxLabel: text("max_label"),
    options: text("options").array().notNull().default(sql`'{}'::text[]`),
    required: boolean("required").notNull().default(false),
    metricId: uuid("metric_id"),
  },
  (t) => [
    index("survey_questions_survey_idx").on(t.surveyId, t.sort),
    foreignKey({ columns: [t.surveyId, t.clubId], foreignColumns: [surveys.id, surveys.clubId], name: "survey_questions_survey_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "survey_questions_metric_club_fk" }),
  ],
);

/** v0.9.0 Teil D: ein Durchgang. Eindeutig je Fragebogen und Öffnung bzw. Termin: der Worker legt ihn genau einmal an. */
export const surveyRounds = pgTable(
  "survey_rounds",
  {
    id: id(),
    surveyId: uuid("survey_id").notNull(),
    clubId: uuid("club_id").notNull(),
    opensAt: ts("opens_at").notNull(),
    closesAt: ts("closes_at").notNull(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    remindedAt: ts("reminded_at"),
  },
  (t) => [
    // Nach Zeitplan genau ein Durchgang je Öffnung; nach Terminen je Termin (zwei Termine können gleichzeitig enden).
    uniqueIndex("survey_rounds_open_uq").on(t.surveyId, t.opensAt).where(sql`${t.eventId} is null`),
    uniqueIndex("survey_rounds_event_uq").on(t.surveyId, t.eventId).where(sql`${t.eventId} is not null`),
    uniqueIndex("survey_rounds_id_club_uq").on(t.id, t.clubId),
    index("survey_rounds_closes_idx").on(t.closesAt),
    foreignKey({ columns: [t.surveyId, t.clubId], foreignColumns: [surveys.id, surveys.clubId], name: "survey_rounds_survey_club_fk" }).onDelete("cascade"),
  ],
);

/** v0.9.0 Teil D: WER geantwortet hat (Stimmzettel). Bei anonymen Fragebögen die einzige Spur der Person. */
export const surveyResponses = pgTable(
  "survey_responses",
  {
    roundId: uuid("round_id").notNull(),
    clubId: uuid("club_id").notNull(),
    playerId: uuid("player_id").notNull(),
    answeredByUserId: uuid("answered_by_user_id").references(() => users.id, { onDelete: "set null" }),
    answeredAt: ts("answered_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.roundId, t.playerId] }),
    index("survey_responses_player_idx").on(t.playerId),
    foreignKey({ columns: [t.roundId, t.clubId], foreignColumns: [surveyRounds.id, surveyRounds.clubId], name: "survey_responses_round_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "survey_responses_player_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * v0.9.0 Teil D: WAS geantwortet wurde (ohne Messwert-Fragen, die stehen in `measurements`). Anonym: `response_player_id` leer,
 * keine Zeit, Ausgabe in zufälliger Reihenfolge.
 */
export const surveyAnswers = pgTable(
  "survey_answers",
  {
    id: id(),
    roundId: uuid("round_id").notNull(),
    clubId: uuid("club_id").notNull(),
    questionId: uuid("question_id").notNull().references(() => surveyQuestions.id, { onDelete: "cascade" }),
    responsePlayerId: uuid("response_player_id"),
    valueNum: numeric("value_num"),
    valueText: text("value_text"),
  },
  (t) => [
    index("survey_answers_round_idx").on(t.roundId),
    index("survey_answers_player_idx").on(t.responsePlayerId).where(sql`${t.responsePlayerId} is not null`),
    foreignKey({ columns: [t.roundId, t.clubId], foreignColumns: [surveyRounds.id, surveyRounds.clubId], name: "survey_answers_round_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.responsePlayerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "survey_answers_player_club_fk" }).onDelete("cascade"),
  ],
);

/** M15 Teil B: Messwerte je Spieler (eine Tabelle für alle Bereiche, M16–M19 hängen sich an). */
export const measurements = pgTable(
  "measurements",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    metricId: uuid("metric_id").notNull(),
    playerId: uuid("player_id").notNull(),
    measuredAt: ts("measured_at").notNull(),
    value: numeric("value").notNull(),
    gameId: uuid("game_id"),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    source: text("source").notNull().default("manual"),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
    /** M16: Testtag und Versuchsnummer (beide gesetzt oder beide leer). */
    testDayId: uuid("test_day_id"),
    attempt: integer("attempt"),
    /** M16: zählt Änderungen (Korrektur gegen altes Handy, Muster game_events). */
    revision: integer("revision").notNull().default(1),
    /** v0.9.0 Teil D: Antwort eines Fragebogens (eine je Messwert, Spieler und Durchgang). */
    surveyRoundId: uuid("survey_round_id"),
    /** v0.9.0 Teil I: Kennung in der Quelle eines Adapters (Datei oder Anbieter); doppelte Übernahme fällt so heraus. */
    externalId: text("external_id"),
  },
  (t) => [
    uniqueIndex("measurements_external_uq").on(t.metricId, t.playerId, t.source, t.externalId).where(sql`${t.externalId} is not null`),
    uniqueIndex("measurements_survey_uq").on(t.metricId, t.playerId, t.surveyRoundId).where(sql`${t.surveyRoundId} is not null`),
    foreignKey({ columns: [t.surveyRoundId, t.clubId], foreignColumns: [surveyRounds.id, surveyRounds.clubId], name: "measurements_survey_round_club_fk" }).onDelete("cascade"),
    index("measurements_player_metric_idx").on(t.playerId, t.metricId, t.measuredAt),
    uniqueIndex("measurements_game_uq").on(t.metricId, t.playerId, t.gameId).where(sql`${t.gameId} is not null`),
    uniqueIndex("measurements_test_uq").on(t.metricId, t.playerId, t.testDayId, t.attempt).where(sql`${t.testDayId} is not null`),
    index("measurements_test_day_idx").on(t.testDayId).where(sql`${t.testDayId} is not null`),
    foreignKey({ columns: [t.testDayId, t.clubId], foreignColumns: [testDays.id, testDays.clubId], name: "measurements_test_day_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "measurements_metric_club_fk" }),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "measurements_player_club_fk" }),
    foreignKey({ columns: [t.gameId, t.clubId], foreignColumns: [games.id, games.clubId], name: "measurements_game_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * #454: Stand eines geleerten Versuchs am Testtag, damit eine alte Eingabe den gelöschten Wert nicht zurückholt. Kein Messwert, keine
 * handelnde Person. Die Zeile verschwindet mit dem nächsten Wert und mit dem Testtag.
 */
export const testAttemptClears = pgTable(
  "test_attempt_clears",
  {
    clubId: uuid("club_id").notNull(),
    testDayId: uuid("test_day_id").notNull(),
    playerId: uuid("player_id").notNull(),
    metricId: uuid("metric_id").notNull(),
    attempt: integer("attempt").notNull(),
    revision: integer("revision").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.testDayId, t.playerId, t.metricId, t.attempt] }),
    foreignKey({ columns: [t.testDayId, t.clubId], foreignColumns: [testDays.id, testDays.clubId], name: "test_attempt_clears_day_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "test_attempt_clears_player_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "test_attempt_clears_metric_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * #321: Stand aller Richtwerte eines Tests, unveränderlich (docs/Richtwerte-Stand-Plan.md). Gleicher Inhalt steht einmal je Verein und
 * Test. Keine Personendaten.
 */
export const testTargetVersions = pgTable(
  "test_target_versions",
  {
    id: id(),
    clubId: uuid("club_id").notNull(),
    metricId: uuid("metric_id").notNull(),
    hash: text("hash").notNull(),
    targets: jsonb("targets").$type<TargetRow[]>().notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("test_target_versions_content_uq").on(t.clubId, t.metricId, t.hash),
    uniqueIndex("test_target_versions_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "test_target_versions_metric_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * #321: Maßstab, nach dem ein Wert am Testtag bewertet wurde. Version 1 entsteht beim Abschließen, jede Korrektur ist eine neue Version,
 * keine Zeile wird geändert. Ohne `targetValue` gab es damals keinen Richtwert. Der Messwert selbst steht nur in `measurements`.
 * Der Bereich ohne Fremdschlüssel: Name und Kennung bleiben, auch wenn der Verein ihn später löscht.
 */
export const testRatings = pgTable(
  "test_ratings",
  {
    clubId: uuid("club_id").notNull(),
    testDayId: uuid("test_day_id").notNull(),
    playerId: uuid("player_id").notNull(),
    metricId: uuid("metric_id").notNull(),
    version: integer("version").notNull(),
    targetVersionId: uuid("target_version_id").notNull(),
    ageBasis: text("age_basis").notNull(),
    seasonStart: date("season_start"),
    age: integer("age").notNull(),
    position: text("position").notNull(),
    areaId: uuid("area_id"),
    areaName: text("area_name"),
    pick: text("pick").notNull(),
    better: text("better").notNull(),
    targetValue: numeric("target_value"),
    targetMin: numeric("target_min"),
    targetLabel: text("target_label"),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    /** Ab Version 2: welche Angaben berichtigt wurden und warum. */
    corrected: text("corrected").array(),
    reason: text("reason"),
  },
  (t) => [
    primaryKey({ columns: [t.testDayId, t.playerId, t.metricId, t.version] }),
    index("test_ratings_player_idx").on(t.playerId),
    foreignKey({ columns: [t.testDayId, t.clubId], foreignColumns: [testDays.id, testDays.clubId], name: "test_ratings_day_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "test_ratings_player_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.metricId, t.clubId], foreignColumns: [metricDefinitions.id, metricDefinitions.clubId], name: "test_ratings_metric_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.targetVersionId, t.clubId], foreignColumns: [testTargetVersions.id, testTargetVersions.clubId], name: "test_ratings_target_version_club_fk" }),
    check("test_ratings_version_chk", sql`${t.version} >= 1 and (${t.version} = 1) = (${t.corrected} is null)`),
  ],
);

/**
 * M15 Teil B: Spielereignisse als Rohdaten. Die ID kommt vom Gerät (Nachsenden ohne Doppelte); Löschen = Markieren.
 * `strength` immer aus Sicht des eigenen Teams. `revision` zählt Änderungen (Korrektur im Spielbericht gegen altes Handy).
 */
export const gameEvents = pgTable(
  "game_events",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id").notNull(),
    gameId: uuid("game_id").notNull(),
    type: text("type").notNull(),
    tallyKey: text("tally_key"),
    side: text("side").notNull(),
    period: integer("period").notNull(),
    clockSec: integer("clock_sec"),
    seq: integer("seq").notNull(),
    strength: text("strength"),
    emptyNet: boolean("empty_net").notNull().default(false),
    shotKind: text("shot_kind").notNull().default("regular"),
    shotResult: text("shot_result"),
    penaltyMinutes: integer("penalty_minutes"),
    penaltyKind: text("penalty_kind"),
    coincidental: boolean("coincidental").notNull().default(false),
    opponentNumber: integer("opponent_number"),
    source: text("source").notNull().default("live"),
    externalId: text("external_id"),
    revision: integer("revision").notNull().default(1),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("game_events_game_idx").on(t.gameId, t.recordedAt),
    uniqueIndex("game_events_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.gameId, t.clubId], foreignColumns: [games.id, games.clubId], name: "game_events_game_club_fk" }).onDelete("cascade"),
  ],
);

/** M15 Teil B: Beteiligte eines Spielereignisses (nur eigene Spieler; Gegner nur als Nummer am Ereignis). */
export const gameEventPlayers = pgTable(
  "game_event_players",
  {
    eventId: uuid("event_id").notNull(),
    clubId: uuid("club_id").notNull(),
    playerId: uuid("player_id").notNull(),
    role: text("role").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.playerId, t.role] }),
    index("game_event_players_player_idx").on(t.playerId),
    foreignKey({ columns: [t.eventId, t.clubId], foreignColumns: [gameEvents.id, gameEvents.clubId], name: "game_event_players_event_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "game_event_players_player_club_fk" }),
  ],
);

/**
 * M15 Teil C: Statistik-Einstellungen je Team. `captured`: Knöpfe der Live-Seite (Ereignistypen und eigene Knöpfe `tally:<key>`),
 * leer = alle Standardknöpfe. `shown_metrics`: Katalogschlüssel der Teamstatistik in Reihenfolge, leer = Vorlage.
 * `player_visibility` (D4): own = Spieler und Eltern sehen nur eigene Werte und Beteiligungen, team = alle Namen im Team.
 */
export const teamStatSettings = pgTable(
  "team_stat_settings",
  {
    teamId: uuid("team_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    captured: text("captured").array().notNull().default(sql`'{}'::text[]`),
    shownMetrics: text("shown_metrics").array().notNull().default(sql`'{}'::text[]`),
    playerVisibility: text("player_visibility").notNull().default("own"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "team_stat_settings_team_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * v0.9.0 Teil K: ein Video (meist ein Spiel). Dateien liegen im Video-Speicher unter `storage_key` (Original bis zur Umwandlung,
 * danach nur HLS). `delete_after`: Löschlauf entfernt Dateien und alle Zeilen (Marker, Clips, Freigaben fallen mit).
 */
export const videos = pgTable(
  "videos",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    /** Nur Verweis; das Spiel muss zum Verein gehören (prüft die API). Spiel gelöscht: Video bleibt ohne Spiel. */
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    status: text("status").notNull().default("uploading"),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    durationMs: integer("duration_ms"),
    storageKey: text("storage_key").notNull(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Tag der Aufnahme, beim Anlegen festgehalten, weil das Spiel später gelöscht werden kann. Leer bei älteren Videos ohne Spiel. */
    filmedAt: ts("filmed_at"),
    /** Geschnittene Fassung: wann das ursprüngliche Video hochgeladen wurde (zählt für Alter und Kader, apps/api video-reviews.ts). */
    originalCreatedAt: ts("original_created_at"),
    processedAt: ts("processed_at"),
    deleteAfter: date("delete_after").notNull(),
  },
  (t) => [
    uniqueIndex("videos_id_club_uq").on(t.id, t.clubId),
    index("videos_team_idx").on(t.teamId, t.createdAt),
    index("videos_status_idx").on(t.status),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "videos_team_club_fk" }).onDelete("cascade"),
    check("videos_status_chk", sql`${t.status} in ('uploading', 'queued', 'processing', 'ready', 'failed')`),
  ],
);

/** v0.9.0 Teil L: Knopfleiste je Verein (Vorlage beim ersten Aufruf, danach frei änderbar; archiviert statt gelöscht). */
export const videoButtons = pgTable(
  "video_buttons",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    key: text("key"),
    label: text("label").notNull(),
    color: text("color").notNull(),
    leadMs: integer("lead_ms").notNull().default(5000),
    lagMs: integer("lag_ms").notNull().default(5000),
    sort: integer("sort").notNull().default(0),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    uniqueIndex("video_buttons_id_club_uq").on(t.id, t.clubId),
    uniqueIndex("video_buttons_key_uq").on(t.clubId, t.key),
  ],
);

/** v0.9.0 Teil L: Marker auf der Zeitleiste (Knopfdruck oder aus dem Spielbericht). */
export const videoMarkers = pgTable(
  "video_markers",
  {
    id: id(),
    videoId: uuid("video_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    buttonId: uuid("button_id").notNull(),
    atMs: integer("at_ms").notNull(),
    note: text("note").notNull().default(""),
    gameEventId: uuid("game_event_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("video_markers_id_club_uq").on(t.id, t.clubId),
    index("video_markers_video_idx").on(t.videoId, t.atMs),
    uniqueIndex("video_markers_event_uq").on(t.videoId, t.gameEventId),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_markers_video_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.buttonId, t.clubId], foreignColumns: [videoButtons.id, videoButtons.clubId], name: "video_markers_button_club_fk" }),
  ],
);

/**
 * #54 Video II: Zeichnung im Standbild (Pfeile, Kreise, Laufwege, Text) an einer Stelle des Videos. Formen als JSON mit
 * Koordinaten 0 bis 1 (packages/shared videoShapeSchema). Sieht, wer die Stelle im Video sehen darf; anlegen mit video:annotate.
 * Fällt mit dem Video (Aufbewahrungsfrist, Löschen).
 */
export const videoDrawings = pgTable(
  "video_drawings",
  {
    id: id(),
    videoId: uuid("video_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    atMs: integer("at_ms").notNull(),
    shapes: jsonb("shapes").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("video_drawings_video_idx").on(t.videoId, t.atMs),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_drawings_video_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * #55 Video III: Ergebnis der automatischen Erkennung, höchstens eines je Video. `frames[i]` sind die Funde bei `i * step_ms`
 * (packages/shared VideoAnalysisFrame): nur Boxen je Bild, keine Zuordnung zu Spielern und keine Verfolgung über Bilder hinweg.
 * Fällt mit dem Video.
 */
export const videoAnalyses = pgTable(
  "video_analyses",
  {
    videoId: uuid("video_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    model: text("model"),
    labels: jsonb("labels").$type<string[]>().notNull().default([]),
    stepMs: integer("step_ms").notNull(),
    width: integer("width"),
    height: integer("height"),
    /** Bearbeitete Bilder (Fortschritt). */
    done: integer("done").notNull().default(0),
    frames: jsonb("frames").$type<number[][][]>(),
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Lebenszeichen des Dienstes; bleibt es aus, wird der Lauf neu versucht. */
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("video_analyses_status_idx").on(t.status, t.createdAt),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_analyses_video_club_fk" }).onDelete("cascade"),
    check("video_analyses_status_chk", sql`${t.status} in ('queued', 'processing', 'ready', 'failed')`),
  ],
);

/**
 * #49 (Entscheidung 26.12.): Die Einwilligung für ein Kind, das beim Dreh unter 14 war, ist weggefallen. Der Trainerstab entscheidet
 * je Video bis `due_at`, danach ist das Video gesperrt, solange `decided_at` leer ist (apps/api video-reviews.ts).
 * Fällt mit dem Video.
 */
export const videoReviews = pgTable(
  "video_reviews",
  {
    videoId: uuid("video_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    dueAt: ts("due_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Entschieden: Das Kind ist in diesem Video nicht zu erkennen (geprüft oder herausgeschnitten). */
    decidedAt: ts("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.videoId, t.playerId] }),
    index("video_reviews_player_idx").on(t.playerId),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_reviews_video_club_fk" }).onDelete("cascade"),
  ],
);

/** Spieler zu einem Marker (nur mit Einwilligung `video`). */
export const videoMarkerPlayers = pgTable(
  "video_marker_players",
  {
    markerId: uuid("marker_id").notNull(),
    playerId: uuid("player_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.markerId, t.playerId] }),
    index("video_marker_players_player_idx").on(t.playerId),
    foreignKey({ columns: [t.markerId, t.clubId], foreignColumns: [videoMarkers.id, videoMarkers.clubId], name: "video_marker_players_marker_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "video_marker_players_player_club_fk" }).onDelete("cascade"),
  ],
);

/** v0.9.0 Teil M: Clip = Zeitbereich eines Videos (keine eigene Datei). */
export const videoClips = pgTable(
  "video_clips",
  {
    id: id(),
    videoId: uuid("video_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    markerId: uuid("marker_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("video_clips_id_club_uq").on(t.id, t.clubId),
    index("video_clips_video_idx").on(t.videoId, t.startMs),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_clips_video_club_fk" }).onDelete("cascade"),
    check("video_clips_range_chk", sql`${t.endMs} > ${t.startMs}`),
  ],
);

/** v0.9.0 Teil M: Playlist aus Clips eines Teams (Clips können aus verschiedenen Videos des Teams stammen). */
export const videoPlaylists = pgTable(
  "video_playlists",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    title: text("title").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("video_playlists_id_club_uq").on(t.id, t.clubId),
    index("video_playlists_team_idx").on(t.teamId),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "video_playlists_team_club_fk" }).onDelete("cascade"),
  ],
);

export const videoPlaylistItems = pgTable(
  "video_playlist_items",
  {
    playlistId: uuid("playlist_id").notNull(),
    clipId: uuid("clip_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.playlistId, t.clipId] }),
    foreignKey({ columns: [t.playlistId, t.clubId], foreignColumns: [videoPlaylists.id, videoPlaylists.clubId], name: "video_playlist_items_playlist_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.clipId, t.clubId], foreignColumns: [videoClips.id, videoClips.clubId], name: "video_playlist_items_clip_club_fk" }).onDelete("cascade"),
  ],
);

/** v0.9.0 Teil M: Kommentar zu einem Clip, optional mit Zeitpunkt im Clip. */
export const videoComments = pgTable(
  "video_comments",
  {
    id: id(),
    clipId: uuid("clip_id").notNull(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    atMs: integer("at_ms"),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("video_comments_clip_idx").on(t.clipId, t.createdAt),
    foreignKey({ columns: [t.clipId, t.clubId], foreignColumns: [videoClips.id, videoClips.clubId], name: "video_comments_clip_club_fk" }).onDelete("cascade"),
  ],
);

/**
 * v0.9.0 Teil M: Freigabe eines Videos, Clips oder einer Playlist an ein Team, eine Gruppe oder einen Spieler. Zurücknehmen setzt
 * `revoked_at` (Protokoll der Freigaben); Zeilen fallen erst mit dem Video bzw. Verein. `video_id` hält jede Freigabe am Video fest
 * (bei Playlists null, sie fallen mit der Playlist).
 */
export const videoShares = pgTable(
  "video_shares",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    objectType: text("object_type").notNull(),
    objectId: uuid("object_id").notNull(),
    videoId: uuid("video_id"),
    playlistId: uuid("playlist_id"),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    sharedBy: uuid("shared_by").references(() => users.id, { onDelete: "set null" }),
    sharedAt: ts("shared_at").notNull().defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: ts("revoked_at"),
  },
  (t) => [
    index("video_shares_object_idx").on(t.objectType, t.objectId),
    index("video_shares_target_idx").on(t.targetType, t.targetId),
    foreignKey({ columns: [t.videoId, t.clubId], foreignColumns: [videos.id, videos.clubId], name: "video_shares_video_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.playlistId, t.clubId], foreignColumns: [videoPlaylists.id, videoPlaylists.clubId], name: "video_shares_playlist_club_fk" }).onDelete("cascade"),
    check("video_shares_object_chk", sql`${t.objectType} in ('video', 'clip', 'playlist')`),
    check("video_shares_target_chk", sql`${t.targetType} in ('team', 'group', 'player')`),
  ],
);

/**
 * #93 Maßnahme über mehrere Teams (Lehrgang, Turnier, Fahrt). Zeitraum als Kalendertage des Vereins.
 * Teilnehmer, Termine und Aufgaben hängen per Cascade daran; Teams werden nie gelöscht (nur archiviert).
 */
export const measureKindEnum = pgEnum("measure_kind", ["camp", "tournament", "trip", "other"]);
export const measureParticipantStatusEnum = pgEnum("measure_participant_status", ["invited", "confirmed", "declined"]);
export const measureTaskStatusEnum = pgEnum("measure_task_status", ["open", "in_progress", "done"]);

export const measures = pgTable(
  "measures",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: measureKindEnum("kind").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    location: text("location"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("measures_club_start_idx").on(t.clubId, t.startsOn), uniqueIndex("measures_id_club_uq").on(t.id, t.clubId)],
);

/** Teams, aus denen die Teilnehmer kommen. */
export const measureTeams = pgTable(
  "measure_teams",
  {
    measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull().references(() => teams.id),
  },
  (t) => [primaryKey({ columns: [t.measureId, t.teamId] }), index("measure_teams_team_idx").on(t.teamId)],
);

/** Teilnehmer: genau eines von Spieler oder Person (Trainerstab, Begleitung). Antwort: eingeladen, zugesagt, abgesagt. */
export const measureParticipants = pgTable(
  "measure_participants",
  {
    id: id(),
    measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").references(() => players.id),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Aufgabe bei der Maßnahme als Freitext (z. B. „Torwarttrainer“), nur für Personen. */
    function: text("function"),
    status: measureParticipantStatusEnum("status").notNull().default("invited"),
    answeredByUserId: uuid("answered_by_user_id").references(() => users.id, { onDelete: "set null" }),
    answeredAt: ts("answered_at"),
  },
  (t) => [
    uniqueIndex("measure_participants_player_uq").on(t.measureId, t.playerId),
    uniqueIndex("measure_participants_user_uq").on(t.measureId, t.userId),
    index("measure_participants_player_idx").on(t.playerId),
    index("measure_participants_user_idx").on(t.userId),
    check("measure_participants_one_ck", sql`(${t.playerId} IS NULL) <> (${t.userId} IS NULL)`),
  ],
);

/** Eigene Termine der Maßnahme (Anreise, Einheiten, Spiele, Abreise). Keine Teamtermine: keine Zusagen je Termin. */
export const measureEvents = pgTable(
  "measure_events",
  {
    id: id(),
    measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    location: text("location"),
    note: text("note"),
  },
  (t) => [index("measure_events_measure_idx").on(t.measureId, t.startsAt)],
);

/** Aufgabenliste mit Verantwortlichen, Fälligkeit und Status. */
export const measureTasks = pgTable(
  "measure_tasks",
  {
    id: id(),
    measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    assigneeUserId: uuid("assignee_user_id").references(() => users.id, { onDelete: "set null" }),
    dueOn: date("due_on"),
    status: measureTaskStatusEnum("status").notNull().default("open"),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
    doneAt: ts("done_at"),
  },
  (t) => [index("measure_tasks_measure_idx").on(t.measureId), index("measure_tasks_assignee_idx").on(t.assigneeUserId)],
);

/**
 * #94 Kaderplanung: Entwurf eines Saisonwechsels (Teams, Aufrücken, Austritte, Trainerstab) als Eingabe des Saisonwechsels
 * (`rolloverSchema`). Einer je Saisonpaar; nach dem Ausführen bleibt er mit `applied_at` als Nachweis, bis er gelöscht wird.
 */
export const squadPlans = pgTable(
  "squad_plans",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    sourceSeasonId: uuid("source_season_id").notNull().references(() => seasons.id, { onDelete: "cascade" }),
    targetSeasonId: uuid("target_season_id").notNull().references(() => seasons.id, { onDelete: "cascade" }),
    data: jsonb("data").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    appliedAt: ts("applied_at"),
  },
  (t) => [uniqueIndex("squad_plans_seasons_uq").on(t.sourceSeasonId, t.targetSeasonId), index("squad_plans_club_idx").on(t.clubId)],
);

/** Spielvorbereitung (Modul `games`): höchstens eine je Spiel. Gegnernotizen und Plan nur für den Trainerstab, Hinweise fürs Team ab Freigabe. */
export const gamePreps = pgTable(
  "game_preps",
  {
    gameId: uuid("game_id").primaryKey(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    opponentNotes: text("opponent_notes").notNull().default(""),
    plan: text("plan").notNull().default(""),
    teamNote: text("team_note").notNull().default(""),
    /** Gesetzt = das Team sieht `team_note`. */
    sharedAt: ts("shared_at"),
    revision: integer("revision").notNull().default(1),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("game_preps_club_idx").on(t.clubId),
    foreignKey({ columns: [t.gameId, t.clubId], foreignColumns: [games.id, games.clubId], name: "game_preps_game_club_fk" }).onDelete("cascade"),
  ],
);

/** Modul `assessments`: Kriterien des Vereins für Einschätzungen. Mit Punkten benutzte werden archiviert, nicht gelöscht. */
export const assessmentCriteria = pgTable(
  "assessment_criteria",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hint: text("hint").notNull().default(""),
    /** Skala 1 bis `scale_max`. Fest, sobald es Punkte dazu gibt. */
    scaleMax: integer("scale_max").notNull().default(5),
    sort: integer("sort").notNull().default(0),
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("assessment_criteria_id_club_uq").on(t.id, t.clubId),
    uniqueIndex("assessment_criteria_name_uq").on(t.clubId, sql`lower(${t.name})`).where(sql`${t.archivedAt} is null`),
    check("assessment_criteria_scale_chk", sql`${t.scaleMax} between 3 and 10`),
  ],
);

/** Einschätzung eines Spielers zu einem Tag. Die Familie sieht sie nur mit `shared_at`, die Notiz des Trainerstabs nie auf der Seite. */
export const assessments = pgTable(
  "assessments",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull(),
    teamId: uuid("team_id").notNull(),
    heldOn: date("held_on").notNull(),
    strengths: text("strengths").notNull().default(""),
    goals: text("goals").notNull().default(""),
    staffNote: text("staff_note").notNull().default(""),
    sharedAt: ts("shared_at"),
    revision: integer("revision").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("assessments_player_idx").on(t.playerId, t.heldOn),
    index("assessments_team_idx").on(t.teamId),
    index("assessments_held_idx").on(t.heldOn),
    uniqueIndex("assessments_id_club_uq").on(t.id, t.clubId),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "assessments_player_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.teamId, t.clubId], foreignColumns: [teams.id, teams.clubId], name: "assessments_team_club_fk" }).onDelete("cascade"),
  ],
);

/** Punkte je Kriterium. Beide Bezüge samt Verein, damit nichts vereinsübergreifend hängt. */
export const assessmentScores = pgTable(
  "assessment_scores",
  {
    assessmentId: uuid("assessment_id").notNull(),
    criterionId: uuid("criterion_id").notNull(),
    clubId: uuid("club_id").notNull(),
    value: integer("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.assessmentId, t.criterionId] }),
    index("assessment_scores_criterion_idx").on(t.criterionId),
    foreignKey({ columns: [t.assessmentId, t.clubId], foreignColumns: [assessments.id, assessments.clubId], name: "assessment_scores_assessment_club_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.criterionId, t.clubId], foreignColumns: [assessmentCriteria.id, assessmentCriteria.clubId], name: "assessment_scores_criterion_club_fk" }),
    check("assessment_scores_value_chk", sql`${t.value} between 1 and 10`),
  ],
);

/** M27: Familie im Adressbuch. Die Anschrift steht am Eintrag, nicht hier. */
export const families = pgTable("families", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
}, (t) => [index("families_club_idx").on(t.clubId), uniqueIndex("families_id_club_uq").on(t.id, t.clubId)]);

/**
 * M27 Adressbuch (docs/Mitglieder-Plan.md): Person oder Organisation. Mitglied ist, wer einen laufenden Zeitraum in `club_memberships` hat.
 * Mit `player_id` stehen Name und Geburtsdatum nur am Spieler (CHECK); lesen deshalb immer über `addressEntryPeople`.
 * `user_id` setzt keine Route direkt: Ein Eintrag gibt in Teil A niemandem Zugang.
 */
export const addressEntries = pgTable(
  "address_entries",
  {
    id: id(),
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["person", "organization"] }).notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    birthDate: date("birth_date"),
    /** Leer = keine Angabe. OpenHockey rät nie ein Geschlecht. */
    gender: text("gender", { enum: ["f", "m", "d"] }),
    orgName: text("org_name"),
    street: text("street"),
    postalCode: text("postal_code"),
    city: text("city"),
    country: text("country").notNull().default("DE"),
    email: text("email"),
    phone: text("phone"),
    memberNumber: text("member_number"),
    playerId: uuid("player_id"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    familyId: uuid("family_id"),
    /** Werte der eigenen Felder nach Feld-ID (`entry_fields`). */
    extra: jsonb("extra").$type<Record<string, string | number | boolean>>().notNull().default({}),
    /** Anschrift vor anderen Sorgeberechtigten verbergen (wirkt im Mitgliederbereich). */
    hideAddress: boolean("hide_address").notNull().default(false),
    /** Seit wann der Eintrag keinen Zweck mehr hat. Setzt und leert nur der Löschlauf (`retention.ts`). */
    inactiveSince: date("inactive_since"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    /** Letzte Änderung kam vom Mitglied selbst (Mitgliederbereich). */
    updatedBySelf: boolean("updated_by_self").notNull().default(false),
    /** Das Mitglied hat etwas geändert, das die Geschäftsstelle noch nicht angesehen hat; leer, sobald sie es getan hat. */
    selfChangedAt: ts("self_changed_at"),
  },
  (t) => [
    uniqueIndex("address_entries_id_club_uq").on(t.id, t.clubId),
    uniqueIndex("address_entries_club_player_uq").on(t.clubId, t.playerId).where(sql`${t.playerId} is not null`),
    uniqueIndex("address_entries_club_user_uq").on(t.clubId, t.userId).where(sql`${t.userId} is not null`),
    uniqueIndex("address_entries_club_number_uq").on(t.clubId, t.memberNumber).where(sql`${t.memberNumber} is not null`),
    index("address_entries_club_name_idx").on(t.clubId, sql`lower(${t.lastName})`),
    index("address_entries_user_idx").on(t.userId),
    index("address_entries_self_changed_idx").on(t.clubId).where(sql`${t.selfChangedAt} is not null`),
    index("address_entries_family_idx").on(t.familyId),
    foreignKey({ columns: [t.playerId, t.clubId], foreignColumns: [players.id, players.clubId], name: "address_entries_player_club_fk" }),
    // Migration: ON DELETE SET NULL nur für `family_id`, sonst fiele auch der Verein weg.
    foreignKey({ columns: [t.familyId, t.clubId], foreignColumns: [families.id, families.clubId], name: "address_entries_family_club_fk" }).onDelete("set null"),
    check("address_entries_kind_ck", sql`CASE ${t.kind}
      WHEN 'organization' THEN ${t.orgName} IS NOT NULL AND ${t.firstName} IS NULL AND ${t.lastName} IS NULL AND ${t.birthDate} IS NULL AND ${t.gender} IS NULL AND ${t.playerId} IS NULL AND ${t.userId} IS NULL
      WHEN 'person' THEN ${t.orgName} IS NULL AND CASE WHEN ${t.playerId} IS NULL THEN ${t.firstName} IS NOT NULL AND ${t.lastName} IS NOT NULL
        ELSE ${t.firstName} IS NULL AND ${t.lastName} IS NULL AND ${t.birthDate} IS NULL END
      ELSE false END`),
    check("address_entries_gender_ck", sql`${t.gender} IN ('f', 'm', 'd')`),
  ],
);

/** M27: Adresseintrag mit Name und Geburtsdatum aus der richtigen Quelle (Spieler, wenn verknüpft). View in Migration 0067. */
export const addressEntryPeople = pgView("address_entry_people", {
  id: uuid("id").notNull(),
  clubId: uuid("club_id").notNull(),
  kind: text("kind", { enum: ["person", "organization"] }).notNull(),
  firstName: text("first_name"),
  lastName: text("last_name"),
  birthDate: date("birth_date"),
  /** „Vorname Nachname“ oder der Name der Organisation. */
  name: text("name").notNull(),
  /** Zum Sortieren: Nachname, Vorname bzw. Organisation, klein geschrieben. */
  sortName: text("sort_name").notNull(),
}).existing();

/** M27: Mitgliedsarten, frei benennbar. Archivieren statt löschen. */
export const membershipTypes = pgTable("membership_types", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sort: integer("sort").notNull().default(0),
  archivedAt: ts("archived_at"),
  /** Steht im Aufnahmeantrag zur Wahl (Teil D). Ehrenmitglieder ernennt der Verein. */
  inApplication: boolean("in_application").notNull().default(false),
}, (t) => [uniqueIndex("membership_types_id_club_uq").on(t.id, t.clubId), uniqueIndex("membership_types_club_name_uq").on(t.clubId, sql`lower(${t.name})`)]);

/** M27: Zeitraum einer Mitgliedschaft; `valid_to` ist der letzte Tag. Keine Überschneidung je Eintrag (Ausschlusszwang in Migration 0067). */
export const clubMemberships = pgTable("club_memberships", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  typeId: uuid("type_id").notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
}, (t) => [
  index("club_memberships_entry_idx").on(t.entryId),
  index("club_memberships_type_idx").on(t.typeId),
  check("club_memberships_range_ck", sql`${t.validTo} >= ${t.validFrom}`),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "club_memberships_entry_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.typeId, t.clubId], foreignColumns: [membershipTypes.id, membershipTypes.clubId], name: "club_memberships_type_club_fk" }),
]);

/** M27: Abteilungen eines Eintrags mit Zeitraum, keine Überschneidung je Abteilung (Ausschlusszwang in Migration 0067). */
export const membershipAreas = pgTable("membership_areas", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  areaId: uuid("area_id").notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
}, (t) => [
  index("membership_areas_entry_idx").on(t.entryId),
  index("membership_areas_area_idx").on(t.areaId),
  check("membership_areas_range_ck", sql`${t.validTo} >= ${t.validFrom}`),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "membership_areas_entry_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.areaId, t.clubId], foreignColumns: [areas.id, areas.clubId], name: "membership_areas_area_club_fk" }),
]);

/** M27: Sorgeberechtigte sind selbst Einträge. Der Löschlauf löst die Verknüpfung am 18. Geburtstag. */
export const entryGuardians = pgTable("entry_guardians", {
  clubId: uuid("club_id").notNull(),
  childEntryId: uuid("child_entry_id").notNull(),
  guardianEntryId: uuid("guardian_entry_id").notNull(),
}, (t) => [
  primaryKey({ columns: [t.childEntryId, t.guardianEntryId] }),
  index("entry_guardians_guardian_idx").on(t.guardianEntryId),
  check("entry_guardians_self_ck", sql`${t.childEntryId} <> ${t.guardianEntryId}`),
  foreignKey({ columns: [t.childEntryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "entry_guardians_child_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.guardianEntryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "entry_guardians_guardian_club_fk" }).onDelete("cascade"),
]);

/** M27: Kennzeichen (Spender, Sponsor, Lieferant …): wofür eine Adresse ohne Mitgliedschaft gespeichert ist. */
export const addressLabels = pgTable("address_labels", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sort: integer("sort").notNull().default(0),
  archivedAt: ts("archived_at"),
}, (t) => [uniqueIndex("address_labels_id_club_uq").on(t.id, t.clubId), uniqueIndex("address_labels_club_name_uq").on(t.clubId, sql`lower(${t.name})`)]);

export const entryLabels = pgTable("entry_labels", {
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  labelId: uuid("label_id").notNull(),
  /** Letzter Tag; leer = gilt weiter. */
  until: date("until"),
}, (t) => [
  primaryKey({ columns: [t.entryId, t.labelId] }),
  index("entry_labels_label_idx").on(t.labelId),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "entry_labels_entry_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.labelId, t.clubId], foreignColumns: [addressLabels.id, addressLabels.clubId], name: "entry_labels_label_club_fk" }),
]);

/** M27: eigene Felder des Vereins. Die Werte stehen in `address_entries.extra`. */
export const entryFields = pgTable("entry_fields", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type", { enum: ["text", "number", "date", "boolean", "choice"] }).notNull(),
  options: text("options").array().notNull().default(sql`'{}'::text[]`),
  /** Mitglied sieht bzw. ändert das Feld selbst (wirkt im Mitgliederbereich). */
  selfVisible: boolean("self_visible").notNull().default(false),
  selfEditable: boolean("self_editable").notNull().default(false),
  /** Mit dem Austritt leeren statt erst mit dem Eintrag. */
  deleteAtExit: boolean("delete_at_exit").notNull().default(false),
  sort: integer("sort").notNull().default(0),
  archivedAt: ts("archived_at"),
}, (t) => [
  uniqueIndex("entry_fields_club_name_uq").on(t.clubId, sql`lower(${t.name})`),
  check("entry_fields_type_ck", sql`${t.type} IN ('text', 'number', 'date', 'boolean', 'choice')`),
]);

/** M27 Teil B: gespeicherte Liste, nur Auswahl (`addressFilterSchema` ohne Suchtext) und Spalten. Personen stehen nie darin. */
export const entryLists = pgTable("entry_lists", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  filter: jsonb("filter").$type<{ status: "members" | "future" | "former" | "others" | "all"; typeId?: string; areaId?: string; labelId?: string }>().notNull(),
  fields: text("fields").array().notNull(),
}, (t) => [uniqueIndex("entry_lists_club_name_uq").on(t.clubId, sql`lower(${t.name})`)]);

/** M27 Teil C: Antrag eines Mitglieds an die Geschäftsstelle. Ein Austritt (`exit`) wird nie abgelehnt, nur mit anderem Tag eingetragen (§ 39 BGB). */
export const memberRequests = pgTable("member_requests", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  kind: text("kind", { enum: ["name", "birth_date", "type", "area", "exit"] }).notNull(),
  /** Gewünschte Werte, geprüft mit `memberRequestSchema`. */
  wanted: jsonb("wanted").$type<MemberRequestWanted>().notNull(),
  requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  status: text("status", { enum: ["open", "accepted", "declined"] }).notNull().default("open"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: ts("decided_at"),
  /** Tag, ab dem die Änderung gilt, beim Austritt der letzte Tag der Mitgliedschaft. */
  effectiveOn: date("effective_on"),
  /** Begründung für das Mitglied. */
  note: text("note"),
}, (t) => [
  uniqueIndex("member_requests_open_uq").on(t.entryId, t.kind, sql`coalesce(${t.wanted} ->> 'areaId', '')`).where(sql`${t.status} = 'open'`),
  index("member_requests_club_idx").on(t.clubId, t.status),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "member_requests_entry_club_fk" }).onDelete("cascade"),
  check("member_requests_kind_ck", sql`${t.kind} IN ('name', 'birth_date', 'type', 'area', 'exit')`),
  check("member_requests_status_ck", sql`${t.status} IN ('open', 'accepted', 'declined') AND (${t.status} = 'open') = (${t.decidedAt} IS NULL) AND NOT (${t.kind} = 'exit' AND ${t.status} = 'declined')`),
]);

/** M27 Teil C: Wofür der Verein eine Einwilligung einholt (z. B. Fotos auf der Website). Jede Änderung des Textes ist eine neue Fassung. */
export const consentPurposes = pgTable("consent_purposes", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  text: text("text").notNull(),
  version: integer("version").notNull().default(1),
  sort: integer("sort").notNull().default(0),
  archivedAt: ts("archived_at"),
}, (t) => [uniqueIndex("consent_purposes_id_club_uq").on(t.id, t.clubId), uniqueIndex("consent_purposes_club_name_uq").on(t.clubId, sql`lower(${t.name})`)]);

/** M27 Teil C: erteilte Einwilligung mit dem Wortlaut, der galt (Nachweis, Art. 7 Abs. 1 DSGVO). `consents` bleibt für Spieler. */
export const entryConsents = pgTable("entry_consents", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  purposeId: uuid("purpose_id").notNull(),
  textVersion: integer("text_version").notNull(),
  text: text("text").notNull(),
  /** Die Person selbst (`true`) oder eine gesetzliche Vertretung. */
  bySelf: boolean("by_self").notNull(),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  grantedAt: ts("granted_at").notNull().defaultNow(),
  revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
  revokedAt: ts("revoked_at"),
}, (t) => [
  uniqueIndex("entry_consents_running_uq").on(t.entryId, t.purposeId, t.bySelf).where(sql`${t.revokedAt} is null`),
  index("entry_consents_purpose_idx").on(t.purposeId),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "entry_consents_entry_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.purposeId, t.clubId], foreignColumns: [consentPurposes.id, consentPurposes.clubId], name: "entry_consents_purpose_club_fk" }),
]);

/**
 * M27 Teil C: Konten, denen eine laufende Mitgliedschaft Zugang gibt (eigener Eintrag oder Kind unter 18), je Eintrag des Mitglieds. Der
 * Modulschalter steckt nicht darin; `club_people`, Rechte-Kontext und Personenliste prüfen ihn. View in Migration 0070.
 */
export const memberRelations = pgView("member_relations", { userId: uuid("user_id").notNull(), clubId: uuid("club_id").notNull(), entryId: uuid("entry_id").notNull() }).existing();

/** M27: Einstellungen des Adressbuchs. Die nächste Nummer vergibt die API unter Zeilensperre. */
export const memberSettings = pgTable("member_settings", {
  clubId: uuid("club_id").primaryKey().references(() => clubs.id, { onDelete: "cascade" }),
  nextNumber: integer("next_number").notNull().default(1),
  /** Teil D: letzter Teil der Adresse `/aufnahme/…`, über alle Vereine eindeutig. */
  applicationSlug: text("application_slug"),
  applicationPublished: boolean("application_published").notNull().default(false),
  /** Letzter Hinweis an die Admins, dass die Notgrenze für Anträge erreicht ist. */
  applicationLimitNotifiedAt: ts("application_limit_notified_at"),
  /** Teil E: Nummer des Vereins beim Landessportbund, für die Bestandsmeldung. */
  associationNumber: text("association_number"),
}, (t) => [uniqueIndex("member_settings_slug_uq").on(t.applicationSlug)]);

/**
 * M27 Teil E: Mitgliederzahlen zum 1. Januar, je Merkmal getrennt und nie gekreuzt, damit niemand erkennbar bleibt. `count` leer = zu klein oder verdeckt (`hideSmallGroup`).
 * Bleiben auch nach dem Löschen alter Einträge. `label`: Name der Mitgliedsart oder Abteilung zu dieser Zeit.
 */
export const memberFigures = pgTable("member_figures", {
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  year: integer("year").notNull(),
  dimension: text("dimension", { enum: ["total", "age", "gender", "type", "area", "flow"] }).notNull(),
  key: text("key").notNull(),
  label: text("label"),
  count: integer("count"),
  /** Wann der Stand dieses Jahrs zum ersten Mal entstand. */
  firstRecordedAt: ts("first_recorded_at").notNull(),
}, (t) => [primaryKey({ columns: [t.clubId, t.year, t.dimension, t.key] }), check("member_figures_count_ck", sql`${t.count} = 0 OR ${t.count} >= 3`)]);

/** M27 Teil D: Hinweise zu Satzung und Datenschutz im Aufnahmeantrag. Jede Änderung ist eine neue Fassung; alte bleiben als Nachweis, wozu jemand zugestimmt hat. */
export const applicationTexts = pgTable("application_texts", {
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  statutes: text("statutes").notNull(),
  privacy: text("privacy").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.clubId, t.version] })]);

/**
 * M27 Teil D: Aufnahmeantrag. `unconfirmed`: wartet auf Bestätigungen und verfällt mit `expires_at`; `open`: alle haben bestätigt. Angenommen sind
 * die Angaben sofort weg (`data` leer), die Zeile bleibt nur, bis die Mail verschickt ist.
 */
export const memberApplications = pgTable("member_applications", {
  id: id(),
  clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["unconfirmed", "open", "accepted", "declined"] }).notNull().default("unconfirmed"),
  textVersion: integer("text_version").notNull(),
  locale: text("locale").notNull(),
  /** Geprüft mit `applicationDataSchema`. */
  data: jsonb("data").$type<ApplicationData>(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  completedAt: ts("completed_at"),
  /** Hinweis an die Admins, dass der Antrag seit 14 Tagen wartet. */
  remindedAt: ts("reminded_at"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: ts("decided_at"),
}, (t) => [
  uniqueIndex("member_applications_id_club_uq").on(t.id, t.clubId),
  index("member_applications_club_idx").on(t.clubId, t.status),
  foreignKey({ columns: [t.clubId, t.textVersion], foreignColumns: [applicationTexts.clubId, applicationTexts.version], name: "member_applications_text_fk" }),
  check("member_applications_status_ck", sql`${t.status} IN ('unconfirmed', 'open', 'accepted', 'declined') AND (${t.status} IN ('accepted', 'declined')) = (${t.decidedAt} IS NOT NULL)
    AND (${t.status} = 'accepted') = (${t.data} IS NULL) AND (${t.status} = 'unconfirmed') = (${t.completedAt} IS NULL)`),
]);

/** M27 Teil D: Wer einem Antrag zustimmen muss. `position` 0 stellt ihn und bekommt als Einzige sofort eine E-Mail. Der Link steht nur als Hash hier. */
export const applicationConfirmations = pgTable("application_confirmations", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  applicationId: uuid("application_id").notNull(),
  position: integer("position").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  /** Stimmt für die eigene Mitgliedschaft zu. */
  self: boolean("self").notNull(),
  /** Stimmt als sorgeberechtigte Person für alle unter 18 zu. */
  guardian: boolean("guardian").notNull(),
  tokenHash: text("token_hash"),
  confirmedAt: ts("confirmed_at"),
}, (t) => [
  uniqueIndex("application_confirmations_position_uq").on(t.applicationId, t.position),
  uniqueIndex("application_confirmations_token_uq").on(t.tokenHash),
  foreignKey({ columns: [t.applicationId, t.clubId], foreignColumns: [memberApplications.id, memberApplications.clubId], name: "application_confirmations_application_club_fk" }).onDelete("cascade"),
]);

/** M27 Teil D: Nachweis am Eintrag, wer der Aufnahme wann und zu welcher Fassung der Hinweise zugestimmt hat. Geht mit dem Eintrag. */
export const entryApplications = pgTable("entry_applications", {
  id: id(),
  clubId: uuid("club_id").notNull(),
  entryId: uuid("entry_id").notNull(),
  appliedAt: ts("applied_at").notNull(),
  textVersion: integer("text_version").notNull(),
  confirmations: jsonb("confirmations").$type<{ name: string; guardian: boolean; at: string }[]>().notNull(),
}, (t) => [
  index("entry_applications_entry_idx").on(t.entryId),
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "entry_applications_entry_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.clubId, t.textVersion], foreignColumns: [applicationTexts.clubId, applicationTexts.version], name: "entry_applications_text_fk" }),
]);

/**
 * M26: Büro-Paket des Vereins (Google Workspace, Microsoft 365) mit eigenen Zugangsdaten. `directory`: Domain bzw. Verzeichnis-ID; nur
 * Konten daraus dürfen sich anmelden. `contract_on`: Tag, an dem der Verein den Vertrag zur Auftragsverarbeitung bestätigt hat.
 */
export const officeAccounts = pgTable(
  "office_accounts",
  {
    clubId: uuid("club_id").notNull().references(() => clubs.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    directory: text("directory").notNull(),
    clientId: text("client_id").notNull(),
    clientSecretEnc: text("client_secret_enc").notNull(),
    /** Ablauf des Geheimnisses laut Verein (Microsoft begrenzt es); leer: läuft nicht ab. */
    secretExpiresOn: date("secret_expires_on"),
    /** Admins wurden schon auf diesen Ablauf hingewiesen. */
    expiryNotifiedAt: ts("expiry_notified_at"),
    contractOn: date("contract_on").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.provider] }), check("office_accounts_provider", sql`${t.provider} IN ('google', 'microsoft')`)],
);

/**
 * M26: Verknüpfung eines Kontos mit dem Vereinskonto der Person. `subject` ist die feste Kennung beim Anbieter, nie die E-Mail-Adresse.
 * `label`: Adresse zur Anzeige, damit die Person ihr Konto wiedererkennt.
 */
export const officeIdentities = pgTable(
  "office_identities",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").notNull(),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    label: text("label").notNull(),
    linkedAt: ts("linked_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
  },
  (t) => [
    uniqueIndex("office_identities_subject_idx").on(t.clubId, t.provider, t.subject),
    uniqueIndex("office_identities_user_idx").on(t.userId, t.clubId, t.provider),
    foreignKey({ name: "office_identities_account_fk", columns: [t.clubId, t.provider], foreignColumns: [officeAccounts.clubId, officeAccounts.provider] }).onDelete("cascade"),
  ],
);

/** M26: begonnene Anmeldung (`login`), Verknüpfung (`link`) oder Kalender-Verbindung (`calendar`) beim Anbieter, die letzten beiden mit Person. Gilt einmal und zehn Minuten. */
export const officeStates = pgTable(
  "office_states",
  {
    stateHash: text("state_hash").primaryKey(),
    purpose: text("purpose").notNull(),
    clubId: uuid("club_id").notNull(),
    provider: text("provider").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** PKCE-Prüfwert und Nonce, verschlüsselt. */
    secretsEnc: text("secrets_enc").notNull(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [
    index("office_states_expires_idx").on(t.expiresAt),
    foreignKey({ name: "office_states_account_fk", columns: [t.clubId, t.provider], foreignColumns: [officeAccounts.clubId, officeAccounts.provider] }).onDelete("cascade"),
    check("office_states_purpose", sql`(${t.purpose} = 'login' AND ${t.userId} IS NULL) OR (${t.purpose} IN ('link', 'calendar') AND ${t.userId} IS NOT NULL)`),
  ],
);

/**
 * M26: Anmeldung über das Vereinskonto, die noch auf den zweiten Faktor wartet. Better Auth merkt sich bis zum Code nur die Person; ohne
 * diese Zeile entstünde danach eine Sitzung ohne Grenzen. Deshalb absichtlich ohne Fremdschlüssel: Fällt die Verknüpfung in der
 * Zwischenzeit weg, bleibt die Zeile stehen und die Anmeldung wird abgelehnt.
 */
export const officePendingSignIns = pgTable("office_pending_sign_ins", {
  identifier: text("identifier").primaryKey(),
  identityId: uuid("identity_id").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

/**
 * M26 Teil B: Vereinskalender beim Anbieter, von OpenHockey angelegt und nur beschrieben. `account_subject`/`account_label`: Konto, in dem er liegt
 * (am besten ein Funktionskonto des Vereins). `locked_until`: Ein Lauf arbeitet gerade. `pending`: So viele Termine fehlten nach dem letzten Lauf noch.
 */
export const officeCalendars = pgTable(
  "office_calendars",
  {
    id: id(),
    clubId: uuid("club_id").notNull(),
    provider: text("provider").notNull(),
    calendarId: text("calendar_id").notNull(),
    accountSubject: text("account_subject").notNull(),
    accountLabel: text("account_label").notNull(),
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    /** Sprache der Titel, aus dem Konto der Person, die verbunden hat. */
    locale: text("locale").notNull().default("de"),
    connectedAt: ts("connected_at").notNull().defaultNow(),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    nextSyncAt: ts("next_sync_at").notNull().defaultNow(),
    lockedUntil: ts("locked_until"),
    lastSyncAt: ts("last_sync_at"),
    /** Letzter gelungener Aufruf beim Anbieter; ohne Änderungen fragt OpenHockey einmal am Tag nach. */
    checkedAt: ts("checked_at"),
    pending: integer("pending").notNull().default(0),
    lastError: text("last_error"),
    failingSince: ts("failing_since"),
    notifiedAt: ts("notified_at"),
  },
  (t) => [
    uniqueIndex("office_calendars_provider_idx").on(t.clubId, t.provider),
    index("office_calendars_due_idx").on(t.nextSyncAt),
    foreignKey({ name: "office_calendars_account_fk", columns: [t.clubId, t.provider], foreignColumns: [officeAccounts.clubId, officeAccounts.provider] }).onDelete("cascade"),
    check("office_calendars_error", sql`${t.lastError} IN ('reauth', 'unavailable', 'gone')`),
  ],
);

/**
 * M26 Teil B: welcher Termin als welcher Eintrag im Vereinskalender steht. `event_id` ohne Fremdschlüssel, damit ein gelöschter Termin auffällt.
 * `remote_id` leer: Das Anlegen hat begonnen, die Antwort fehlt noch; der nächste Lauf sucht den Eintrag erst, bevor er ihn anlegt.
 */
export const officeCalendarEvents = pgTable(
  "office_calendar_events",
  {
    calendarId: uuid("calendar_id").notNull().references(() => officeCalendars.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    remoteId: text("remote_id"),
    contentHash: text("content_hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.calendarId, t.eventId] })],
);

// ---------- M29 Finanzen (docs/Finanzen-Plan.md) ----------
// Beträge in Cent, Steuersätze in Basispunkten, Mengen in Tausendsteln. Belege überleben Personen: Kein Fremdschlüssel aus den Finanzen löscht
// etwas mit, und ein Verein mit Belegen lässt sich nicht löschen. Trigger in der Migration verhindern Ändern und Löschen von Belegen.

const cents = (name: string) => bigint(name, { mode: "number" });
const financeClub = () => uuid("club_id").notNull().references(() => clubs.id, { onDelete: "restrict" });

/** M29: Angaben des Vereins für Rechnungen. Die Zeile ist zugleich die Sperre, die alle Geldvorgänge eines Vereins hintereinander ausführt. */
export const financeSettings = pgTable("finance_settings", {
  clubId: uuid("club_id").primaryKey().references(() => clubs.id, { onDelete: "restrict" }),
  legalName: text("legal_name"),
  street: text("street"),
  postalCode: text("postal_code"),
  city: text("city"),
  country: text("country").notNull().default("DE"),
  taxNumber: text("tax_number"),
  vatId: text("vat_id"),
  /** „MM-TT“ */
  fiscalYearStart: text("fiscal_year_start").notNull().default("01-01"),
  duesYearStart: text("dues_year_start").notNull().default("01-01"),
  paymentDays: integer("payment_days").notNull().default(14),
  invoiceNote: text("invoice_note"),
  /** Gesamtumsatz im Vorjahr über 800.000 €: ab 2027 Pflicht zur elektronischen Rechnung, nur für den Hinweis. */
  highTurnover: boolean("high_turnover").notNull().default(false),
  /** Nach dem Einspielen einer Sicherung: keine neuen Belege, bis der Nummernstand bestätigt ist. */
  holdSince: ts("hold_since"),
  hold: jsonb("hold").$type<FinanceHold>(),
}, (t) => [
  check("finance_settings_year_ck", sql`${t.fiscalYearStart} ~ '^(0[1-9]|1[0-2])-01$' AND ${t.duesYearStart} ~ '^(0[1-9]|1[0-2])-01$'`),
  check("finance_settings_hold_ck", sql`${t.holdSince} IS NOT NULL OR ${t.hold} IS NULL`),
]);

/** M29: Geschäftsjahre, keine Überschneidung (Ausschlusszwang in der Migration). */
export const fiscalYears = pgTable("fiscal_years", {
  id: id(),
  clubId: financeClub(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  /** „Unterlagen werden noch gebraucht“ (offenes Steuerverfahren, § 147 Abs. 3 AO): Der Löschlauf lässt das Jahr stehen. */
  stillNeeded: boolean("still_needed").notNull().default(false),
}, (t) => [check("fiscal_years_range_ck", sql`${t.endsOn} >= ${t.startsOn}`)]);

/** M29: Umsatzsteuer des Vereins, gilt ab einem Tag bis zur nächsten Zeile. */
export const financeTaxStatus = pgTable("finance_tax_status", {
  id: id(),
  clubId: financeClub(),
  validFrom: date("valid_from").notNull(),
  /** Kleinunternehmer nach § 19 UStG. */
  smallBusiness: boolean("small_business").notNull(),
  taxation: text("taxation", { enum: ["accrual", "cash"] }).notNull(),
  vatReturns: text("vat_returns", { enum: ["none", "monthly", "quarterly", "yearly"] }).notNull(),
}, (t) => [
  uniqueIndex("finance_tax_status_club_from_uq").on(t.clubId, t.validFrom),
  check("finance_tax_status_ck", sql`${t.taxation} IN ('accrual', 'cash') AND ${t.vatReturns} IN ('none', 'monthly', 'quarterly', 'yearly')`),
]);

/** M29: Zahler und Empfänger. Mit `entry_id` folgen Name und Anschrift dem Adressbuch (Trigger); wird der Eintrag gelöscht, bleibt die Zeile gesperrt stehen. */
export const financeParties = pgTable("finance_parties", {
  id: id(),
  clubId: financeClub(),
  number: integer("number").notNull(),
  name: text("name").notNull(),
  street: text("street"),
  postalCode: text("postal_code"),
  city: text("city"),
  country: text("country").notNull().default("DE"),
  email: text("email"),
  entryId: uuid("entry_id"),
  /** Eingeschränkt nach Art. 18 DSGVO: nur noch zu vorhandenen Belegen sichtbar, nicht mehr wählbar. */
  blockedAt: ts("blocked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("finance_parties_id_club_uq").on(t.id, t.clubId),
  uniqueIndex("finance_parties_club_number_uq").on(t.clubId, t.number),
  index("finance_parties_club_name_idx").on(t.clubId, sql`lower(${t.name})`),
  index("finance_parties_entry_idx").on(t.entryId),
  // Migration: ON DELETE SET NULL nur für `entry_id`.
  foreignKey({ columns: [t.entryId, t.clubId], foreignColumns: [addressEntries.id, addressEntries.clubId], name: "finance_parties_entry_club_fk" }).onDelete("set null"),
]);

/** M29: Wofür Geld kommt oder geht. `sphere`: 1 ideell, 2 Vermögen, 3 Zweckbetrieb, 4 wirtschaftlich, 9 offen. */
export const financeCategories = pgTable("finance_categories", {
  id: id(),
  clubId: financeClub(),
  name: text("name").notNull(),
  sphere: integer("sphere").notNull(),
  taxRate: integer("tax_rate").notNull(),
  taxReason: text("tax_reason"),
  sort: integer("sort").notNull().default(0),
  archivedAt: ts("archived_at"),
}, (t) => [
  uniqueIndex("finance_categories_id_club_uq").on(t.id, t.clubId),
  uniqueIndex("finance_categories_club_name_uq").on(t.clubId, sql`lower(${t.name})`),
  check("finance_categories_ck", sql`${t.sphere} IN (1, 2, 3, 4, 9) AND ${t.taxRate} BETWEEN 0 AND 2500`),
]);

/** M29: Bankkonten und Kassen des Vereins. Die eigene IBAN steht auf jeder Rechnung und ist deshalb nicht verschlüsselt. */
export const moneyAccounts = pgTable("money_accounts", {
  id: id(),
  clubId: financeClub(),
  kind: text("kind", { enum: ["bank", "cash"] }).notNull(),
  name: text("name").notNull(),
  holder: text("holder"),
  iban: text("iban"),
  bic: text("bic"),
  archivedAt: ts("archived_at"),
}, (t) => [
  uniqueIndex("money_accounts_id_club_uq").on(t.id, t.clubId),
  uniqueIndex("money_accounts_club_name_uq").on(t.clubId, sql`lower(${t.name})`),
  check("money_accounts_kind_ck", sql`(${t.kind} = 'bank' AND ${t.iban} IS NOT NULL) OR (${t.kind} = 'cash' AND ${t.iban} IS NULL)`),
]);

/** M29: letzte vergebene Nummer je Kreis. Gezogen wird nur in der Transaktion, die den Beleg schreibt; bricht sie ab, ist die Nummer wieder frei. */
export const numberSeries = pgTable("number_series", {
  clubId: financeClub(),
  kind: text("kind", { enum: ["invoice", "party"] }).notNull(),
  /** 0 = ohne Jahr. */
  year: integer("year").notNull().default(0),
  last: integer("last").notNull(),
}, (t) => [primaryKey({ columns: [t.clubId, t.kind, t.year] }), check("number_series_ck", sql`${t.kind} IN ('invoice', 'party') AND ${t.last} >= 0`)]);

/** M29: Belege als Datei, unveränderlich. */
export const financeFiles = pgTable("finance_files", {
  id: id(),
  clubId: financeClub(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  data: bytea("data").notNull(),
  /** Hochgeladener Beleg zu einem Zahler oder Empfänger; leer bei der PDF-Datei einer Rechnung. */
  partyId: uuid("party_id"),
  /** Tag des Belegs, ab dessen Jahresende die Frist läuft. */
  docDate: date("doc_date").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("finance_files_id_club_uq").on(t.id, t.clubId),
  index("finance_files_party_idx").on(t.partyId),
  index("finance_files_club_date_idx").on(t.clubId, t.docDate),
  foreignKey({ columns: [t.partyId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "finance_files_party_club_fk" }),
]);

/** M29: offener Posten. Offen ist immer Betrag + Korrekturen − Zuordnungen, nie gespeichert. */
export const claims = pgTable("claims", {
  id: id(),
  clubId: financeClub(),
  /** Forderung des Vereins oder Verbindlichkeit (ab Teil D). */
  direction: text("direction", { enum: ["receivable", "payable"] }).notNull().default("receivable"),
  partyId: uuid("party_id").notNull(),
  /** Wer zahlt, falls nicht der Empfänger selbst. */
  payerId: uuid("payer_id"),
  amount: cents("amount").notNull(),
  issuedOn: date("issued_on").notNull(),
  dueOn: date("due_on").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("claims_id_club_uq").on(t.id, t.clubId),
  index("claims_club_due_idx").on(t.clubId, t.dueOn),
  index("claims_party_idx").on(t.partyId),
  index("claims_payer_idx").on(t.payerId),
  check("claims_ck", sql`${t.amount} > 0 AND ${t.direction} IN ('receivable', 'payable')`),
  foreignKey({ columns: [t.partyId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "claims_party_club_fk" }),
  foreignKey({ columns: [t.payerId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "claims_payer_club_fk" }),
]);

/** M29: Zeilen eines Postens; aus ihnen werden später die Buchungen. Sphäre und Steuersatz sind Kopien, damit ein Umbenennen nichts ändert. */
export const claimLines = pgTable("claim_lines", {
  id: id(),
  clubId: financeClub(),
  claimId: uuid("claim_id").notNull(),
  position: integer("position").notNull(),
  text: text("text").notNull(),
  net: cents("net").notNull(),
  tax: cents("tax").notNull(),
  taxRate: integer("tax_rate").notNull(),
  categoryId: uuid("category_id"),
  sphere: integer("sphere").notNull(),
}, (t) => [
  uniqueIndex("claim_lines_position_uq").on(t.claimId, t.position),
  index("claim_lines_category_idx").on(t.categoryId),
  foreignKey({ columns: [t.claimId, t.clubId], foreignColumns: [claims.id, claims.clubId], name: "claim_lines_claim_club_fk" }),
  foreignKey({ columns: [t.categoryId, t.clubId], foreignColumns: [financeCategories.id, financeCategories.clubId], name: "claim_lines_category_club_fk" }),
]);

/** M29: Korrektur eines Postens (Storno, Erlass, Ausbuchung), Betrag mit Vorzeichen. Zurücknehmen = Gegenzeile mit `reverses_id`. */
export const claimAdjustments = pgTable("claim_adjustments", {
  id: id(),
  clubId: financeClub(),
  claimId: uuid("claim_id").notNull(),
  kind: text("kind", { enum: ["cancellation", "correction", "waiver", "write_off"] }).notNull(),
  amount: cents("amount").notNull(),
  reason: text("reason"),
  bookedOn: date("booked_on").notNull(),
  reversesId: uuid("reverses_id").references((): AnyPgColumn => claimAdjustments.id),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("claim_adjustments_claim_idx").on(t.claimId),
  uniqueIndex("claim_adjustments_reverses_uq").on(t.reversesId).where(sql`${t.reversesId} is not null`),
  check("claim_adjustments_ck", sql`${t.amount} <> 0 AND ${t.kind} IN ('cancellation', 'correction', 'waiver', 'write_off')`),
  foreignKey({ columns: [t.claimId, t.clubId], foreignColumns: [claims.id, claims.clubId], name: "claim_adjustments_claim_club_fk" }),
]);

/** M29: Zahlung, positiv = Eingang. Rücklauf oder Korrektur = Gegenzeile mit `reverses_id`. */
export const payments = pgTable("payments", {
  id: id(),
  clubId: financeClub(),
  partyId: uuid("party_id").notNull(),
  accountId: uuid("account_id").notNull(),
  paidOn: date("paid_on").notNull(),
  amount: cents("amount").notNull(),
  text: text("text"),
  reversesId: uuid("reverses_id").references((): AnyPgColumn => payments.id),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("payments_id_club_uq").on(t.id, t.clubId),
  index("payments_party_idx").on(t.partyId),
  index("payments_club_paid_idx").on(t.clubId, t.paidOn),
  index("payments_account_idx").on(t.accountId),
  uniqueIndex("payments_reverses_uq").on(t.reversesId).where(sql`${t.reversesId} is not null`),
  check("payments_amount_ck", sql`${t.amount} <> 0`),
  foreignKey({ columns: [t.partyId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "payments_party_club_fk" }),
  foreignKey({ columns: [t.accountId, t.clubId], foreignColumns: [moneyAccounts.id, moneyAccounts.clubId], name: "payments_account_club_fk" }),
]);

/** M29: Welche Zahlung welchen Posten begleicht. Lösen = Gegenzeile mit `reverses_id`. */
export const paymentAllocations = pgTable("payment_allocations", {
  id: id(),
  clubId: financeClub(),
  paymentId: uuid("payment_id").notNull(),
  claimId: uuid("claim_id").notNull(),
  amount: cents("amount").notNull(),
  reversesId: uuid("reverses_id").references((): AnyPgColumn => paymentAllocations.id),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  index("payment_allocations_payment_idx").on(t.paymentId),
  index("payment_allocations_claim_idx").on(t.claimId),
  uniqueIndex("payment_allocations_reverses_uq").on(t.reversesId).where(sql`${t.reversesId} is not null`),
  check("payment_allocations_amount_ck", sql`${t.amount} <> 0`),
  foreignKey({ columns: [t.paymentId, t.clubId], foreignColumns: [payments.id, payments.clubId], name: "payment_allocations_payment_club_fk" }),
  foreignKey({ columns: [t.claimId, t.clubId], foreignColumns: [claims.id, claims.clubId], name: "payment_allocations_claim_club_fk" }),
]);

/** M29: Rechnung oder Storno. Entwürfe sind änderbar, ausgestellte Belege nur noch lesbar (Trigger). Absender und Empfänger sind Kopien vom Tag der Ausstellung. */
export const invoices = pgTable("invoices", {
  id: id(),
  clubId: financeClub(),
  status: text("status", { enum: ["draft", "issued"] }).notNull().default("draft"),
  kind: text("kind", { enum: ["invoice", "cancellation"] }).notNull().default("invoice"),
  number: text("number"),
  year: integer("year"),
  seq: integer("seq"),
  issuedOn: date("issued_on"),
  partyId: uuid("party_id"),
  payerId: uuid("payer_id"),
  serviceFrom: date("service_from"),
  serviceTo: date("service_to"),
  paymentDays: integer("payment_days").notNull().default(14),
  dueOn: date("due_on"),
  accountId: uuid("account_id"),
  note: text("note"),
  sender: jsonb("sender").$type<InvoiceSender>(),
  recipient: jsonb("recipient").$type<InvoiceRecipient>(),
  /** Steuer je Satz, wie auf der Rechnung gedruckt. */
  taxGroups: jsonb("tax_groups").$type<TaxGroup[]>(),
  smallBusiness: boolean("small_business").notNull().default(false),
  cashTaxation: boolean("cash_taxation").notNull().default(false),
  net: cents("net").notNull().default(0),
  tax: cents("tax").notNull().default(0),
  gross: cents("gross").notNull().default(0),
  claimId: uuid("claim_id"),
  cancelsId: uuid("cancels_id"),
  cancelReason: text("cancel_reason"),
  pdfFileId: uuid("pdf_file_id"),
  /** Zählt mit jedem Speichern des Entwurfs; ausgestellt wird nur der Stand, den die Person gesehen hat. */
  revision: integer("revision").notNull().default(1),
  /** Nach dem Einspielen einer Sicherung nacherfasst. */
  recreated: boolean("recreated").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("invoices_id_club_uq").on(t.id, t.clubId),
  uniqueIndex("invoices_club_number_uq").on(t.clubId, t.year, t.seq),
  uniqueIndex("invoices_cancels_uq").on(t.cancelsId).where(sql`${t.cancelsId} is not null`),
  uniqueIndex("invoices_claim_uq").on(t.claimId).where(sql`${t.claimId} is not null`),
  index("invoices_club_issued_idx").on(t.clubId, t.issuedOn),
  index("invoices_party_idx").on(t.partyId),
  index("invoices_payer_idx").on(t.payerId),
  check("invoices_state_ck", sql`CASE ${t.status}
    WHEN 'draft' THEN ${t.kind} = 'invoice' AND ${t.number} IS NULL AND ${t.seq} IS NULL AND ${t.issuedOn} IS NULL AND ${t.claimId} IS NULL AND ${t.cancelsId} IS NULL
    WHEN 'issued' THEN ${t.number} IS NOT NULL AND ${t.year} IS NOT NULL AND ${t.seq} IS NOT NULL AND ${t.issuedOn} IS NOT NULL AND ${t.partyId} IS NOT NULL AND ${t.sender} IS NOT NULL AND ${t.recipient} IS NOT NULL AND ${t.taxGroups} IS NOT NULL
      AND ${t.gross} = ${t.net} + ${t.tax} AND CASE ${t.kind} WHEN 'invoice' THEN ${t.claimId} IS NOT NULL AND ${t.cancelsId} IS NULL AND ${t.gross} > 0 WHEN 'cancellation' THEN ${t.claimId} IS NULL AND ${t.cancelsId} IS NOT NULL AND ${t.gross} < 0 ELSE false END
    ELSE false END`),
  foreignKey({ columns: [t.partyId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "invoices_party_club_fk" }),
  foreignKey({ columns: [t.payerId, t.clubId], foreignColumns: [financeParties.id, financeParties.clubId], name: "invoices_payer_club_fk" }),
  foreignKey({ columns: [t.accountId, t.clubId], foreignColumns: [moneyAccounts.id, moneyAccounts.clubId], name: "invoices_account_club_fk" }),
  foreignKey({ columns: [t.claimId, t.clubId], foreignColumns: [claims.id, claims.clubId], name: "invoices_claim_club_fk" }),
  foreignKey({ columns: [t.cancelsId, t.clubId], foreignColumns: [t.id, t.clubId], name: "invoices_cancels_club_fk" }),
  foreignKey({ columns: [t.pdfFileId, t.clubId], foreignColumns: [financeFiles.id, financeFiles.clubId], name: "invoices_pdf_club_fk" }),
]);

export const invoiceLines = pgTable("invoice_lines", {
  id: id(),
  clubId: financeClub(),
  invoiceId: uuid("invoice_id").notNull(),
  position: integer("position").notNull(),
  text: text("text").notNull(),
  quantity: integer("quantity").notNull(),
  /** Nettopreis je Einheit. */
  unitPrice: cents("unit_price").notNull(),
  taxRate: integer("tax_rate").notNull(),
  taxReason: text("tax_reason"),
  categoryId: uuid("category_id"),
  net: cents("net").notNull(),
  tax: cents("tax").notNull(),
}, (t) => [
  uniqueIndex("invoice_lines_position_uq").on(t.invoiceId, t.position),
  index("invoice_lines_category_idx").on(t.categoryId),
  foreignKey({ columns: [t.invoiceId, t.clubId], foreignColumns: [invoices.id, invoices.clubId], name: "invoice_lines_invoice_club_fk" }).onDelete("cascade"),
  foreignKey({ columns: [t.categoryId, t.clubId], foreignColumns: [financeCategories.id, financeCategories.clubId], name: "invoice_lines_category_club_fk" }),
]);

/** M29: Protokoll der Finanzen, zehn Jahre, unveränderlich. Name und Kennung der Person bleiben auch nach dem Löschen des Kontos stehen (§ 146 AO), deshalb kein Fremdschlüssel. */
export const financeLog = pgTable("finance_log", {
  id: id(),
  clubId: financeClub(),
  at: ts("at").notNull().defaultNow(),
  userId: uuid("user_id"),
  userName: text("user_name"),
  op: text("op").notNull(),
  subject: jsonb("subject").$type<Record<string, unknown>>().notNull(),
}, (t) => [index("finance_log_club_at_idx").on(t.clubId, t.at), index("finance_log_user_idx").on(t.userId)]);

/** M29: Antwort je `Idempotency-Key`, damit ein Doppelklick oder eine verlorene Antwort nichts doppelt schreibt. Nur Kennungen, keine Namen. */
export const financeRequests = pgTable("finance_requests", {
  clubId: financeClub(),
  key: text("key").notNull(),
  op: text("op").notNull(),
  hash: text("hash").notNull(),
  response: jsonb("response").$type<Record<string, unknown>>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.clubId, t.key] }), index("finance_requests_created_idx").on(t.createdAt)]);

/** M29: Stand je Posten (View in der Migration). `open` = Betrag + Korrekturen − Zuordnungen. */
export const claimBalances = pgView("claim_balances", {
  id: uuid("id").notNull(),
  clubId: uuid("club_id").notNull(),
  direction: text("direction", { enum: ["receivable", "payable"] }).notNull(),
  partyId: uuid("party_id").notNull(),
  payerId: uuid("payer_id"),
  amount: cents("amount").notNull(),
  issuedOn: date("issued_on").notNull(),
  dueOn: date("due_on").notNull(),
  adjusted: cents("adjusted").notNull(),
  allocated: cents("allocated").notNull(),
  open: cents("open").notNull(),
  cancelled: boolean("cancelled").notNull(),
}).existing();

/** M29: Stand je Zahlung (View in der Migration). `rest`: noch keinem Posten zugeordnet. */
export const paymentBalances = pgView("payment_balances", {
  id: uuid("id").notNull(),
  clubId: uuid("club_id").notNull(),
  partyId: uuid("party_id").notNull(),
  amount: cents("amount").notNull(),
  allocated: cents("allocated").notNull(),
  reversed: boolean("reversed").notNull(),
  rest: cents("rest").notNull(),
}).existing();
