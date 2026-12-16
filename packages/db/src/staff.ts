import { and, eq, gt, isNull, lt, lte, or, type SQL } from "drizzle-orm";
import type { Db } from "./client";
import type { Tx } from "./write";
import * as s from "./schema";

/**
 * M14: Bedingung „Trainerstab läuft zum Zeitpunkt `at`“. Einzige Stelle für diese Regel: Rechte (Lader), Empfänger,
 * Organigramm, Kader und Kontakte lesen nur laufende Einträge. Beendete bleiben als Historie, künftige sind „geplant“.
 */
export function staffActiveAt(at: Date = new Date()): SQL {
  return and(lte(s.staffAssignments.validFrom, at), or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, at)))!;
}

/** Dieselbe Regel als SQL-Text für Rohabfragen mit Alias `sa`. */
export const STAFF_ACTIVE_SQL = "sa.valid_from <= now() and (sa.valid_to is null or sa.valid_to > now())";

/** Bedingung „nicht beendet“ (läuft oder geplant). Für Listen, die auch künftige Einträge zeigen. */
export function staffNotEndedAt(at: Date = new Date()): SQL {
  return or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, at))!;
}

export interface StaffEntryInput { userId: string; teamId: string; role: (typeof s.staffRoleEnum.enumValues)[number]; title?: string | null; validFrom?: Date; validTo?: Date | null }

/**
 * M14: Trainerstab-Eintrag anlegen, wenn sich derselbe Zeitraum nicht mit einem vorhandenen Eintrag derselben Person in derselben
 * Funktion überschneidet. Überschneidung = schon da (idempotent, `false`). Einzige Stelle für Einladung, Stammdaten und Saisonwechsel.
 */
export async function addStaffEntry(q: Db | Tx, x: StaffEntryInput): Promise<boolean> {
  const from = x.validFrom ?? new Date();
  const to = x.validTo ?? null;
  const overlap = await q.select({ id: s.staffAssignments.id }).from(s.staffAssignments).where(and(
    eq(s.staffAssignments.userId, x.userId), eq(s.staffAssignments.teamId, x.teamId), eq(s.staffAssignments.role, x.role),
    or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, from)),
    to ? lt(s.staffAssignments.validFrom, to) : undefined,
  )).limit(1);
  if (overlap.length) return false;
  // ON CONFLICT DO NOTHING greift auch beim Ausschlusszwang staff_no_overlap: zwei gleichzeitige Anfragen ergeben keinen 500er.
  const rows = await q.insert(s.staffAssignments).values({ userId: x.userId, teamId: x.teamId, role: x.role, title: x.title ?? null, validFrom: from, validTo: to })
    .onConflictDoNothing().returning({ id: s.staffAssignments.id });
  return rows.length > 0;
}
