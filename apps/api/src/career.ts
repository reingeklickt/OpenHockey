import { ConflictException } from "@nestjs/common";
import { and, asc, desc, eq, isNotNull, lte } from "drizzle-orm";
import { CAREER_FORMAT, CAREER_MAX_BYTES, CAREER_VERSION, careerFileSchema, localDate, type CareerFile, type CareerSection, type MetricDefinition } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { clubTimezone } from "./event-access";
import { playerSeasonStats } from "./player-season-stats";

/** M24: Karriere eines Spielers. Aufbau der Datei und Grenzen: `packages/shared/src/career.ts`, beschrieben in docs/Karrieredatei.md. */
type Player = typeof s.players.$inferSelect;
type Metric = CareerSection["metrics"][string];

/** Stationen im eigenen Verein aus dem Kader, neueste zuerst. Ein geplantes Ende in der Zukunft fehlt: Die Station läuft noch.
 * `valid_to` ist der erste Augenblick danach, `to` der letzte Tag im Team. */
export async function clubStations(q: Db | Tx, playerId: string, now: Date, tz: string) {
  const m = s.teamMemberships;
  const rows = await q.select({ team: s.teams.name, season: s.seasons.name, from: m.validFrom, to: m.validTo, kind: m.kind, position: m.position })
    .from(m).innerJoin(s.teams, eq(s.teams.id, m.teamId)).innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId))
    .where(and(eq(m.playerId, playerId), lte(m.validFrom, now))).orderBy(desc(m.validFrom), asc(s.teams.name));
  return rows.map((r) => ({ ...r, from: localDate(r.from, tz), to: r.to && r.to <= now ? localDate(new Date(r.to.getTime() - 1), tz) : null }));
}

/** Von Hand eingetragene Stationen bei anderen Vereinen und Erfolge, in der Reihenfolge der Eintragung. */
export function careerEntriesOf(q: Db | Tx, playerId: string) {
  const e = s.careerEntries;
  return q.select({ id: e.id, kind: e.kind, title: e.title, clubName: e.clubName, team: e.team, season: e.season, enteredBy: e.enteredBy })
    .from(e).where(eq(e.playerId, playerId)).orderBy(asc(e.createdAt), asc(e.id));
}

/** Testversuche je Test und Testtag. Der Name des Testtags bleibt weg (Freitext). */
async function testsOf(q: Db | Tx, playerId: string) {
  const rows = await q.select({ dayId: s.testDays.id, heldOn: s.testDays.heldOn, value: s.measurements.value, metric: s.metricDefinitions })
    .from(s.measurements).innerJoin(s.testDays, eq(s.testDays.id, s.measurements.testDayId)).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId))
    .where(and(eq(s.measurements.playerId, playerId), eq(s.metricDefinitions.category, "test"), isNotNull(s.measurements.testDayId)))
    .orderBy(asc(s.testDays.heldOn), asc(s.testDays.createdAt), asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key), asc(s.measurements.attempt));
  const results = new Map<string, { metric: string; heldOn: string; attempts: number[] }>();
  for (const r of rows) {
    const k = `${r.dayId}|${r.metric.key}`;
    const t = results.get(k) ?? { metric: r.metric.key, heldOn: r.heldOn, attempts: [] };
    t.attempts.push(Number(r.value));
    results.set(k, t);
  }
  return { tests: [...results.values()], catalog: rows.map((r) => r.metric) };
}

function describe(m: typeof s.metricDefinitions.$inferSelect): Metric {
  const d = m.definition as MetricDefinition;
  return {
    name: m.name, unit: m.unit, valueType: m.valueType, better: m.better as Metric["better"], standard: m.templateKey !== null,
    // Ohne Zählregel ließe sich das Ergebnis eines Tests im nächsten Verein nicht nachrechnen.
    ...(m.category === "test" && d.kind === "recorded" ? { pick: d.pick ?? "best", decimals: d.decimals ?? 0 } : {}),
  };
}

/**
 * Karrieredatei eines Spielers. Bewusst nicht enthalten: Gesundheit, Wellness, Belastung, Körper- und Vitalwerte, Einschätzungen, Videos,
 * Namen anderer Personen. Jede Datei läuft durch das Schema, mit dem auch gelesen wird: Was hier herauskommt, nimmt jeder Verein an.
 */
export async function careerOf(tx: Tx, p: Player, now: Date): Promise<CareerFile> {
  const [club] = await tx.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, p.clubId));
  const stations = await clubStations(tx, p.id, now, await clubTimezone(tx, p.clubId));
  const entries = await careerEntriesOf(tx, p.id);
  const stats = await playerSeasonStats(tx, p, () => true);
  const { tests, catalog } = await testsOf(tx, p.id);

  const metrics: CareerSection["metrics"] = {};
  const byKey = new Map(stats.catalog.map((m) => [m.key, m]));
  const seasonStats = stats.teams.map((t) => {
    const values: Record<string, number> = {};
    for (const [key, value] of Object.entries(t.values)) {
      const m = byKey.get(key);
      // Werte ohne Ergebnis (Quote ohne Schuss), Teamwerte und Torhüterwerte von Feldspielern sagen nichts über den Spieler.
      if (!m || m.scope === "team" || value === null || !Number.isFinite(value) || (!t.goalie && m.positions.length === 1 && m.positions[0] === "goalie")) continue;
      values[key] = value;
      metrics[key] ??= describe(m);
    }
    return { team: t.teamName, season: t.season, ...(t.position && { position: t.position }), values };
  });
  for (const m of catalog) metrics[m.key] ??= describe(m);

  const at = now.toISOString();
  const file: CareerFile = {
    format: CAREER_FORMAT, version: CAREER_VERSION, exportedAt: at,
    player: { firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate },
    sections: [{
      id: p.id, club: club!.name, updatedAt: at,
      stations: [
        ...stations.map((x) => ({ team: x.team, season: x.season, from: x.from, ...(x.to && { to: x.to }), kind: x.kind, ...(x.position && { position: x.position }) })),
        ...entries.filter((e) => e.kind === "station").map((e) => ({ club: e.clubName!, ...(e.team && { team: e.team }), ...(e.season && { season: e.season }), enteredBy: e.enteredBy })),
      ],
      metrics, seasonStats, tests,
      honours: entries.filter((e) => e.kind === "honour").map((e) => ({
        title: e.title!, ...(e.season && { season: e.season }), ...(e.clubName && { club: e.clubName }), ...(e.team && { team: e.team }), enteredBy: e.enteredBy,
      })),
    }],
  };
  const checked = careerFileSchema.safeParse(file);
  if (!checked.success || Buffer.byteLength(JSON.stringify(checked.data, null, 2)) > CAREER_MAX_BYTES) {
    // Lieber keine Datei als eine, die der nächste Verein ablehnt, wenn die Daten hier vielleicht schon gelöscht sind.
    throw new ConflictException({ message: "Die Karrieredatei lässt sich nicht erstellen, weil sie eine Grenze des Formats überschreitet. Bitte den Admin des Vereins informieren.", details: checked.error?.issues.slice(0, 3).map((i) => i.path.join(".")) ?? [] });
  }
  return checked.data;
}
