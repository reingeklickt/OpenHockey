import { z } from "zod";
import { addressEntryUpdateSchema } from "./members";
import { daySchema } from "./schemas";

/** M27 Teil C: Mitgliederbereich (docs/Mitglieder-Plan.md, Abschnitte 5 bis 7). Regeln, die API und Oberfläche teilen. */

/** Entschiedene Anträge bleiben für Rückfragen so lange (Plan Abschnitt 6). */
export const MEMBER_REQUEST_RETENTION_DAYS = 90;
export const MAX_CONSENT_PURPOSES = 20;

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(60);
const note = z.string().trim().max(500).transform((v) => v || null).nullable().optional();

/** Was ein Mitglied sofort selbst ändert. Strict: Name, Geburtsdatum und Mitgliedsart gehen nur als Antrag. */
export const selfUpdateSchema = z.object(addressEntryUpdateSchema.shape).pick({ street: true, postalCode: true, city: true, country: true, email: true, phone: true, extra: true })
  .strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** Beim Austritt ist `on` der gewünschte letzte Tag der Mitgliedschaft. */
export const memberRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("name"), firstName: name, lastName: name }).strict(),
  z.object({ kind: z.literal("birth_date"), birthDate: daySchema.refine((d) => d >= "1900-01-01" && d <= new Date().toISOString().slice(0, 10), "Ungültiges Datum") }).strict(),
  z.object({ kind: z.literal("type"), typeId: uuid }).strict(),
  z.object({ kind: z.literal("area"), areaId: uuid, join: z.boolean() }).strict(),
  z.object({ kind: z.literal("exit"), on: daySchema }).strict(),
]);
export type MemberRequestInput = z.output<typeof memberRequestSchema>;
export type MemberRequestKind = MemberRequestInput["kind"];
/** Gespeicherter Inhalt eines Antrags ohne die Art. */
export interface MemberRequestWanted { firstName?: string; lastName?: string; birthDate?: string; typeId?: string; areaId?: string; join?: boolean; on?: string }

/** `effectiveOn`: ab wann die Mitgliedsart oder Abteilung gilt, beim Verlassen und beim Austritt der letzte Tag. */
export const memberDecisionSchema = z.object({ accept: z.boolean(), effectiveOn: daySchema.optional(), note }).strict()
  .refine((v) => v.accept || !!v.note, { message: "Bitte kurz begründen, warum der Antrag abgelehnt wird" });

/** E-Mail für die Einladung; leer: die am Eintrag. */
export const entryInviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200).optional() }).strict();

const purposeText = z.string().trim().min(20).max(5000);
export const consentPurposeSchema = z.object({ name, text: purposeText }).strict();
export const consentPurposeUpdateSchema = z.object({ name, text: purposeText, archived: z.boolean() }).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });
/** `version`: die Fassung, die auf dem Bildschirm stand. Hat der Verein sie inzwischen geändert, lehnt die API ab. */
export const entryConsentSchema = z.object({ given: z.literal(true), version: z.number().int().min(1) }).strict().or(z.object({ given: z.literal(false) }).strict());

export interface MemberAccess {
  /** Der eigene Eintrag oder der eines Kindes unter 18. */
  as: "self" | "guardian";
  /** Alter des Mitglieds, `null` ohne Geburtsdatum. */
  age: number | null;
  /** Ab diesem Alter darf ein Kind mit eigenem Konto Anschrift und Kontakt selbst ändern (M7). */
  ageLimit: number;
  /** Anschrift und Kontakt des Kindes sind für dieses Elternteil nur „hinterlegt“ (F12). */
  contactHidden: boolean;
}
/** Was das Konto an diesem Eintrag darf. Unter 18 stellen nur gesetzliche Vertretungen Anträge. */
export function memberRights(x: MemberAccess) {
  const minor = x.age !== null && x.age < 18;
  return {
    edit: x.as === "guardian" ? true : !minor || x.age! >= x.ageLimit,
    editContact: x.as === "guardian" ? !x.contactHidden : !minor || x.age! >= x.ageLimit,
    request: x.as === "guardian" || !minor,
    consent: x.as === "guardian" || !minor || x.age! >= x.ageLimit,
  };
}

/**
 * Gilt die Einwilligung? Erwachsene entscheiden selbst, unter der Altersgrenze eine gesetzliche Vertretung. Dazwischen braucht es die
 * Vertretung und, wenn das Kind ein eigenes Konto hat, auch das Kind selbst.
 */
export function consentValid(given: { self: boolean; guardian: boolean }, age: number | null, ageLimit: number, ownAccount: boolean): boolean {
  if (age === null || age >= 18) return given.self;
  return given.guardian && (age < ageLimit || !ownAccount || given.self);
}

interface Contact { street: string | null; postalCode: string | null; city: string | null; country: string }
const flat = (x: Contact) => [x.street, x.postalCode, x.city, x.country].map((v) => (v ?? "").toLowerCase().replace(/str(aße|asse|\.)/g, "str").replace(/[^\p{L}\p{N}]/gu, "")).join("|");
const known = (x: Contact) => !!(x.street || x.postalCode || x.city);
/**
 * Getrennte Eltern (F12): Sieht dieses Elternteil die Anschrift des Kindes? Nur mit eigenem Eintrag als sorgeberechtigte Person. Gibt es
 * weitere (`others`, `null`: ohne bekannten Eintrag), dann nur, wenn Kind und alle bekannten
 * Sorgeberechtigten dieselbe Anschrift haben. Der Umzug einer Person wird so nie über das Kind bekannt.
 */
export function guardianSeesAddress(child: Contact & { hideAddress: boolean }, mine: Contact | null, others: readonly (Contact | null)[]): boolean {
  if (child.hideAddress || !mine) return false;
  if (!others.length) return true;
  return known(mine) && flat(child) === flat(mine) && others.every((o) => !o || !known(o) || flat(o) === flat(mine));
}
