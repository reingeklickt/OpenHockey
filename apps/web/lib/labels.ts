import {
  ATTENDANCE_DE, COMPETITION_KIND_DE, EVENT_ROLE_DE, EVENTS_SCOPE_DE, GAME_EVENT_TYPE_DE, GAME_STATUS_DE, LINEUP_SLOT_DE, LIVE_BUTTON_DE, LOAN_DE,
  BODY_KINDS, MEMBERSHIP_KIND_DE, PENALTY_KIND_DE, TEST_GROUP_DE, TEST_PICK_DE, TEST_VALUE_TYPE_DE, POSITION_DE, ROLE_DE, SELF_EDIT_DE, SHOOTS_DE, SHOT_RESULT_DE, STAFF_ROLE_DE, STRENGTH_DE, VENUE_KIND_DE,
} from "@openhockey/shared";
import { tx } from "./locale";

/**
 * Feste Bezeichnungen (Terminart, Position, Rolle …) in der Sprache der Seite. Die Schlüssel kommen aus den deutschen Listen
 * in `packages/shared` (die die API für Mails und Prüfungen nutzt), die Texte aus `labels.*` der Sprachdateien.
 * Verhält sich wie ein Objekt: `POSITION_L[k]`, `Object.entries(POSITION_L)`.
 */
function localized<K extends string>(ns: string, keys: readonly K[]): Readonly<Record<K, string>> {
  return localizedAt(`labels.${ns}`, keys);
}

/** Wie `localized`, aber mit vollem Namensraum (für Listen, die nur eine Seite braucht). */
export function localizedAt<K extends string>(ns: string, keys: readonly K[]): Readonly<Record<K, string>> {
  const t = (k: string) => (tx() as unknown as (key: string) => string)(`${ns}.${k}`);
  return new Proxy({} as Record<K, string>, {
    get: (_, k) => (typeof k === "string" && (keys as readonly string[]).includes(k) ? t(k) : undefined),
    has: (_, k) => typeof k === "string" && (keys as readonly string[]).includes(k),
    ownKeys: () => [...keys],
    getOwnPropertyDescriptor: (_, k) => (typeof k === "string" && (keys as readonly string[]).includes(k) ? { enumerable: true, configurable: true, value: t(k) } : undefined),
  });
}
const keysOf = <K extends string>(o: Readonly<Record<K, string>>) => Object.keys(o) as K[];

export const TYPE_DE_KEYS = ["training", "game", "tournament"] as const;
export const TYPE_L = localized("eventType", TYPE_DE_KEYS) as Readonly<Record<string, string>>;
export const STATUS_L = localized("rsvpStatus", ["yes", "no", "maybe", "open"] as const) as Readonly<Record<string, string>>;
export const GAME_EVENT_TYPE_L = localized("gameEventType", keysOf(GAME_EVENT_TYPE_DE));
export const PENALTY_KIND_L = localized("penaltyKind", keysOf(PENALTY_KIND_DE));
export const STRENGTH_L = localized("strength", keysOf(STRENGTH_DE));
export const SHOT_RESULT_L = localized("shotResult", keysOf(SHOT_RESULT_DE));
export const EVENT_ROLE_L = localized("eventRole", keysOf(EVENT_ROLE_DE));
export const COMPETITION_KIND_L = localized("competitionKind", keysOf(COMPETITION_KIND_DE));
export const GAME_STATUS_L = localized("gameStatus", keysOf(GAME_STATUS_DE));
export const LINEUP_SLOT_L = localized("lineupSlot", keysOf(LINEUP_SLOT_DE));
/** Zusatz am Ergebnis: nach Verlängerung oder Penaltyschießen. */
export const OVERTIME_L = localized("overtime", ["ot", "so"] as const);
export const TEST_PICK_L = localized("testPick", keysOf(TEST_PICK_DE));
export const TEST_GROUP_L = localized("testGroup", keysOf(TEST_GROUP_DE));
export const TEST_VALUE_TYPE_L = localized("testValueType", keysOf(TEST_VALUE_TYPE_DE));
/** Bezeichnung der Körpermaße (Einheit bleibt cm/kg). */
export const BODY_KIND_L = localized("bodyKind", BODY_KINDS);
export const ROLE_L = localized("role", keysOf(ROLE_DE));
export const STAFF_ROLE_L = localized("role", keysOf(STAFF_ROLE_DE));
export const POSITION_L = localized("position", keysOf(POSITION_DE));
export const SHOOTS_L = localized("shoots", keysOf(SHOOTS_DE));
export const SELF_EDIT_L = localized("selfEdit", keysOf(SELF_EDIT_DE));
export const LOAN_L = localized("loan", keysOf(LOAN_DE));
export const VENUE_KIND_L = localized("venueKind", keysOf(VENUE_KIND_DE));
export const MEMBERSHIP_KIND_L = localized("membershipKind", keysOf(MEMBERSHIP_KIND_DE));
export const EVENTS_SCOPE_L = localized("eventsScope", keysOf(EVENTS_SCOPE_DE));
export const LIVE_BUTTON_L = localized("liveButton", keysOf(LIVE_BUTTON_DE));
/** Wochentage Montag bis Sonntag (Index 0 = Montag, wie `WEEKDAY_DE`). */
export const weekdayL = (): string[] => [1, 2, 3, 4, 5, 6, 7].map((d) => (tx() as unknown as (key: string) => string)(`labels.weekday.${d}`));
export const ATTENDANCE_L = localized("attendance", keysOf(ATTENDANCE_DE));
/** Kurzform der Antwort (Zusage, Vielleicht, Absage), z. B. in der Aufstellung. */
export const RSVP_SHORT_L = localized("rsvpShort", ["yes", "maybe", "no"] as const) as Readonly<Record<string, string>>;
/** Anwesenheit als Auswahl (Großschreibung), Reihenfolge wie angezeigt. */
export const ATTENDANCE_OPTION_L = localized("attendanceOption", ["present", "excused", "unexcused"] as const);

/**
 * Funktionen im Trainerstab und eigene Bezeichnung als ein Text. Sagt die Bezeichnung dasselbe wie die Funktion
 * („Cheftrainer“, „Betreuung“ neben „Betreuer“), steht sie nur einmal da.
 */
export function functionText(roles: string[], title: string | null | undefined): string {
  const stem = (x: string) => x.trim().toLocaleLowerCase().replace(/[^\p{L}]/gu, "").replace(/(innen|ung|in|er)$/u, "");
  const own = title?.trim();
  return [...roles, ...(own && !roles.some((r) => stem(r) === stem(own)) ? [own] : [])].join(", ");
}
