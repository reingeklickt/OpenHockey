import { z } from "zod";
import { daySchema } from "./schemas";

/**
 * M22 Partner des Vereins: externe Stellen (Physiopraxis, Hallenbetreiber, Kooperationsverein) mit Ansprechpersonen und
 * Absprachen. Rechte vergibt weiter nur die Gruppe; ein Partner gibt selbst niemandem Zugang (docs/M22-Plan.md).
 * `kind` ist Text: die Vorschläge unten werden übersetzt, eigene Arten erscheinen wörtlich.
 */
export const PARTNER_KINDS = ["physio", "venue", "club", "sponsor", "supplier", "association", "school", "media", "travel", "other"] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];
export const AGREEMENT_KINDS = ["cooperation", "privacy", "venue_use", "recordings", "sponsoring", "other"] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];
/** `managers`: nur mit Partner-Rechten; `club`: Partner und Ansprechpersonen (nie Absprachen) auch in „Wer ist wer“. */
export const PARTNER_VISIBILITIES = ["managers", "club"] as const;
export type PartnerVisibility = (typeof PARTNER_VISIBILITIES)[number];
export const AGREEMENT_STATUSES = ["draft", "active", "ended"] as const;
export type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];

/** Löschfrist nach dem Ende (D2, Nico 22.12.): 12 Monate, wie das Archiv nach Vereinsaustritt. */
export const PARTNER_RETENTION_DAYS = 365;
/** So viele Tage vor dem Ablauf weist die Liste auf eine Absprache hin. */
export const AGREEMENT_EXPIRES_SOON_DAYS = 30;

const text = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable().optional();
const kind = z.string().trim().min(1).max(40);
const website = z.string().trim().max(300).refine((v) => v === "" || (/^https?:\/\//i.test(v) && URL.canParse(v)), { message: "Webseite bitte mit https:// angeben" })
  .transform((v) => (v === "" ? null : v)).nullable().optional();
const email = z.union([z.literal("").transform(() => null), z.string().trim().toLowerCase().email().max(200)]).nullable().optional();
const day = daySchema.nullable().optional();

const partnerFields = {
  name: z.string().trim().min(1).max(120),
  kind,
  description: text(1000),
  website,
  address: text(300),
  startsOn: day,
};
export const partnerSchema = z.object({ ...partnerFields, visibility: z.enum(PARTNER_VISIBILITIES).default("managers") }).strict();
/** Ein Ende setzt nur „Beenden“ (mit Folgen für Amtszeiten); hier lässt es sich höchstens aufheben. */
export const partnerUpdateSchema = z.object({ ...partnerFields, visibility: z.enum(PARTNER_VISIBILITIES), endsOn: z.null() }).partial().strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** `endsOn`: ab Beginn dieses Tages ist die Partnerschaft beendet, wie das Ende einer Amtszeit. */
export const partnerEndSchema = z.object({ endsOn: daySchema, endMemberships: z.boolean() }).strict();

const contactFields = {
  name: z.string().trim().min(1).max(120),
  role: text(80),
  phone: text(40),
  email,
  note: text(500),
  /** Konto im Verein, falls die Person auch in OpenHockey arbeitet. */
  userId: z.string().uuid().nullable().optional(),
  sort: z.number().int().min(0).max(999).optional(),
  /** Ab diesem Tag nicht mehr zuständig („früher“). */
  endsOn: day,
};
export const partnerContactSchema = z.object(contactFields).strict();
export const partnerContactUpdateSchema = z.object(contactFields).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** Einladung einer Ansprechperson in eine Gruppe dieses Partners. */
export const partnerInviteSchema = z.object({ groupId: z.string().uuid(), functionId: z.string().uuid().nullable().default(null) }).strict();

const agreementFields = {
  kind,
  title: z.string().trim().min(1).max(120),
  validFrom: day,
  validTo: day,
  /** Bewusst ohne Beträge: Geld gehört in die Kasse des Vereins. */
  content: text(5000),
  /** Ablageort des Originals, z. B. „Ordner Vorstand“ oder ein Link. */
  filedAt: text(300),
  status: z.enum(AGREEMENT_STATUSES),
};
export const partnerAgreementSchema = z.object({ ...agreementFields, status: agreementFields.status.default("active") }).strict();
export const partnerAgreementUpdateSchema = z.object(agreementFields).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** Beendet ab Beginn des Tages `endsOn` (Partner und Ansprechpersonen). */
export const hasEnded = (endsOn: string | null, today: string) => endsOn !== null && endsOn <= today;

/** Hinweis an einer laufenden Absprache: `validTo` ist ihr letzter gültiger Tag. */
export function agreementHint(x: { status: AgreementStatus; validTo: string | null }, today: string): "expired" | "expiring" | null {
  if (x.status !== "active" || !x.validTo) return null;
  if (x.validTo < today) return "expired";
  return (Date.parse(x.validTo) - Date.parse(today)) / 86_400_000 <= AGREEMENT_EXPIRES_SOON_DAYS ? "expiring" : null;
}
