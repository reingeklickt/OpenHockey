import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  targetFor, targetPositionOf, testAge, type MetricDefinition, type RatingPart, type TargetPosition, type TargetRow, type TestAgeBasis, type TestPick,
} from "@openhockey/shared";
import type { Db } from "./client";
import * as s from "./schema";
import { targetsOf, teamContext, testClubSettings, type TeamContext } from "./test-targets";
import type { Tx } from "./write";

/**
 * #321 (docs/Richtwerte-Stand-Plan.md): Maßstab eines Testtags festhalten, lesen und berichtigen. Einziger Schreibweg auf
 * `test_ratings` und `test_target_versions`; Zeilen kommen nur dazu, kein Maßstab wird geändert. Weg fallen sie mit ihrem Wert, und aus dem
 * Grund einer Korrektur verschwindet beim Anonymisieren der Name (`removeNameFromStaffTexts`).
 */
type Better = "higher" | "lower" | "none";
type Recorded = Extract<MetricDefinition, { kind: "recorded" }>;
type Day = Pick<typeof s.testDays.$inferSelect, "id" | "clubId" | "teamId" | "heldOn" | "ratingUnknown">;
export type TestRating = typeof s.testRatings.$inferSelect;

/** Angaben, aus denen sich der Richtwert eines Werts ergibt. */
export interface YardstickInput { ageBasis: TestAgeBasis; seasonStart: string | null; age: number; position: Exclude<TargetPosition, "all">; areaId: string | null; areaName: string | null }
export interface Yardstick extends YardstickInput { target: { value: number; minValue: number | null; label: string | null } | null }

/** Maßstab nach den heutigen Einstellungen. */
export function yardstickNow(targets: readonly TargetRow[], p: { birthDate: string; position: string | null }, heldOn: string, ageBasis: TestAgeBasis, team: TeamContext | undefined): Yardstick {
  const seasonStart = team?.seasonStart ?? null;
  return withTarget(targets, {
    ageBasis, seasonStart, age: testAge(p.birthDate, heldOn, ageBasis, seasonStart), position: targetPositionOf(p.position), areaId: team?.areaId ?? null, areaName: team?.areaName ?? null,
  });
}

function withTarget(targets: readonly TargetRow[], x: YardstickInput): Yardstick {
  const t = targetFor(targets, x.age, { position: x.position, areaId: x.areaId });
  return { ...x, target: t && { value: t.value, minValue: t.minValue, label: t.label } };
}

/** Festgehaltener Maßstab einer Zeile. */
export const yardstickOf = (r: TestRating): Yardstick => ({
  ageBasis: r.ageBasis as TestAgeBasis, seasonStart: r.seasonStart, age: r.age, position: r.position as YardstickInput["position"], areaId: r.areaId, areaName: r.areaName,
  target: r.targetValue === null ? null : { value: Number(r.targetValue), minValue: r.targetMin === null ? null : Number(r.targetMin), label: r.targetLabel },
});

const yardstickRow = (y: Yardstick) => ({
  ageBasis: y.ageBasis, seasonStart: y.seasonStart, age: y.age, position: y.position, areaId: y.areaId, areaName: y.areaName,
  targetValue: y.target ? String(y.target.value) : null, targetMin: y.target?.minValue == null ? null : String(y.target.minValue), targetLabel: y.target?.label ?? null,
});

const ratingKey = (r: { testDayId: string | null; playerId: string; metricId: string }) => `${r.testDayId}|${r.playerId}|${r.metricId}`;

/** Erste und geltende Version je Testtag, Athlet und Test. */
export async function ratingsOf(q: Db | Tx, where: { dayIds: string[]; playerId?: string }): Promise<Map<string, { first: TestRating; current: TestRating }>> {
  const out = new Map<string, { first: TestRating; current: TestRating }>();
  const dayIds = [...new Set(where.dayIds)];
  if (!dayIds.length) return out;
  const rows = await q.select().from(s.testRatings)
    .where(and(inArray(s.testRatings.testDayId, dayIds), where.playerId ? eq(s.testRatings.playerId, where.playerId) : undefined)).orderBy(asc(s.testRatings.version));
  for (const r of rows) out.set(ratingKey(r), { first: out.get(ratingKey(r))?.first ?? r, current: r });
  return out;
}
export const ratingOf = <T>(ratings: Map<string, T>, dayId: string, playerId: string, metricId: string) => ratings.get(ratingKey({ testDayId: dayId, playerId, metricId }));

/** Feste Reihenfolge, damit derselbe Inhalt dieselbe Prüfsumme hat. */
const canonical = (targets: readonly TargetRow[]): TargetRow[] => targets
  .map((t) => ({ ageFrom: t.ageFrom, ageTo: t.ageTo, value: t.value, minValue: t.minValue, position: t.position, areaId: t.areaId, label: t.label }))
  .sort((a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0; });

/** Heutigen Stand der Richtwerte je Test ablegen (oder den gleichen vorhandenen nehmen). */
async function storeTargets(tx: Tx, clubId: string, metricIds: string[], now: Map<string, TargetRow[]>): Promise<Map<string, string>> {
  if (!metricIds.length) return new Map();
  const rows = metricIds.map((metricId) => {
    const targets = canonical(now.get(metricId) ?? []);
    return { clubId, metricId, targets, hash: createHash("sha256").update(JSON.stringify(targets)).digest("hex") };
  });
  await tx.insert(s.testTargetVersions).values(rows).onConflictDoNothing();
  const v = s.testTargetVersions;
  const found = await tx.select({ id: v.id, metricId: v.metricId, hash: v.hash }).from(v).where(and(eq(v.clubId, clubId), inArray(v.metricId, metricIds), inArray(v.hash, rows.map((r) => r.hash))));
  return new Map(rows.map((r) => [r.metricId, found.find((f) => f.metricId === r.metricId && f.hash === r.hash)!.id]));
}

async function storedTargets(tx: Db | Tx, ids: string[]): Promise<Map<string, TargetRow[]>> {
  if (!ids.length) return new Map();
  const rows = await tx.select({ id: s.testTargetVersions.id, targets: s.testTargetVersions.targets }).from(s.testTargetVersions).where(inArray(s.testTargetVersions.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r.targets]));
}

/** Was an einem Testtag schon feststeht: Altersregel, Team und je Test die Richtwerte. Gilt auch für Werte, die nach dem Wieder-Öffnen dazukommen. */
export interface DayScale { ageBasis: TestAgeBasis; team: TeamContext | undefined; targets: Map<string, TargetRow[]> }

/** Ausgangspunkt ist die jüngste geltende Zeile des Testtags, so wirkt eine Korrektur auch auf Nachträge. */
function settled(ratings: { current: TestRating }[]) {
  const have = ratings.map((r) => r.current).sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const last = have.at(-1);
  return { have, versionOf: new Map(have.map((r) => [r.metricId, r.targetVersionId])), day: last && { ageBasis: last.ageBasis as TestAgeBasis, team: last as TeamContext } };
}

/** Für die vorläufige Bewertung wieder geöffneter Testtage: derselbe Maßstab, den das nächste Abschließen festhält. */
export async function dayScales(q: Db | Tx, dayIds: string[]): Promise<Map<string, DayScale>> {
  const byDay = new Map<string, { current: TestRating }[]>();
  for (const r of (await ratingsOf(q, { dayIds })).values()) byDay.set(r.current.testDayId, [...(byDay.get(r.current.testDayId) ?? []), r]);
  const days = [...byDay].map(([id, ratings]) => ({ id, ...settled(ratings) }));
  const stored = await storedTargets(q, days.flatMap((d) => [...d.versionOf.values()]));
  return new Map(days.map((d) => [d.id, { ...d.day!, targets: new Map([...d.versionOf].map(([metricId, v]) => [metricId, stored.get(v) ?? []])) }]));
}

/** Maßstäbe ohne Wert entfernen (Wert geleert): Alter und Position haben dann keinen Zweck mehr. Der Aufrufer hält die Sperre auf den Testtagen. */
export async function dropUnusedRatings(tx: Tx, dayIds: string[]) {
  if (!dayIds.length) return;
  const r = s.testRatings;
  await tx.delete(r).where(and(inArray(r.testDayId, dayIds),
    sql`not exists (select 1 from measurements m where m.test_day_id = ${r.testDayId} and m.player_id = ${r.playerId} and m.metric_id = ${r.metricId})`));
}

/**
 * Beim Abschließen: Maßstab für jeden Wert ohne Maßstab festhalten. Vorhandene bleiben, auch nach dem Wieder-Öffnen. Nachgetragene Werte
 * bekommen den Stand, den der Testtag schon hat. Der Aufrufer hält die Sperre auf dem Testtag.
 */
export async function recordRatings(tx: Tx, d: Day, by: string | null, now = new Date()): Promise<number> {
  if (d.ratingUnknown) return 0;
  const m = s.measurements;
  const pairs = await tx.selectDistinct({ playerId: m.playerId, metricId: m.metricId, birthDate: s.players.birthDate, position: s.players.position, definition: s.metricDefinitions.definition, better: s.metricDefinitions.better })
    .from(m).innerJoin(s.players, eq(s.players.id, m.playerId)).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, m.metricId))
    .where(and(eq(m.testDayId, d.id), eq(s.metricDefinitions.category, "test"), isNotNull(m.attempt)));
  const { have, versionOf, day } = settled([...(await ratingsOf(tx, { dayIds: [d.id] })).values()]);
  await dropUnusedRatings(tx, [d.id]);
  const known = new Set(have.map((r) => `${r.playerId}|${r.metricId}`));
  const fresh = pairs.filter((p) => !known.has(`${p.playerId}|${p.metricId}`));
  if (!fresh.length) return 0;
  const open = [...new Set(fresh.map((p) => p.metricId))].filter((id) => !versionOf.has(id));
  for (const [metricId, id] of await storeTargets(tx, d.clubId, open, await targetsOf(tx, open))) versionOf.set(metricId, id);
  const targets = await storedTargets(tx, [...versionOf.values()]);
  const ageBasis = day?.ageBasis ?? (await testClubSettings(tx, d.clubId)).ageBasis;
  const team = day?.team ?? (await teamContext(tx, [d.teamId])).get(d.teamId);
  const rows = fresh.map((p) => ({
    clubId: d.clubId, testDayId: d.id, playerId: p.playerId, metricId: p.metricId, version: 1, targetVersionId: versionOf.get(p.metricId)!,
    ...yardstickRow(yardstickNow(targets.get(versionOf.get(p.metricId)!) ?? [], p, d.heldOn, ageBasis, team)),
    pick: ((p.definition as Recorded).pick ?? "best") satisfies TestPick, better: p.better as Better, recordedAt: now, recordedBy: by,
  }));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(s.testRatings).values(rows.slice(i, i + 500));
  return rows.length;
}

export interface RatingChange { playerId: string; metricId: string; before: Yardstick; after: Yardstick }

const same = (a: Yardstick, b: Yardstick) => JSON.stringify(yardstickRow(a)) === JSON.stringify(yardstickRow(b));

/**
 * Was eine Korrektur ändern würde: die gewählten Angaben von heute, alles andere vom festgehaltenen Stand. Zeilen ohne Änderung fehlen.
 * `hash` bindet das Speichern an die gezeigte Vorschau.
 */
export async function ratingChanges(q: Tx, d: Day, parts: readonly RatingPart[]): Promise<{ hash: string; changes: RatingChange[]; rows: (RatingChange & { from: TestRating })[]; today: Map<string, TargetRow[]> }> {
  const have = [...(await ratingsOf(q, { dayIds: [d.id] })).values()].map((r) => r.current)
    .sort((a, b) => a.playerId.localeCompare(b.playerId) || a.metricId.localeCompare(b.metricId));
  const take = new Set(parts);
  const metricIds = [...new Set(have.map((r) => r.metricId))];
  const today = await targetsOf(q, metricIds), stored = await storedTargets(q, have.map((r) => r.targetVersionId));
  const { ageBasis } = await testClubSettings(q, d.clubId);
  const team = (await teamContext(q, [d.teamId])).get(d.teamId);
  const people = new Map((have.length ? await q.select({ id: s.players.id, birthDate: s.players.birthDate, position: s.players.position }).from(s.players)
    .where(inArray(s.players.id, [...new Set(have.map((r) => r.playerId))])) : []).map((p) => [p.id, p]));
  const rows = have.flatMap((from) => {
    const p = people.get(from.playerId);
    if (!p) return [];
    const before = yardstickOf(from), now = yardstickNow([], p, d.heldOn, ageBasis, team);
    const after = withTarget((take.has("targets") ? today.get(from.metricId) : stored.get(from.targetVersionId)) ?? [], {
      ...(take.has("age") ? { ageBasis: now.ageBasis, seasonStart: now.seasonStart, age: now.age } : { ageBasis: before.ageBasis, seasonStart: before.seasonStart, age: before.age }),
      position: take.has("position") ? now.position : before.position,
      ...(take.has("area") ? { areaId: now.areaId, areaName: now.areaName } : { areaId: before.areaId, areaName: before.areaName }),
    });
    return same(before, after) ? [] : [{ playerId: from.playerId, metricId: from.metricId, before, after, from }];
  });
  const changes = rows.map(({ from: _from, ...c }) => c);
  const hash = createHash("sha256").update(JSON.stringify({ d: d.id, parts: [...take].sort(), rows: rows.map((r) => [r.playerId, r.metricId, r.from.version, yardstickRow(r.after)]) })).digest("hex");
  return { hash, changes, rows, today };
}

/** Korrektur als neue Version speichern. `null`, wenn die Vorschau nicht mehr stimmt. Der Aufrufer hält die Sperre auf dem Testtag. */
export async function correctRatings(tx: Tx, d: Day, v: { parts: readonly RatingPart[]; playerIds: readonly string[]; reason: string; hash: string }, by: string, now = new Date()): Promise<number | null> {
  const { hash, rows, today } = await ratingChanges(tx, d, v.parts);
  if (hash !== v.hash) return null;
  const chosen = rows.filter((r) => v.playerIds.includes(r.playerId));
  if (!chosen.length) return 0;
  const metricIds = [...new Set(chosen.map((r) => r.metricId))];
  const versions = v.parts.includes("targets") ? await storeTargets(tx, d.clubId, metricIds, today) : null;
  await tx.insert(s.testRatings).values(chosen.map(({ from, after }) => ({
    ...from, ...yardstickRow(after), version: from.version + 1, targetVersionId: versions?.get(from.metricId) ?? from.targetVersionId,
    recordedAt: now, recordedBy: by, corrected: [...v.parts], reason: v.reason,
  })));
  return chosen.length;
}

/** Beispieldaten: Maßstab für alle direkt als abgeschlossen angelegten Testtage eines Vereins festhalten. */
export async function recordClosedRatings(tx: Tx, clubId: string) {
  for (const d of await tx.select().from(s.testDays).where(and(eq(s.testDays.clubId, clubId), isNotNull(s.testDays.closedAt)))) await recordRatings(tx, d, d.createdBy, d.closedAt!);
}
