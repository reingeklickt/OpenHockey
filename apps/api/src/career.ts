import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, isNotNull, isNull, lte } from "drizzle-orm";
import {
  CAREER_FORMAT, CAREER_MAX_BYTES, CAREER_VERSION, ICE_HOCKEY_TEMPLATE, localDate, parseCareer, testResult,
  type CareerConfirmation, type CareerCounts, type CareerFile, type CareerImportResult, type CareerImportSection, type CareerSection, type MetricDefinition,
} from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { clubTimezone } from "./event-access";
import { germanErrorMap } from "./http";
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

/** Eingelesene Abschnitte früherer Vereine, neuester Stand zuerst. */
export function careerSectionsOf(q: Db | Tx, playerId: string) {
  const c = s.careerSections;
  return q.select({ id: c.id, content: c.content, importedAt: c.importedAt }).from(c).where(eq(c.playerId, playerId)).orderBy(desc(c.updatedOnSource), asc(c.id));
}

const TEMPLATE_ORDER = ICE_HOCKEY_TEMPLATE.map((m) => m.key);

/** Abschnitt für die Karte im Profil. Statistik und Tests nur mit Recht darauf, sonst fehlen auch die Namen der Werte. */
export function sectionView(row: { id: string; content: CareerSection; importedAt: Date }, may: { stats: boolean; tests: boolean }) {
  const c = row.content;
  const named = (key: string) => { const { name, unit, valueType, decimals } = c.metrics[key]!; return { key, name, unit, valueType, decimals: decimals ?? 0 }; };
  // jsonb merkt sich die Reihenfolge der Schlüssel nicht: erst die Vorlage (Tore vor Strafminuten), dann eigene Werte nach Namen.
  const rank = (key: string) => { const i = TEMPLATE_ORDER.indexOf(key); return i < 0 ? TEMPLATE_ORDER.length : i; };
  const tests = new Map<string, { heldOn: string; value: number }[]>();
  if (may.tests) for (const t of c.tests) {
    const m = c.metrics[t.metric]!;
    const value = testResult(t.attempts, m.pick ?? "best", m.better);
    if (value !== null) tests.set(t.metric, [...(tests.get(t.metric) ?? []), { heldOn: t.heldOn, value }]);
  }
  return {
    id: row.id, club: c.club, updatedAt: c.updatedAt, importedAt: row.importedAt.toISOString(), stations: c.stations, honours: c.honours,
    seasonStats: may.stats ? c.seasonStats.map((x) => ({ team: x.team, season: x.season, values: Object.entries(x.values).map(([key, value]) => ({ ...named(key), value }))
      .sort((a, b) => rank(a.key) - rank(b.key) || a.name.localeCompare(b.name, "de", { numeric: true })) })) : [],
    tests: [...tests].map(([key, points]) => ({ ...named(key), points: points.sort((a, b) => b.heldOn.localeCompare(a.heldOn)) })),
  };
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
 * Namen anderer Personen. Eingelesene Abschnitte früherer Vereine gehen unverändert mit. Jede Datei läuft durch die Prüfung, mit der auch
 * gelesen wird: Was hier herauskommt, nimmt jeder Verein an.
 */
export async function careerOf(tx: Tx, p: Player, now: Date): Promise<CareerFile> {
  const [club] = await tx.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, p.clubId));
  const tz = await clubTimezone(tx, p.clubId);
  const stations = await clubStations(tx, p.id, now, tz);
  const earlier = await careerSectionsOf(tx, p.id);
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
    }, ...earlier.map((x) => x.content)],
  };
  const checked = parseCareer(file, localDate(now, tz), germanErrorMap);
  if (!checked.ok || Buffer.byteLength(JSON.stringify(checked.file, null, 2)) > CAREER_MAX_BYTES) {
    if (!checked.ok && checked.dates) throw new ConflictException({ message: "Die Karrieredatei lässt sich nicht erstellen, weil ein Datum in diesem Verein nicht stimmen kann. Bitte den Admin des Vereins informieren.", details: checked.details });
    // Lieber keine Datei als eine, die der nächste Verein ablehnt, wenn die Daten hier vielleicht schon gelöscht sind.
    throw new ConflictException({ message: "Die Karrieredatei lässt sich nicht erstellen, weil sie eine Grenze des Formats überschreitet. Bitte den Admin des Vereins informieren.", details: checked.ok ? [] : checked.details });
  }
  return checked.file;
}

/** Die Statistik hat eine Zeile je Team, zwei Teams in einer Saison sind trotzdem eine Saison (#413). */
const countsOf = (c: CareerSection): CareerCounts => ({ stations: c.stations.length, seasons: new Set(c.seasonStats.map((x) => x.season)).size, tests: c.tests.length, honours: c.honours.length });
/** Einträge eines Abschnitts als vergleichbare Texte, um zu zählen, was im neueren Stand fehlt. */
const itemsOf = (c: CareerSection) => [
  ...c.stations.map((x) => JSON.stringify(["station", x.club, x.team, x.season, x.from])),
  ...c.seasonStats.map((x) => JSON.stringify(["stats", x.team, x.season])),
  ...c.tests.map((x) => JSON.stringify(["test", x.metric, x.heldOn])),
  ...c.honours.map((x) => JSON.stringify(["honour", x.title, x.season, x.club, x.team])),
];
/** Wie viele Einträge beim Ersetzen wegfallen. Gleiche Einträge zählen einzeln: aus zwei wird einer heißt, einer fehlt (#411). */
function lostItems(before: CareerSection, after: CareerSection): number {
  const left = new Map<string, number>();
  for (const x of itemsOf(after)) left.set(x, (left.get(x) ?? 0) + 1);
  return itemsOf(before).filter((x) => { const n = left.get(x) ?? 0; left.set(x, n - 1); return n <= 0; }).length;
}
const sameText = (a: string, b: string) => a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");

/**
 * Karrieredatei übernehmen, ganz oder gar nicht. Die Vorschau läuft durch denselben Code und wird zurückgerollt. `manages`: Recht
 * `player:manage`, nur damit lässt sich ein abweichendes Geburtsdatum bestätigen. `family`: handelt selbst für den Spieler.
 */
export async function importCareer(tx: Tx, player: Pick<Player, "id" | "clubId">, input: unknown, by: { userId: string; manages: boolean; family: boolean; confirmed: readonly CareerConfirmation[]; apply: boolean }, now: Date): Promise<CareerImportResult> {
  // Sperre am Spieler wie beim Eintragen: zwei Dateien nacheinander, und nichts überlebt das Anonymisieren.
  const [p] = await tx.select().from(s.players).where(and(eq(s.players.id, player.id), eq(s.players.clubId, player.clubId), isNull(s.players.anonymizedAt))).for("update");
  if (!p) throw new NotFoundException();
  const parsed = parseCareer(input, localDate(now, await clubTimezone(tx, p.clubId)), germanErrorMap);
  if (!parsed.ok) throw new BadRequestException({ message: parsed.message, details: parsed.details });
  const { file } = parsed;

  const needs: CareerConfirmation[] = [];
  if (file.player.birthDate !== p.birthDate) {
    const name = `${file.player.firstName} ${file.player.lastName}`.trim();
    if (!by.manages) throw new BadRequestException(`Diese Datei gehört zu ${name}. Das Geburtsdatum passt nicht zu ${p.firstName}.`);
    needs.push("birthDate");
  }
  if (!sameText(file.player.firstName, p.firstName)) needs.push("firstName");
  if (!by.family) needs.push("family");
  if (by.apply && needs.some((n) => !by.confirmed.includes(n))) throw new ConflictException("Bitte erst die Hinweise zur Karrieredatei bestätigen.");

  const present = new Map((await tx.select().from(s.careerSections).where(eq(s.careerSections.playerId, p.id))).map((r) => [r.sectionId, r]));
  const sections: CareerImportSection[] = [];
  for (const c of file.sections) {
    const old = present.get(c.id);
    const at = new Date(c.updatedAt);
    const age = old ? at.getTime() - old.updatedOnSource.getTime() : 0;
    const status = c.id === p.id ? "own" : !old ? "new" : age > 0 ? "newer" : age < 0 ? "older" : "same";
    sections.push({
      club: c.club, updatedAt: c.updatedAt, status, counts: countsOf(c), before: old && status === "newer" ? countsOf(old.content) : null,
      lost: old && status === "newer" ? lostItems(old.content, c) : 0,
    });
    if (status !== "new" && status !== "newer") continue;
    const row = { clubName: c.club, content: c, updatedOnSource: at, importedBy: by.userId, importedAt: now };
    if (old) await tx.update(s.careerSections).set(row).where(eq(s.careerSections.id, old.id));
    else await tx.insert(s.careerSections).values({ clubId: p.clubId, playerId: p.id, sectionId: c.id, ...row });
  }
  // Was hier hineinpasst, muss auch wieder hinaus: Sonst hinge die Familie beim nächsten Wechsel fest.
  if (sections.some((x) => x.status === "new" || x.status === "newer")) await careerOf(tx, p, now);
  return { player: file.player, needs, lastNameDiffers: !sameText(file.player.lastName, p.lastName), sections };
}
