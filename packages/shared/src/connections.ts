import { z } from "zod";
import { localDate } from "./time";

/**
 * M23 Teil B: Anschlüsse an fremde Systeme (Verbandssystem u. a., docs/M23-Plan.md). Hier stehen das neutrale Format, in das jeder
 * Anbieter übersetzt, und der Vergleich mit dem eigenen Stand. Der Abruf ändert nie Termine oder Spiele, er macht nur Vorschläge.
 */

/** Angaben, die ein Anbieter vom Verein braucht. Alle werden verschlüsselt gespeichert und nie wieder ausgegeben. */
export type ConnectionCredentialKey = "apiKey";
export type ConnectionCredentials = Partial<Record<ConnectionCredentialKey, string>>;

/** Spiel beim Anbieter, aus Sicht des zugeordneten Teams. Personen kommen darin nicht vor. */
export const remoteGameSchema = z.object({
  id: z.string().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString()),
  /** false: Der Tag steht fest, die Uhrzeit noch nicht. */
  timeConfirmed: z.boolean(),
  opponent: z.string().trim().min(1).max(80),
  /** true = Heimspiel, false = Auswärts, null = neutral. */
  home: z.boolean().nullable(),
  location: z.string().trim().max(200).nullable().transform((v) => v || null),
  competition: z.string().trim().max(80).nullable().transform((v) => v || null),
  status: z.enum(["planned", "final", "cancelled"]),
  score: z.object({ goalsFor: z.number().int().min(0).max(99), goalsAgainst: z.number().int().min(0).max(99), overtime: z.enum(["ot", "so"]).nullable() })
    // Nach Verlängerung oder Penaltyschießen steht es genau ein Tor auseinander (`gamePatchSchema`); sonst zählt nur der Endstand.
    .transform((v) => (Math.abs(v.goalsFor - v.goalsAgainst) === 1 ? v : { ...v, overtime: null })).nullable(),
});
export type RemoteGame = z.output<typeof remoteGameSchema>;

export const remoteTeamSchema = z.object({ id: z.string().min(1).max(200), name: z.string().trim().min(1).max(120) });
export type RemoteTeam = z.output<typeof remoteTeamSchema>;

export const PROPOSAL_KINDS = ["new", "changed", "cancelled", "missing"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const PROPOSAL_FIELDS = ["time", "opponent", "home", "location", "competition", "result"] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];

/** Stand des Spiels in OpenHockey. */
export interface OwnGame {
  startsAt: string;
  opponent: string;
  home: boolean | null;
  location: string;
  competition: string | null;
  /** Endstand eingetragen, beendet oder Ereignisse erfasst: Ein Ergebnis von außen überschreibt das nie. */
  recorded: boolean;
  /** Spiel oder Termin abgesagt. */
  cancelled: boolean;
  /** Mehrere Spiele teilen den Termin: Der Ort gehört dem Turnier. */
  tournament: boolean;
}

export interface ProposalChange {
  field: ProposalField;
  /** Der eigene Wert weicht vom zuletzt übernommenen ab: jemand hat ihn von Hand geändert. Dann ist das Feld nicht vorgewählt. */
  manual: boolean;
}

/** Steht die Uhrzeit beim Anbieter noch nicht fest, zählt nur der Tag. */
const sameTime = (remote: Pick<RemoteGame, "startsAt" | "timeConfirmed">, other: string, tz: string) => (remote.timeConfirmed
  ? remote.startsAt === new Date(other).toISOString()
  : localDate(new Date(remote.startsAt), tz) === localDate(new Date(other), tz));
const same = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
const sameScore = (a: RemoteGame["score"], b: RemoteGame["score"]) => a?.goalsFor === b?.goalsFor && a?.goalsAgainst === b?.goalsAgainst && a?.overtime === b?.overtime;

/** Hat sich beim Anbieter seit `base` etwas geändert? `scheduleOnly`: Ergebnis und Status zählen nicht. */
export function sameRemoteGame(remote: RemoteGame, base: RemoteGame, tz: string, scheduleOnly = false): boolean {
  return sameTime(remote, base.startsAt, tz) && same(remote.opponent, base.opponent) && remote.home === base.home && same(remote.location, base.location)
    && same(remote.competition, base.competition) && (scheduleOnly || (remote.status === base.status && sameScore(remote.score, base.score)));
}

/** Felder, die sich beim Anbieter seit der letzten Übernahme geändert haben und hier noch anders stehen. */
export function proposalChanges(own: OwnGame, accepted: RemoteGame, remote: RemoteGame, tz: string): ProposalChange[] {
  const out: ProposalChange[] = [];
  const add = (field: ProposalField, manual = false) => out.push({ field, manual });
  if (!sameTime(remote, accepted.startsAt, tz) && !sameTime(remote, own.startsAt, tz)) add("time", new Date(own.startsAt).getTime() !== new Date(accepted.startsAt).getTime());
  if (!same(remote.opponent, accepted.opponent) && !same(remote.opponent, own.opponent)) add("opponent", !same(own.opponent, accepted.opponent));
  if (remote.home !== accepted.home && remote.home !== own.home) add("home", own.home !== accepted.home);
  // Nennt der Anbieter keinen Ort oder Wettbewerb mehr, bleibt der eigene stehen.
  if (remote.location && !own.tournament && !same(remote.location, accepted.location) && !same(remote.location, own.location)) add("location", accepted.location !== null && !same(own.location, accepted.location));
  if (remote.competition && !same(remote.competition, accepted.competition) && !same(remote.competition, own.competition)) add("competition", !same(own.competition, accepted.competition));
  if (remote.status === "final" && remote.score && !own.recorded) add("result");
  return out;
}

/** Eigener Stand im Format des Anbieters: Ausgangspunkt, wenn ein vorhandenes Spiel verknüpft wird. */
export const ownAsRemote = (own: OwnGame, id: string): RemoteGame => ({
  id, startsAt: new Date(own.startsAt).toISOString(), timeConfirmed: true, opponent: own.opponent, home: own.home, location: own.location, competition: own.competition,
  status: own.cancelled ? "cancelled" : "planned", score: null,
});

export interface GameLinkState {
  /** Verknüpftes Spiel, `null` solange nichts übernommen ist oder das Spiel hier gelöscht wurde. */
  own: OwnGame | null;
  accepted: RemoteGame | null;
  dismissedKind: ProposalKind | null;
  dismissed: RemoteGame | null;
}
/** `settled`: Der neue Stand gilt ohne Rückfrage als übernommen, weil hier schon alles so steht. */
export interface ProposalDecision { kind: ProposalKind | null; settled?: true }

/** Was aus dem Stand beim Anbieter folgt. `remote` null: Das Spiel steht dort nicht mehr. */
export function decideProposal(link: GameLinkState, remote: RemoteGame | null, tz: string, now: Date): ProposalDecision {
  const { own, accepted, dismissedKind, dismissed } = link;
  if (!own || !accepted) {
    // Noch nicht übernommen, abgelehnt oder hier gelöscht. Ein neues Ergebnis allein bringt ein abgelehntes Spiel nicht zurück.
    const base = dismissed ?? accepted;
    if (!remote || remote.status === "cancelled" || (base && sameRemoteGame(remote, base, tz, true))) return { kind: null };
    return { kind: "new" };
  }
  if (!remote || remote.status === "cancelled") {
    const kind = remote ? "cancelled" as const : "missing" as const;
    // Ein gespieltes Spiel, das der Anbieter nicht mehr zeigt, ist kein Fall für den Trainerstab.
    return { kind: own.cancelled || dismissedKind === kind || (!remote && new Date(own.startsAt) < now) ? null : kind };
  }
  // Hier abgesagt, beim Anbieter weiter geplant: Das entscheidet der Trainerstab am Termin.
  if (own.cancelled) return { kind: null };
  if (sameRemoteGame(remote, accepted, tz) || (dismissedKind === "changed" && dismissed && sameRemoteGame(remote, dismissed, tz))) return { kind: null };
  return proposalChanges(own, accepted, remote, tz).length ? { kind: "changed" } : { kind: null, settled: true };
}

/** Wörter, die viele Vereinsnamen gemeinsam haben und deshalb nichts über den Gegner sagen. */
const COMMON = new Set(["eishockey", "hockey", "club", "verein", "junioren", "jugend", "knaben", "schüler", "schueler", "damen", "herren", "nachwuchs", "team", "mannschaft"]);
const words = (name: string) => new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !COMMON.has(w)));

/** Könnten zwei Schreibweisen denselben Gegner meinen („EV Nordstadt 1b“, „Nordstadt Ib“)? Ein sicheres Erkennen gibt es nicht. */
export function similarOpponent(a: string, b: string): boolean {
  if (same(a, b)) return true;
  const other = words(b);
  return [...words(a)].some((w) => other.has(w));
}

/** Hat das Team vielleicht schon dieses Spiel? Am selben Tag jedes, in den sieben Tagen davor und danach eines mit ähnlichem Gegner. */
export function maybeSameGame(remote: Pick<RemoteGame, "startsAt" | "opponent">, own: { startsAt: string; opponent: string }, tz: string): boolean {
  const a = new Date(remote.startsAt), b = new Date(own.startsAt);
  return localDate(a, tz) === localDate(b, tz) || (Math.abs(a.getTime() - b.getTime()) <= 7 * 24 * 3600_000 && similarOpponent(remote.opponent, own.opponent));
}

const secret = z.string().trim().min(1, "Pflichtfeld").max(500).regex(/^[\x21-\x7e]+$/, "Nur Buchstaben, Ziffern und Zeichen ohne Leerzeichen");
const credentialsSchema = z.object({ apiKey: secret }).partial().strict();
export const connectionSchema = z.object({
  provider: z.string().max(40), name: z.string().trim().min(1).max(80), credentials: credentialsSchema,
  /** Tag der schriftlichen Bestätigung (Liga, Verband). Pflicht zum Einschalten, wenn der Anbieter sie verlangt. */
  approvedOn: z.iso.date().nullable().default(null), enabled: z.boolean().default(false),
}).strict();
export const connectionPatchSchema = z.object({
  name: z.string().trim().min(1).max(80), credentials: credentialsSchema, approvedOn: z.iso.date().nullable(), enabled: z.boolean(),
}).partial().strict();
export const connectionTeamLinksSchema = z.object({
  links: z.array(z.object({ teamId: z.uuid(), competitionId: z.string().trim().min(1).max(200), remoteTeamId: z.string().min(1).max(200), label: z.string().trim().min(1).max(200) }).strict()).max(200),
}).strict();

const proposalRef = { id: z.uuid(), /** Stand, den die Person gesehen hat. Hat sich etwas geändert, wird nichts übernommen (409). */ state: z.string().max(64) };
/** Uhrzeit von Hand, wenn sie beim Anbieter noch offen ist. */
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit als HH:MM angeben").optional();
export const applyProposalsSchema = z.object({
  items: z.array(z.discriminatedUnion("action", [
    /** `separate`: Es gibt ein ähnliches Spiel, dieses hier ist trotzdem ein eigenes. */
    z.object({ ...proposalRef, action: z.literal("create"), time: clock, separate: z.boolean().default(false) }).strict(),
    z.object({ ...proposalRef, action: z.literal("link"), gameId: z.uuid() }).strict(),
    z.object({ ...proposalRef, action: z.literal("update"), fields: z.array(z.enum(PROPOSAL_FIELDS)).min(1).max(PROPOSAL_FIELDS.length), time: clock }).strict(),
  ])).min(1).max(200),
  /** Trotz belegter Halle übernehmen (nach der Warnung). */
  allowConflict: z.boolean().default(false),
}).strict();
export type ApplyProposal = z.output<typeof applyProposalsSchema>["items"][number];
export const dismissProposalsSchema = z.object({ items: z.array(z.object(proposalRef).strict()).min(1).max(200) }).strict();
