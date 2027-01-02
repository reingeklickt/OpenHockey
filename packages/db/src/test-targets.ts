import { asc, eq, inArray } from "drizzle-orm";
import { DEFAULT_AGE_CLASSES, type AgeClass, type TargetPosition, type TargetRow, type TestAgeBasis } from "@openhockey/shared";
import type { Db } from "./client";
import * as s from "./schema";
import type { Tx } from "./write";

/**
 * M21 Teil A (docs/M21-Plan.md): Richtwerte, Altersbezug und Altersklassen an einer Stelle, damit Katalog, Profil, Teamvergleich und
 * Soll-Ist-Auswertung dieselbe Einstufung rechnen.
 */

/** Richtwerte je Test (keine Personendaten), nach Alter sortiert. */
export async function targetsOf(q: Db | Tx, metricIds: string[]): Promise<Map<string, TargetRow[]>> {
  const out = new Map<string, TargetRow[]>();
  if (!metricIds.length) return out;
  const rows = await q.select().from(s.metricTargets).where(inArray(s.metricTargets.metricId, metricIds))
    .orderBy(asc(s.metricTargets.ageFrom), asc(s.metricTargets.position), asc(s.metricTargets.areaId));
  for (const r of rows) {
    out.set(r.metricId, [...(out.get(r.metricId) ?? []), {
      ageFrom: r.ageFrom, ageTo: r.ageTo, value: Number(r.value), minValue: r.minValue === null ? null : Number(r.minValue),
      position: r.position as TargetPosition, areaId: r.areaId, label: r.label,
    }]);
  }
  return out;
}

/** Vereinseinstellungen der Leistungsdiagnostik (ohne Zeile: Jahrgang und Standardraster). */
export async function testClubSettings(q: Db | Tx, clubId: string): Promise<{ ageBasis: TestAgeBasis; ageClasses: AgeClass[]; custom: boolean }> {
  const [cs] = await q.select({ basis: s.clubSettings.testAgeBasis, classes: s.clubSettings.ageClasses }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const custom = !!cs?.classes?.length;
  return { ageBasis: (cs?.basis as TestAgeBasis | undefined) ?? "class", ageClasses: custom ? cs!.classes! : [...DEFAULT_AGE_CLASSES], custom };
}

export interface TeamContext { seasonStart: string | null; areaId: string | null; areaName: string | null }

/** Saisonbeginn und Bereich je Team (für das Jahrgangsalter und Richtwerte je Bereich). */
export async function teamContext(q: Db | Tx, teamIds: string[]): Promise<Map<string, TeamContext>> {
  const out = new Map<string, TeamContext>();
  if (!teamIds.length) return out;
  const rows = await q.select({ id: s.teams.id, areaId: s.teams.areaId, areaName: s.areas.name, start: s.seasons.startDate }).from(s.teams)
    .leftJoin(s.areas, eq(s.areas.id, s.teams.areaId))
    .leftJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId)).where(inArray(s.teams.id, [...new Set(teamIds)]));
  for (const r of rows) out.set(r.id, { seasonStart: r.start ?? null, areaId: r.areaId, areaName: r.areaName });
  return out;
}
