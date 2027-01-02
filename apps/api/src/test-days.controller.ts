import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import {
  addDaysKeepLocalTime, can, localDate, localToUtc, METRIC_KEY, ratingCorrectionSchema, ratingPreviewSchema, suggestProgram, testAge, testAttemptSchema, testDayCreateSchema, testDayPatchSchema, testImportSchema, testValueProblem,
  type ActorContext, type MetricDefinition,
} from "@openhockey/shared";
import {
  correctRatings, dropUnusedRatings, invitedPlayersAt, ratingChanges, recordRatings, schema as s, teamContext, teamPlayersAt, testClubSettings, writeWithAudit, type Db, type Tx, type Yardstick,
} from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { csvCell, csvHash, parseTestCsv } from "./csv-import";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { clearAttempt, clearedAttempts, clearedRevision, withRevisions } from "./test-attempts";
import { DB } from "./tokens";
import { programsOf } from "./test-programs.controller";

type Day = typeof s.testDays.$inferSelect;
type ActorRequest = Parameters<typeof requireActor>[0];
type Recorded = Extract<MetricDefinition, { kind: "recorded" }>;
type TestAction = "test:manage" | "test:record" | "test:view";

/** Versuche eines Testtags stehen auf Mittag UTC des Tages (wie Körpermaße): derselbe Kalendertag in jeder Zeitzone. */
const noonOf = (day: string) => new Date(`${day}T12:00:00Z`);
const attemptSchema = z.coerce.number().int().min(1).max(10);
const revisionSchema = z.coerce.number().int().min(0).optional();
/** Termine zur Auswahl beim neuen Testtag: so viele Tage zurück und voraus. */
const EVENT_CHOICE_DAYS = { back: 30, ahead: 60 };
const OTHER_DAY = "Ein Testtag zu einem Termin hat das Datum des Termins. Für einen anderen Tag bitte einen eigenen Testtag ohne Termin anlegen.";
const dotted = (day: string) => day.split("-").reverse().join(".");
const sameValue = (a: string | number, b: number) => Math.abs(Number(a) - b) < 1e-9;

export interface TestInfo {
  id: string; key: string; name: string; short: string; unit: string | null; valueType: string; better: "higher" | "lower" | "none";
  attempts: number; pick: string; min: number | null; max: number | null; decimals: number; group: string | null; archived: boolean;
}

/**
 * M16 Teil B: Testtage, Erfassen der Versuche (auch ohne Netz über die Warteschlange) und CSV (Plan docs/M16-Plan.md).
 * Rechte je Team: `test:manage` (Testtag anlegen, ändern, abschließen, löschen), `test:record` (Versuche, CSV), `test:view` (alle Ergebnisse).
 * Spieler und Eltern sehen ihre Werte erst mit Teil C (Verlauf im Profil); bis dahin ist ein Testtag für sie unsichtbar (404).
 * Ein Versuch ist eine Zeile in `measurements` (Testtag + Versuchsnummer). Fremdes und Unsichtbares: 404.
 */
@ApiTags("tests")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("tests")
export class TestDaysController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private may(a: ActorContext, action: TestAction, teamId: string) {
    return can(a, action, { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private sees(a: ActorContext, teamId: string) {
    return this.may(a, "test:view", teamId) || this.may(a, "test:record", teamId) || this.may(a, "test:manage", teamId);
  }

  private async team(a: ActorContext, teamId: string) {
    const [t] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!t) throw new NotFoundException();
    return t;
  }

  /** Testtag des Vereins, den die Person sehen darf. Sonst 404 (auch fremder Verein). */
  private async day(a: ActorContext, id: string, need?: TestAction): Promise<Day> {
    const [d] = await this.db.select().from(s.testDays).where(and(eq(s.testDays.id, id), eq(s.testDays.clubId, a.clubId)));
    if (!d || !this.sees(a, d.teamId)) throw new NotFoundException();
    if (need && !this.may(a, need, d.teamId)) throw new ForbiddenException();
    return d;
  }

  private static info(m: typeof s.metricDefinitions.$inferSelect): TestInfo {
    const d = m.definition as Recorded;
    return {
      id: m.id, key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better as TestInfo["better"],
      attempts: d.attempts ?? 1, pick: d.pick ?? "best", min: d.min ?? null, max: d.max ?? null, decimals: d.decimals ?? 0, group: d.group ?? null,
      archived: m.archivedAt !== null,
    };
  }

  private async testsOf(q: Db | Tx, dayId: string): Promise<TestInfo[]> {
    const rows = await q.select({ m: s.metricDefinitions }).from(s.testDayMetrics)
      .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.testDayMetrics.metricId))
      .where(eq(s.testDayMetrics.testDayId, dayId)).orderBy(asc(s.testDayMetrics.sort));
    return rows.map((r) => TestDaysController.info(r.m));
  }

  /** Tests des Vereins zu den gewählten Schlüsseln (Kategorie `test`, nicht ausgeblendet), in gewählter Reihenfolge. */
  private async pickTests(clubId: string, keys: string[]) {
    const rows = await this.db.select().from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test"), inArray(s.metricDefinitions.key, keys)));
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const missing = keys.filter((k) => !byKey.get(k) || byKey.get(k)!.archivedAt);
    if (missing.length) throw invalidInput(`Test nicht im Katalog oder ausgeblendet: ${missing.join(", ")}`);
    return keys.map((k) => byKey.get(k)!);
  }

  /**
   * Teilnehmer: Eingeladene des Termins (mit Teilgruppe und Nominierung), sonst der Kader am Testtag (ggf. nur die Teilgruppe).
   * Wer schon Werte hat, bleibt dabei (z. B. inzwischen gewechselt). Mit Trikotnummer im Team.
   */
  private async participants(q: Db | Tx, d: Day) {
    let roster: { id: string; firstName: string; lastName: string }[];
    if (d.eventId) {
      const [ev] = await q.select().from(s.events).where(eq(s.events.id, d.eventId));
      roster = ev ? await invitedPlayersAt(q, { id: ev.id, teamId: ev.teamId, subgroupId: ev.subgroupId, startsAt: ev.startsAt }) : [];
    } else {
      // #497: Wer an diesem Kalendertag (Vereinszeit) irgendwann im Team ist, auch nachmittags aufgenommen oder vormittags gewechselt.
      const tz = await clubTimezone(q, d.clubId), start = localToUtc(`${d.heldOn}T00:00`, tz);
      const during = await teamPlayersAt(q, d.teamId, start, new Date(addDaysKeepLocalTime(start, 1, tz).getTime() - 1));
      roster = [...new Map(during.map((p) => [p.id, p])).values()];
      if (d.subgroupId) {
        const members = new Set((await q.select({ p: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers)
          .where(eq(s.teamSubgroupMembers.subgroupId, d.subgroupId))).map((r) => r.p));
        roster = roster.filter((p) => members.has(p.id));
      }
    }
    const ids = new Set(roster.map((p) => p.id));
    const withValues = (await q.selectDistinct({ id: s.measurements.playerId }).from(s.measurements).where(eq(s.measurements.testDayId, d.id)))
      .map((r) => r.id).filter((id) => !ids.has(id));
    if (withValues.length) {
      roster = [...roster, ...await q.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players)
        .where(and(inArray(s.players.id, withValues), eq(s.players.clubId, d.clubId), sql`${s.players.anonymizedAt} is null`))];
    }
    const numbers = new Map((await q.select({ p: s.playerNumbers.playerId, n: s.playerNumbers.number }).from(s.playerNumbers)
      .where(eq(s.playerNumbers.teamId, d.teamId))).map((r) => [r.p, r.n]));
    return roster.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, number: numbers.get(p.id) ?? null }))
      .sort((x, y) => (x.number ?? 1000) - (y.number ?? 1000) || x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de"));
  }

  private async results(q: Db | Tx, dayId: string) {
    const rows = await q.select({ playerId: s.measurements.playerId, metricId: s.measurements.metricId, attempt: s.measurements.attempt, value: s.measurements.value, revision: s.measurements.revision })
      .from(s.measurements).where(eq(s.measurements.testDayId, dayId));
    return rows.map((r) => ({ ...r, attempt: r.attempt!, value: Number(r.value) }));
  }

  /**
   * Darf dieser Schreibvorgang die vorhandene Zeile ersetzen? Mit Stand: nur wenn er stimmt. Ohne Stand nur die eigene,
   * noch nie geänderte Zeile (zweite Eingabe am selben Gerät, bevor die Antwort auf die erste da war), sonst nie.
   */
  private mayReplace(a: ActorContext, existing: typeof s.measurements.$inferSelect, base: number | undefined) {
    return base !== undefined ? base === existing.revision : existing.recordedBy === a.userId && existing.revision === 1;
  }

  /** 409 für ein Feld, das inzwischen leer ist (`value: null`), mit dessen Stand. */
  private cleared(revision: number) {
    return new ConflictException({ message: "Inzwischen wurde dieser Versuch geleert.", code: "changed", value: null, revision, own: false });
  }

  private assertOpen(d: Day) {
    if (d.closedAt) throw new ConflictException({ message: "Der Testtag ist abgeschlossen.", code: "closed" });
  }

  private assertClosed(d: Day) {
    if (!d.closedAt) throw new ConflictException({ message: "Den Maßstab kann man erst berichtigen, wenn der Testtag abgeschlossen ist.", code: "open" });
  }

  /** #382: Kalendertag des Termins in Vereinszeit, null ohne Termin. Weicht er von `heldOn` ab, zeigt die Oberfläche beide. */
  private async eventDay(q: Db | Tx, d: Pick<Day, "eventId" | "clubId">) {
    if (!d.eventId) return null;
    const [ev] = await q.select({ startsAt: s.events.startsAt }).from(s.events).where(eq(s.events.id, d.eventId));
    return ev ? localDate(ev.startsAt, await clubTimezone(q, d.clubId)) : null;
  }

  /** #382: Woraus ein neuer Testtag seine Teilnehmer nehmen kann: Teilgruppen und geplante Termine um heute herum. */
  private async sourcesFor(a: ActorContext, teamId: string) {
    const now = Date.now(), tz = await clubTimezone(this.db, a.clubId);
    const subgroups = await this.db.select({ id: s.teamSubgroups.id, name: s.teamSubgroups.name }).from(s.teamSubgroups)
      .where(eq(s.teamSubgroups.teamId, teamId)).orderBy(asc(s.teamSubgroups.sort), asc(s.teamSubgroups.name));
    const seesEvents = can(a, "event:view", { type: "event", clubId: a.clubId, teamId }, new Date(now));
    const events = seesEvents ? await this.db.select({ id: s.events.id, type: s.events.type, startsAt: s.events.startsAt, subgroupId: s.events.subgroupId }).from(s.events)
      .where(and(eq(s.events.teamId, teamId), eq(s.events.status, "planned"), gte(s.events.startsAt, new Date(now - EVENT_CHOICE_DAYS.back * 86_400_000)),
        lte(s.events.startsAt, new Date(now + EVENT_CHOICE_DAYS.ahead * 86_400_000)))).orderBy(asc(s.events.startsAt)) : [];
    const names = new Map(subgroups.map((g) => [g.id, g.name]));
    return { subgroups, events: events.map(({ subgroupId, ...e }) => ({ ...e, day: localDate(e.startsAt, tz), subgroupName: subgroupId ? names.get(subgroupId) ?? null : null })) };
  }

  private dayView(d: Day, teamName: string, eventDay: string | null) {
    return { id: d.id, teamId: d.teamId, teamName, name: d.name, heldOn: d.heldOn, closed: d.closedAt !== null, subgroupId: d.subgroupId, eventId: d.eventId, eventDay };
  }

  // ---------- Testtage ----------

  /** Testtage eines Teams, neueste zuerst, mit Zahl der Tests und erfassten Versuche. */
  @Get("teams/:teamId/test-days")
  async list(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.team(a, teamId);
    if (!this.sees(a, teamId)) throw new NotFoundException();
    const days = await this.db.select({
      d: s.testDays,
      tests: sql<number>`(select count(*)::int from test_day_metrics tm where tm.test_day_id = ${s.testDays.id})`,
      // Spalte voll qualifiziert: Drizzle schreibt ${s.testDays.id} hier als bloßes "id", das träfe m.id (immer 0, QA 25.12.).
      values: sql<number>`(select count(*)::int from measurements m where m.test_day_id = "test_days"."id")`,
    }).from(s.testDays).where(and(eq(s.testDays.teamId, teamId), eq(s.testDays.clubId, a.clubId))).orderBy(desc(s.testDays.heldOn), desc(s.testDays.createdAt));
    const canManage = this.may(a, "test:manage", teamId);
    const [team] = await this.db.select({ ageGroup: s.teams.ageGroup }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    return {
      days: days.map((r) => ({ id: r.d.id, name: r.d.name, heldOn: r.d.heldOn, closed: r.d.closedAt !== null, tests: r.tests, values: r.values })),
      canManage,
      // M21 Teil B: Programme für den neuen Testtag, vorgeschlagen nach den Altern der heutigen Spieler (Altersbezug des Vereins).
      ...(canManage ? await this.programsFor(a.clubId, teamId) : { programs: [], suggestedProgramId: null }),
      sources: canManage ? await this.sourcesFor(a, teamId) : { subgroups: [], events: [] },
      ageGroup: team?.ageGroup ?? "",
    };
  }

  private async programsFor(clubId: string, teamId: string) {
    const programs = await programsOf(this.db, clubId);
    if (!programs.length) return { programs, suggestedProgramId: null };
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const [settings, ctx, players] = await Promise.all([testClubSettings(this.db, clubId), teamContext(this.db, [teamId]), teamPlayersAt(this.db, teamId, now)]);
    const ages = players.map((p) => testAge(p.birthDate, today, settings.ageBasis, ctx.get(teamId)?.seasonStart ?? null));
    return { programs, suggestedProgramId: suggestProgram(programs, ages)?.id ?? null };
  }

  @Get("test-days/:id")
  async get(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const d = await this.day(a, id);
    const [team] = await this.db.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, d.teamId));
    const tests = await this.testsOf(this.db, d.id);
    const keyOf = new Map(tests.map((t) => [t.id, t.key]));
    return {
      day: this.dayView(d, team?.name ?? "", await this.eventDay(this.db, d)),
      tests: tests.map(({ id: _id, ...t }) => t),
      players: await this.participants(this.db, d),
      results: (await this.results(this.db, d.id)).map((r) => ({ playerId: r.playerId, key: keyOf.get(r.metricId) ?? "", attempt: r.attempt, value: r.value, revision: r.revision })),
      // #454: Felder, die schon einmal einen Wert hatten. Eine neue Eingabe nennt diesen Stand.
      cleared: (await clearedAttempts(this.db, d.id)).filter((r) => keyOf.has(r.metricId)).map((r) => ({ playerId: r.playerId, key: keyOf.get(r.metricId)!, attempt: r.attempt, revision: r.revision })),
      canManage: this.may(a, "test:manage", d.teamId),
      canRecord: this.may(a, "test:record", d.teamId),
      serverTime: new Date().toISOString(),
    };
  }

  @Post("test-days")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = parse(testDayCreateSchema, body);
    await this.team(a, v.teamId);
    if (!this.may(a, "test:manage", v.teamId)) throw this.sees(a, v.teamId) ? new ForbiddenException() : new NotFoundException();
    if (v.subgroupId) {
      const [g] = await this.db.select().from(s.teamSubgroups).where(and(eq(s.teamSubgroups.id, v.subgroupId), eq(s.teamSubgroups.teamId, v.teamId)));
      if (!g) throw invalidInput("Teilgruppe gehört nicht zu diesem Team");
    }
    const tests = await this.pickTests(a.clubId, v.metricKeys);
    return writeWithAudit(this.db, a, "test:manage", { op: "test_day_create", teamId: v.teamId, heldOn: v.heldOn, tests: v.metricKeys }, async (tx) => {
      if (v.eventId) {
        // Sperre: Ein gleichzeitig verschobener Termin lässt keinen Testtag am alten Tag zurück.
        const [ev] = await tx.select().from(s.events).where(and(eq(s.events.id, v.eventId), eq(s.events.teamId, v.teamId))).for("share");
        if (!ev) throw invalidInput("Termin gehört nicht zu diesem Team");
        if (ev.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
        if (v.heldOn !== localDate(ev.startsAt, await clubTimezone(tx, a.clubId))) throw invalidInput(OTHER_DAY);
      }
      const [d] = await tx.insert(s.testDays).values({
        clubId: a.clubId, teamId: v.teamId, subgroupId: v.subgroupId, eventId: v.eventId, heldOn: v.heldOn, name: v.name, createdBy: a.userId,
      }).returning();
      await tx.insert(s.testDayMetrics).values(tests.map((t, i) => ({ testDayId: d!.id, metricId: t.id, clubId: a.clubId, sort: (i + 1) * 10 })));
      return { id: d!.id };
    });
  }

  @Patch("test-days/:id")
  async patch(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const d = await this.day(a, id, "test:manage");
    const v = parse(testDayPatchSchema, body);
    if (d.closedAt && v.closed !== false && (v.metricKeys || v.heldOn)) throw new ConflictException({ message: "Der Testtag ist abgeschlossen. Bitte erst wieder öffnen.", code: "closed" });
    let tests: (typeof s.metricDefinitions.$inferSelect)[] | null = null;
    if (v.metricKeys) {
      const current = await this.testsOf(this.db, d.id);
      const keep = new Set(v.metricKeys);
      const dropped = current.filter((t) => !keep.has(t.key));
      if (dropped.length) {
        const used = await this.db.selectDistinct({ m: s.measurements.metricId }).from(s.measurements)
          .where(and(eq(s.measurements.testDayId, d.id), inArray(s.measurements.metricId, dropped.map((t) => t.id))));
        if (used.length) throw invalidInput(`Für ${dropped.filter((t) => used.some((u) => u.m === t.id)).map((t) => t.name).join(", ")} sind schon Werte erfasst`);
      }
      // Schon gewählte Tests dürfen inzwischen ausgeblendet sein; neue nicht.
      const added = v.metricKeys.filter((k) => !current.some((t) => t.key === k));
      if (added.length) await this.pickTests(a.clubId, added);
      tests = await this.db.select().from(s.metricDefinitions)
        .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.category, "test"), inArray(s.metricDefinitions.key, v.metricKeys)));
    }
    return writeWithAudit(this.db, a, "test:manage", { op: "test_day_update", testDayId: id, ...v }, async (tx) => {
      // Gesperrt gelesen: Seit der Prüfung oben kann der Termin den Testtag verschoben oder jemand ihn abgeschlossen haben.
      const [now] = await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
      if (!now) throw new NotFoundException();
      if (now.closedAt && v.closed !== false && (v.metricKeys || v.heldOn)) throw new ConflictException({ message: "Der Testtag ist abgeschlossen. Bitte erst wieder öffnen.", code: "closed" });
      const newDate = v.heldOn && v.heldOn !== now.heldOn ? v.heldOn : null;
      if (now.eventId && newDate) {
        // #382: Das Datum kommt vom Termin. Ihm folgen darf ein Testtag nur ohne Werte.
        if (newDate !== await this.eventDay(tx, now)) throw invalidInput(OTHER_DAY);
        const [value] = await tx.select({ id: s.measurements.id }).from(s.measurements).where(eq(s.measurements.testDayId, id)).limit(1);
        if (value) throw invalidInput("Zu diesem Testtag sind schon Werte erfasst, sein Datum bleibt deshalb.");
      }
      const set = {
        ...(v.name === undefined ? {} : { name: v.name }), ...(newDate ? { heldOn: newDate } : {}),
        ...(v.closed === undefined ? {} : { closedAt: v.closed ? (now.closedAt ?? new Date()) : null }),
      };
      if (Object.keys(set).length) await tx.update(s.testDays).set(set).where(eq(s.testDays.id, id));
      if (newDate) await tx.update(s.measurements).set({ measuredAt: noonOf(newDate) }).where(eq(s.measurements.testDayId, id));
      if (newDate) await dropUnusedRatings(tx, [id]); // #321: Maßstäbe geleerter Werte galten für den alten Tag
      if (tests && v.metricKeys) {
        const byKey = new Map(tests.map((t) => [t.key, t.id]));
        await tx.delete(s.testDayMetrics).where(eq(s.testDayMetrics.testDayId, id));
        await tx.insert(s.testDayMetrics).values(v.metricKeys.map((k, i) => ({ testDayId: id, metricId: byKey.get(k)!, clubId: a.clubId, sort: (i + 1) * 10 })));
      }
      // #321: Abschließen hält fest, nach welchem Maßstab die Werte bewertet sind.
      if (v.closed && !now.closedAt) await recordRatings(tx, { ...now, heldOn: newDate ?? now.heldOn }, a.userId);
      return { ok: true };
    });
  }

  // ---------- Maßstab der Bewertung (#321) ----------

  /** Stand und Korrekturen des Maßstabs, für den Trainerstab. Gründe stehen nur hier. */
  @Get("test-days/:id/ratings")
  async ratings(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const d = await this.day(a, id);
    const r = s.testRatings;
    const rows = await this.db.select({ at: r.recordedAt, parts: r.corrected, reason: r.reason, first: sql<boolean>`bool_and(${r.version} = 1)`, values: sql<number>`count(*)::int`, players: sql<number>`count(distinct ${r.playerId})::int` })
      .from(r).where(eq(r.testDayId, id)).groupBy(r.recordedAt, r.corrected, r.reason).orderBy(asc(r.recordedAt));
    const first = rows.find((x) => x.first);
    return {
      state: d.ratingUnknown ? "unknown" : first ? "recorded" : d.closedAt ? "empty" : "open", recordedAt: first?.at ?? null,
      corrections: rows.filter((x) => !x.first).map(({ at, parts, reason, values, players }) => ({ at, parts: parts ?? [], reason, values, players })),
      canCorrect: this.may(a, "test:manage", d.teamId) && !d.ratingUnknown && !!first && d.closedAt !== null,
    };
  }

  /** Vorschau einer Korrektur: je Athlet und Test der festgehaltene und der berichtigte Maßstab. Speichert nichts. */
  @Post("test-days/:id/ratings/preview")
  @HttpCode(200)
  async previewRatings(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const d = await this.day(a, id, "test:manage");
    const v = parse(ratingPreviewSchema, body);
    this.assertClosed(d);
    return this.db.transaction(async (tx) => {
      const { hash, changes } = await ratingChanges(tx, d, v.parts);
      const ids = [...new Set(changes.map((c) => c.playerId))], metricIds = [...new Set(changes.map((c) => c.metricId))];
      const players = ids.length ? await tx.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players)
        .where(inArray(s.players.id, ids)).orderBy(asc(s.players.lastName), asc(s.players.firstName)) : [];
      const metrics = new Map((metricIds.length ? await tx.select().from(s.metricDefinitions).where(inArray(s.metricDefinitions.id, metricIds)) : []).map((m) => [m.id, m]));
      const view = (y: Yardstick) => ({ target: y.target, age: y.age, ageBasis: y.ageBasis, position: y.position, areaName: y.areaName });
      return {
        hash,
        players: players.map((p) => ({
          ...p, changes: changes.filter((c) => c.playerId === p.id).map((c) => {
            const m = metrics.get(c.metricId)!;
            return { test: m.name, unit: m.unit, decimals: (m.definition as Recorded).decimals ?? 0, sort: m.sort, before: view(c.before), after: view(c.after) };
          }).sort((x, y) => x.sort - y.sort).map(({ sort: _sort, ...c }) => c),
        })),
      };
    });
  }

  /** Korrektur mit Grund als neue Version speichern; die erste Bewertung bleibt. Der Grund steht nicht im Protokoll (Freitext). */
  @Post("test-days/:id/ratings/corrections")
  async correct(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = requireActor(req);
    await this.day(a, id, "test:manage");
    const v = parse(ratingCorrectionSchema, body);
    return writeWithAudit(this.db, a, "test:manage", { op: "test_rating_correct", testDayId: id, parts: v.parts, players: v.playerIds.length }, async (tx) => {
      const [now] = await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
      if (!now) throw new NotFoundException();
      this.assertClosed(now);
      const changed = await correctRatings(tx, now, v, a.userId);
      if (changed === null) throw new ConflictException({ message: "Inzwischen hat sich etwas geändert. Bitte die Vorschau neu laden.", code: "changed" });
      if (!changed) throw invalidInput("Für diese Auswahl ändert sich nichts");
      return { changed };
    });
  }

  /** Löscht den Testtag mit allen Versuchen (Fremdschlüssel mit cascade). */
  @Delete("test-days/:id")
  @HttpCode(200)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    await this.day(a, id, "test:manage");
    return writeWithAudit(this.db, a, "test:manage", { op: "test_day_delete", testDayId: id }, async (tx) => {
      await tx.delete(s.testDays).where(eq(s.testDays.id, id));
      return { ok: true };
    });
  }

  // ---------- Versuche ----------

  /** Gemeinsame Prüfung für PUT und DELETE eines Versuchs. */
  private async target(a: ActorContext, id: string, playerId: string, key: string, attemptRaw: string) {
    const d = await this.day(a, id, "test:record");
    if (!METRIC_KEY.test(key)) throw new NotFoundException();
    const attempt = parse(attemptSchema, attemptRaw, "attempt");
    const test = (await this.testsOf(this.db, d.id)).find((t) => t.key === key);
    if (!test) throw new NotFoundException();
    if (attempt > test.attempts) throw invalidInput(`${test.name} hat ${test.attempts === 1 ? "einen Versuch" : `${test.attempts} Versuche`}`);
    if (!(await this.participants(this.db, d)).some((p) => p.id === playerId)) throw invalidInput("Athlet nimmt an diesem Testtag nicht teil");
    return { d, test, attempt };
  }

  /**
   * Versuch eintragen oder ändern. Idempotent: derselbe Wert noch einmal ändert nichts. Ein anderer Wert ersetzt eine vorhandene Zeile
   * nur, wenn `baseRevision` deren Stand trifft; sonst 409 mit dem aktuellen Wert (altes Handy überschreibt keine Korrektur). Dasselbe gilt
   * für ein leeres Feld: Ein geleerter Versuch kommt nur zurück, wenn die Eingabe das Leeren kannte (#454).
   */
  @Put("test-days/:id/results/:playerId/:key/:attempt")
  @UseGuards(ThrottlerGuard)
  async put(@Param("id", uuidPipe()) id: string, @Param("playerId", uuidPipe()) playerId: string, @Param("key") key: string, @Param("attempt") attemptRaw: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { d, test, attempt } = await this.target(a, id, playerId, key, attemptRaw);
    const v = parse(testAttemptSchema, body);
    this.assertOpen(d);
    const problem = testValueProblem(v.value, test);
    if (problem) throw invalidInput(`${test.name}: ${problem}`);
    return writeWithAudit(this.db, a, "test:record", { op: "test_result", testDayId: id, playerId, key, attempt }, async (tx) => {
      // Sperre auf den Testtag: Abschließen und Erfassen laufen nicht durcheinander.
      const [locked] = await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
      this.assertOpen(locked!);
      // #382: Der Testtag ist seinem Termin gefolgt, während dieser Wert auf dem Gerät wartete. Ohne Nachfrage bekäme er ein falsches Datum.
      if (locked!.eventId && v.heldOn && v.heldOn !== locked!.heldOn) {
        throw new ConflictException({ message: `Der Wert ${String(v.value).replace(".", ",")} gehört zum ${dotted(v.heldOn)}, der Testtag ist inzwischen am ${dotted(locked!.heldOn)}.`, code: "day_moved" });
      }
      const where = and(eq(s.measurements.testDayId, id), eq(s.measurements.playerId, playerId), eq(s.measurements.metricId, test.id), eq(s.measurements.attempt, attempt));
      const [existing] = await tx.select().from(s.measurements).where(where).for("update");
      if (existing) {
        if (sameValue(existing.value, v.value)) return { value: v.value, revision: existing.revision, created: false };
        if (!this.mayReplace(a, existing, v.baseRevision)) {
          throw new ConflictException({ message: "Inzwischen hat jemand diesen Versuch geändert.", code: "changed", value: Number(existing.value), revision: existing.revision, own: existing.recordedBy === a.userId });
        }
        const revision = existing.revision + 1;
        await tx.update(s.measurements).set({ value: String(v.value), revision, recordedBy: a.userId, recordedAt: new Date() }).where(eq(s.measurements.id, existing.id));
        return { value: v.value, revision, created: false };
      }
      const slot = { testDayId: id, playerId, metricId: test.id, attempt };
      const empty = await clearedRevision(tx, slot);
      if ((v.baseRevision ?? 0) !== empty) throw this.cleared(empty);
      const [row] = await withRevisions(tx, [slot]);
      await tx.insert(s.measurements).values({ ...row!, clubId: a.clubId, measuredAt: noonOf(locked!.heldOn), value: String(v.value), source: "manual", recordedBy: a.userId });
      return { value: v.value, revision: row!.revision, created: true };
    });
  }

  /** Versuch leeren. Mit `revision` nur, wenn der Stand noch stimmt, ohne nur die eigene unveränderte Zeile (409 sonst); fehlt sie, 404 (die Warteschlange räumt dann auf). */
  @Delete("test-days/:id/results/:playerId/:key/:attempt")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  async clear(@Param("id", uuidPipe()) id: string, @Param("playerId", uuidPipe()) playerId: string, @Param("key") key: string, @Param("attempt") attemptRaw: string, @Query("revision") revRaw: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const { d, test, attempt } = await this.target(a, id, playerId, key, attemptRaw);
    const revision = parse(revisionSchema, revRaw, "revision");
    this.assertOpen(d);
    return writeWithAudit(this.db, a, "test:record", { op: "test_result_clear", testDayId: id, playerId, key, attempt }, async (tx) => {
      const [locked] = await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
      this.assertOpen(locked!);
      const [existing] = await tx.select().from(s.measurements).where(and(eq(s.measurements.testDayId, id), eq(s.measurements.playerId, playerId),
        eq(s.measurements.metricId, test.id), eq(s.measurements.attempt, attempt))).for("update");
      if (!existing) throw new NotFoundException({ message: "Dieser Versuch ist schon leer.", revision: await clearedRevision(tx, { testDayId: id, playerId, metricId: test.id, attempt }) });
      if (!this.mayReplace(a, existing, revision)) {
        throw new ConflictException({ message: "Inzwischen hat jemand diesen Versuch geändert.", code: "changed", value: Number(existing.value), revision: existing.revision, own: existing.recordedBy === a.userId });
      }
      return { ok: true, revision: await clearAttempt(tx, { ...existing, testDayId: id, attempt }) };
    });
  }

  // ---------- CSV ----------

  /** Vorlage zum Ausfüllen: Teilnehmer mit ID, Nummer und Namen, je Test und Versuch eine Spalte (schon erfasste Werte stehen drin). */
  @Get("test-days/:id/template")
  async template(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const d = await this.day(a, id, "test:record");
    const tests = await this.testsOf(this.db, d.id);
    const players = await this.participants(this.db, d);
    const have = new Map((await this.results(this.db, d.id)).map((r) => [`${r.playerId}|${r.metricId}|${r.attempt}`, r.value]));
    const cols = tests.flatMap((t) => Array.from({ length: t.attempts }, (_, i) => ({ t, n: i + 1 })));
    const fmt = (v: number | undefined) => (v === undefined ? "" : String(v).replace(".", ","));
    const lines = [
      ["spieler_id", "nummer", "vorname", "nachname", ...cols.map((c) => `${c.t.key}_${c.n}`)].join(";"),
      ...players.map((p) => [p.id, p.number, p.firstName, p.lastName, ...cols.map((c) => fmt(have.get(`${p.id}|${c.t.id}|${c.n}`)))].map((x) => csvCell(x ?? null)).join(";")),
    ];
    const safe = `${d.heldOn}-${d.name}`.toLowerCase().replace(/[^a-z0-9äöüß-]+/g, "-").replace(/-+/g, "-").slice(0, 60);
    return { filename: `testtag-${safe}.csv`, csv: `\uFEFF${lines.join("\r\n")}\r\n` };
  }

  /** Prüft die Datei gegen Teilnehmer und Tests. Schreibt nichts. Gleiche Logik für Vorschau und Übernehmen. */
  private async planImport(a: ActorContext, id: string, body: unknown) {
    const d = await this.day(a, id, "test:record");
    const input = parse(testImportSchema, body);
    const tests = await this.testsOf(this.db, d.id);
    const { rows, errors } = parseTestCsv(input.csv, tests);
    const players = await this.participants(this.db, d);
    const byId = new Map(players.map((p) => [p.id, p]));
    const byNumber = new Map<number, typeof players>();
    for (const p of players) if (p.number !== null) byNumber.set(p.number, [...(byNumber.get(p.number) ?? []), p]);
    const existing = new Map((await this.results(this.db, d.id)).map((r) => [`${r.playerId}|${r.metricId}|${r.attempt}`, r]));
    const testByKey = new Map(tests.map((t) => [t.key, t]));
    const seen = new Map<string, number>();
    const plan: { line: number; playerId: string; name: string; values: { testId: string; key: string; attempt: number; value: number; status: "new" | "same" | "overwrite" | "skip"; revision: number | null }[] }[] = [];
    for (const r of rows) {
      const fail = (message: string) => errors.push({ line: r.line, message });
      const p = r.playerId ? byId.get(r.playerId) : r.number !== null ? (byNumber.get(r.number)?.length === 1 ? byNumber.get(r.number)![0] : undefined) : undefined;
      if (!p) { fail(r.playerId ? "Athlet nimmt an diesem Testtag nicht teil" : "Athlet nicht eindeutig (bitte spieler_id aus der Vorlage verwenden)"); continue; }
      if (seen.has(p.id)) { fail(`Athlet doppelt in der Datei (wie Zeile ${seen.get(p.id)})`); continue; }
      seen.set(p.id, r.line);
      const values: (typeof plan)[number]["values"] = [];
      let bad = false;
      for (const v of r.values) {
        const t = testByKey.get(v.key)!;
        const problem = testValueProblem(v.value, t);
        if (problem) { fail(`${t.name}, Versuch ${v.attempt}: ${problem}`); bad = true; continue; }
        const old = existing.get(`${p.id}|${t.id}|${v.attempt}`);
        const status = !old ? "new" : sameValue(old.value, v.value) ? "same" : input.overwrite ? "overwrite" : "skip";
        values.push({ testId: t.id, key: t.key, attempt: v.attempt, value: v.value, status, revision: old?.revision ?? null });
      }
      if (!bad) plan.push({ line: r.line, playerId: p.id, name: `${p.firstName} ${p.lastName}`.trim(), values });
    }
    errors.sort((x, y) => x.line - y.line);
    return { d, input, plan, errors };
  }

  @Post("test-days/:id/import/preview")
  @UseGuards(ThrottlerGuard)
  async importPreview(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { d, input, plan, errors } = await this.planImport(a, id, body);
    const all = plan.flatMap((r) => r.values);
    const count = (st: string) => all.filter((v) => v.status === st).length;
    return {
      hash: csvHash(input.csv), ok: errors.length === 0 && !d.closedAt, closed: d.closedAt !== null, errors,
      counts: { new: count("new"), overwrite: count("overwrite"), skip: count("skip"), same: count("same") },
      rows: plan.map((r) => ({ line: r.line, name: r.name, values: r.values.map(({ key, attempt, value, status }) => ({ key, attempt, value, status })) })),
    };
  }

  /** Alles oder nichts: nur mit fehlerfreier Vorschau derselben Datei (Hash). Vorhandene Versuche nur mit „überschreiben“. */
  @Post("test-days/:id/import")
  @UseGuards(ThrottlerGuard)
  async importCommit(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { d, input, plan, errors } = await this.planImport(a, id, body);
    if (!input.hash || input.hash !== csvHash(input.csv)) throw new ConflictException("Die Datei hat sich seit der Vorschau geändert. Bitte erneut prüfen.");
    if (errors.length) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: errors.slice(0, 20).map((e) => `Zeile ${e.line}: ${e.message}`) });
    this.assertOpen(d);
    const todo = plan.flatMap((r) => r.values.filter((v) => v.status === "new" || v.status === "overwrite").map((v) => ({ ...v, playerId: r.playerId })));
    try {
      return await writeWithAudit(this.db, a, "test:record", { op: "test_import", testDayId: id, count: todo.length, overwrite: input.overwrite }, async (tx) => {
        const [locked] = await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
        this.assertOpen(locked!);
        if (locked!.eventId && locked!.heldOn !== (input.heldOn ?? d.heldOn)) {
          throw new ConflictException({ message: `Der Testtag ist inzwischen am ${dotted(locked!.heldOn)}. Bitte prüfen, ob die Werte zu diesem Tag gehören, und dann noch einmal übernehmen.`, code: "day_moved" });
        }
        const at = noonOf(locked!.heldOn);
        const fresh = await withRevisions(tx, todo.filter((v) => v.status === "new").map((v) => ({ testDayId: id, playerId: v.playerId, metricId: v.testId, attempt: v.attempt, value: String(v.value) })));
        for (const v of fresh) await tx.insert(s.measurements).values({ ...v, clubId: a.clubId, measuredAt: at, source: "manual", recordedBy: a.userId });
        for (const v of todo) {
          if (v.status === "overwrite") {
            const done = await tx.update(s.measurements).set({ value: String(v.value), revision: sql`${s.measurements.revision} + 1`, recordedBy: a.userId, recordedAt: new Date() })
              .where(and(eq(s.measurements.testDayId, id), eq(s.measurements.playerId, v.playerId), eq(s.measurements.metricId, v.testId), eq(s.measurements.attempt, v.attempt), eq(s.measurements.revision, v.revision!)))
              .returning({ id: s.measurements.id });
            if (!done.length) throw new ConflictException("Inzwischen hat jemand Werte geändert. Bitte erneut prüfen.");
          }
        }
        return { written: todo.length, skipped: plan.flatMap((r) => r.values).length - todo.length };
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Inzwischen hat jemand Werte erfasst. Bitte erneut prüfen.");
      throw e;
    }
  }
}
