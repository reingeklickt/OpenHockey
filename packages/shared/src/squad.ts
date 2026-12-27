import { z } from "zod";

/**
 * M14: Kaderzugehörigkeit. Stammteam (höchstens eines gleichzeitig), Zweitteam oder Gast; je Zugehörigkeit „alle Termine“
 * oder „nur nominiert“ (Standard bei Zweitteam und Gast, Nico 16.12.).
 */
export const MEMBERSHIP_KINDS = ["primary", "secondary", "guest"] as const;
export type MembershipKind = (typeof MEMBERSHIP_KINDS)[number];
export const EVENTS_SCOPES = ["all", "nominated"] as const;
export type EventsScope = (typeof EVENTS_SCOPES)[number];
export const MEMBERSHIP_KIND_DE: Record<MembershipKind, string> = { primary: "Stammteam", secondary: "Zweitteam", guest: "Gast" };
export const EVENTS_SCOPE_DE: Record<EventsScope, string> = { all: "alle Termine", nominated: "nur nominierte Termine" };
export const defaultEventsScope = (kind: MembershipKind): EventsScope => (kind === "primary" ? "all" : "nominated");

/** Eine Zugehörigkeit, wie die Regel „eingeladen“ sie braucht. */
export interface InviteMembership { teamId: string; validFrom: Date; validTo: Date | null; eventsScope: EventsScope }

/**
 * M14: Regel „eingeladen“ als reine Funktion. Spiegel der SQL-Fassung `invitedSql` in packages/db/src/events.ts
 * (ein Test vergleicht beide). Eingeladen ist, wer zum Terminbeginn im Team ist und (a) „alle Termine“ gilt und der Termin
 * keine Teilgruppe hat oder er in der Teilgruppe ist, oder (b) zu diesem Termin nominiert ist.
 * Bei Terminen nur für Nominierte zählt allein (b).
 */
export function invitedBy(
  ev: { teamId: string; subgroupId: string | null; nominatedOnly?: boolean; startsAt: Date },
  p: { memberships: InviteMembership[]; subgroupIds: readonly string[]; nominated: boolean },
): boolean {
  return p.memberships.some((m) => m.teamId === ev.teamId && m.validFrom <= ev.startsAt && (m.validTo === null || m.validTo > ev.startsAt)
    && ((m.eventsScope === "all" && !ev.nominatedOnly && (ev.subgroupId === null || p.subgroupIds.includes(ev.subgroupId))) || p.nominated));
}

const subgroupName = z.string().trim().min(1).max(60);
export const subgroupSchema = z.object({ name: subgroupName, playerIds: z.array(z.string().uuid()).max(200).default([]) }).strict();
export const subgroupUpdateSchema = z.object({ name: subgroupName.optional(), playerIds: z.array(z.string().uuid()).max(200).optional(), sort: z.number().int().min(0).max(1000).optional() }).strict();
/** Nominierungen eines Termins: ganze Liste (ersetzt). */
/** `expected`: Nominierte, wie die Seite sie geladen hat. Weichen sie ab, lehnt der Server mit 409 ab. */
export const nominationsSchema = z.object({ playerIds: z.array(z.string().uuid()).max(200), expected: z.array(z.string().uuid()).max(500).optional() }).strict();
