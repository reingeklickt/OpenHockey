import { z } from "zod";
import { daySchema } from "./schemas";

/** M23 Teil A: Spielerpass eines Verbands. Er gehört dem Spieler, nicht einem Anschluss, und übersteht so den Wechsel des Systems. */
export const PASS_EXPIRES_SOON_DAYS = 30;
/** Abgelaufene Pässe: 12 Monate nach dem letzten gültigen Tag, dann gelöscht (Löschkonzept, Zeile `spielerpass`). */
export const PASS_RETENTION_DAYS = 365;

/** Leerraum in der Mitte zählt nicht als Unterschied: „12  34“ und „12 34“ sind dieselbe Nummer. */
const oneLine = (max: number) => z.string().transform((v) => v.trim().replace(/\s+/g, " ")).pipe(z.string().min(1).max(max));
const day = daySchema.nullish().transform((v) => v ?? null);
export const passSchema = z.object({
  association: oneLine(100),
  /** Text, damit führende Nullen bleiben. */
  number: oneLine(40),
  validFrom: day,
  /** `null` = unbefristet. */
  validTo: day,
}).strict().refine((v) => !v.validFrom || !v.validTo || v.validTo >= v.validFrom, { message: "Ende darf nicht vor dem Beginn liegen", path: ["validTo"] });

export const PASS_STATUSES = ["valid", "expiring", "expired", "upcoming"] as const;
export type PassStatus = (typeof PASS_STATUSES)[number];
export interface PassPeriod { validFrom: string | null; validTo: string | null }

/** Stand eines Passes am Tag `today` (YYYY-MM-DD, Vereinszeit); beide Grenzen zählen mit. */
export function passStatus(p: PassPeriod, today: string): PassStatus {
  if (p.validTo && p.validTo < today) return "expired";
  if (p.validFrom && p.validFrom > today) return "upcoming";
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + PASS_EXPIRES_SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
  return p.validTo && p.validTo <= soon ? "expiring" : "valid";
}

/** Hinweis im Kader: nur, wenn heute kein Pass gilt. Ein gültiger Pass genügt, auch neben einem abgelaufenen. */
export function passHint(passes: readonly PassPeriod[], today: string): "missing" | "expired" | null {
  if (passes.length === 0) return "missing";
  const all = passes.map((p) => passStatus(p, today));
  return all.includes("expired") && !all.includes("valid") && !all.includes("expiring") ? "expired" : null;
}
