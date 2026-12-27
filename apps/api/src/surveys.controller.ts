import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  ANONYMOUS_MIN_RESPONSES, can, checkAnswer, LOAD_KEYS, SENSITIVE_METRIC_CATEGORIES, sessionLoad, translateServerText, mayAnswerForPlayer, summarize, surveyAnswerSchema, surveyCreateSchema, surveyPatchSchema, visiblePlayerIds,
  type ActorContext, type SurveyQuestion,
} from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { logSensitiveAccess } from "./sensitive-log";
import { askedPlayers, openRoundsForPlayers, openTimedRounds, sensitiveOf } from "./survey-rounds";
import { consentedIds } from "./sensitive-consent";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { CONFIG, DB } from "./tokens";
import { requestLocale } from "./i18n-filter";

type Survey = typeof s.surveys.$inferSelect;
type Round = typeof s.surveyRounds.$inferSelect;

const toQuestion = (q: typeof s.surveyQuestions.$inferSelect): SurveyQuestion => ({
  id: q.id, type: q.type as SurveyQuestion["type"], label: q.label, min: q.min, max: q.max, minLabel: q.minLabel, maxLabel: q.maxLabel,
  options: q.options, required: q.required, metricId: q.metricId,
});

/** Zufällige Reihenfolge (anonyme Freitexte: Reihenfolge darf nichts über die Antwortzeit verraten). */
function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

/**
 * v0.9.0 Teil D: Fragebögen (Modul `surveys`). Anlegen, ändern, löschen und alle Ergebnisse: `survey:manage`; nur Ergebnisse:
 * `survey:view`. Antworten: wer gefragt ist (Spieler selbst, Eltern stellvertretend wie bei Zusagen), solange der Durchgang offen ist.
 * Anonym: wer geantwortet hat steht in `survey_responses`, was geantwortet wurde ohne Bezug in `survey_answers`.
 */
@ApiTags("surveys")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("surveys")
export class SurveysController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private team(a: ActorContext, teamId: string) { return { type: "team" as const, clubId: a.clubId, teamId }; }
  private canManage(a: ActorContext, teamId: string, now: Date) { return can(a, "survey:manage", this.team(a, teamId), now); }
  private canView(a: ActorContext, teamId: string, now: Date) { return this.canManage(a, teamId, now) || can(a, "survey:view", this.team(a, teamId), now); }
  /**
   * Teil E und G: Werte zu Wellness und Belastung sieht nur, wer genau dafür das Recht hat (`wellness:view` bzw. `load:view`, nicht
   * `survey:*`, nicht der Admin ohne Teambezug), und nur bei eingeschaltetem Bereich.
   */
  private canSeeValues(a: ActorContext, sv: Survey, now: Date) {
    const sens = sensitiveOf(sv.kind);
    return sens ? a.modules.has(sens.module) && can(a, `${sens.module}:view`, this.team(a, sv.teamId), now) : this.canView(a, sv.teamId, now);
  }

  private async loadSurvey(a: ActorContext, id: string): Promise<Survey> {
    const [sv] = await this.db.select().from(s.surveys).where(and(eq(s.surveys.id, id), eq(s.surveys.clubId, a.clubId)));
    if (!sv) throw new NotFoundException();
    return sv;
  }

  private async questionsOf(surveyId: string) {
    return (await this.db.select().from(s.surveyQuestions).where(eq(s.surveyQuestions.surveyId, surveyId)).orderBy(asc(s.surveyQuestions.sort))).map(toQuestion);
  }

  /** Teil E: Fragen der mitgelieferten Vorlagen (Wellness) in der Sprache der Person; eigene Fragebögen bleiben, wie sie geschrieben sind. */
  private async shownQuestions(sv: Survey, req: any) {
    const qs = await this.questionsOf(sv.id);
    if (!sensitiveOf(sv.kind)) return qs;
    const loc = requestLocale(req);
    const tr = (x: string | null | undefined) => (x ? translateServerText(x, loc) : x ?? null);
    return qs.map((q) => ({ ...q, label: tr(q.label)!, minLabel: tr(q.minLabel), maxLabel: tr(q.maxLabel) }));
  }
  private shownTitle(sv: Survey, req: any) { return sensitiveOf(sv.kind) ? translateServerText(sv.title, requestLocale(req)) : sv.title; }

  /** Spieler, für die die Person in diesem Durchgang antworten darf und die gefragt sind. */
  private async answerablePlayers(a: ActorContext, sv: Survey, round: Round, now: Date) {
    const mine = [...visiblePlayerIds(a, now)].filter((id) => mayAnswerForPlayer(a, id, now));
    if (!mine.length) return [];
    return (await askedPlayers(this.db, sv, round)).filter((p) => mine.includes(p.id));
  }

  @Get("teams/:teamId/surveys")
  async list(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!this.canView(a, teamId, now)) throw new ForbiddenException();
    const rows = await this.db.select({
      sv: s.surveys,
      rounds: sql<number>`(select count(*)::int from survey_rounds r where r.survey_id = "surveys"."id")`,
      lastOpensAt: sql<string | null>`(select max(r.opens_at) from survey_rounds r where r.survey_id = "surveys"."id")`,
      subgroupName: s.teamSubgroups.name,
    }).from(s.surveys).leftJoin(s.teamSubgroups, eq(s.teamSubgroups.id, s.surveys.subgroupId))
      .where(and(eq(s.surveys.clubId, a.clubId), eq(s.surveys.teamId, teamId), eq(s.surveys.kind, "survey")))
      .orderBy(sql`${s.surveys.archivedAt} is not null`, desc(s.surveys.createdAt));
    return {
      canManage: this.canManage(a, teamId, now),
      items: rows.map((r) => ({
        id: r.sv.id, title: r.sv.title, anonymous: r.sv.anonymous, schedule: r.sv.schedule, results: r.sv.results, subgroupName: r.subgroupName,
        startsOn: r.sv.startsOn, endsOn: r.sv.endsOn, archived: !!r.sv.archivedAt, rounds: r.rounds, lastOpensAt: r.lastOpensAt,
      })),
    };
  }

  @Post("surveys")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(surveyCreateSchema, body);
    const now = new Date();
    if (!this.canManage(a, input.teamId, now)) throw new ForbiddenException("Für dieses Team darfst du keine Fragebögen anlegen.");
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, input.teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw invalidInput("Team unbekannt");
    if (input.subgroupId) {
      const [g] = await this.db.select({ id: s.teamSubgroups.id }).from(s.teamSubgroups).where(and(eq(s.teamSubgroups.id, input.subgroupId), eq(s.teamSubgroups.teamId, input.teamId)));
      if (!g) throw invalidInput("Teilgruppe unbekannt");
    }
    const metricIds = [...new Set(input.questions.flatMap((q) => (q.metricId ? [q.metricId] : [])))];
    if (metricIds.length !== input.questions.filter((q) => q.metricId).length) throw invalidInput("Jeder Messwert nur einmal");
    if (metricIds.length) {
      const ms = await this.db.select({ id: s.metricDefinitions.id, valueType: s.metricDefinitions.valueType, category: s.metricDefinitions.category }).from(s.metricDefinitions)
        .where(and(eq(s.metricDefinitions.clubId, a.clubId), inArray(s.metricDefinitions.id, metricIds), sql`${s.metricDefinitions.archivedAt} is null`));
      if (ms.length !== metricIds.length) throw invalidInput("Messwert unbekannt");
      // Wellness und Belastung sind Gesundheitsdaten: sie entstehen nur im Check-in bzw. in der Abfrage nach dem Termin, wo
      // Modul, Einwilligung und Sichtrecht (wellness:view/load:view) geprüft werden. Ein eigener Fragebogen umginge das.
      if (ms.some((m) => SENSITIVE_METRIC_CATEGORIES.includes(m.category))) throw invalidInput("Wellness- und Belastungswerte lassen sich nicht über einen eigenen Fragebogen erfassen");
    }
    const created = await writeWithAudit(this.db, a, "survey:manage", { op: "survey:create", teamId: input.teamId }, async (tx) => {
      const [sv] = await tx.insert(s.surveys).values({
        clubId: a.clubId, teamId: input.teamId, subgroupId: input.subgroupId ?? null, kind: "survey", title: input.title, anonymous: input.anonymous,
        results: input.results, schedule: input.schedule, weekdays: input.schedule === "weekly" ? [...new Set(input.weekdays)].sort() : [],
        timeLocal: input.schedule === "after_event" ? null : input.timeLocal!, openHours: input.openHours, startsOn: input.startsOn, endsOn: input.endsOn ?? null,
        eventTypes: input.schedule === "after_event" ? [...new Set(input.eventTypes)] : [], createdBy: a.userId,
      }).returning();
      await tx.insert(s.surveyQuestions).values(input.questions.map((q, i) => ({
        surveyId: sv!.id, clubId: a.clubId, sort: (i + 1) * 10, type: q.type, label: q.label,
        min: q.type === "scale" || q.type === "number" ? q.min ?? null : null, max: q.type === "scale" || q.type === "number" ? q.max ?? null : null,
        minLabel: q.type === "scale" ? q.minLabel || null : null, maxLabel: q.type === "scale" ? q.maxLabel || null : null,
        options: q.type === "choice" ? q.options ?? [] : [], required: q.required ?? false, metricId: q.metricId ?? null,
      })));
      return sv!;
    });
    // Ist der erste Durchgang schon fällig (z. B. einmalig ab jetzt), öffnet er sofort statt erst beim nächsten Lauf des Workers.
    const opened = await openTimedRounds(this.db, created, await clubTimezone(this.db, a.clubId), now, { pushEnabled: pushEnabled(this.cfg) });
    return { id: created.id, opened: opened.rounds };
  }

  @Get("surveys/:id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const sv = await this.loadSurvey(a, id);
    const now = new Date();
    if (!this.canView(a, sv.teamId, now)) throw new NotFoundException();
    const rounds = await this.db.select({
      r: s.surveyRounds, responses: sql<number>`(select count(*)::int from survey_responses x where x.round_id = "survey_rounds"."id")`,
      eventType: s.events.type, eventStartsAt: s.events.startsAt,
    }).from(s.surveyRounds).leftJoin(s.events, eq(s.events.id, s.surveyRounds.eventId))
      .where(eq(s.surveyRounds.surveyId, id)).orderBy(desc(s.surveyRounds.opensAt)).limit(50);
    const [team] = await this.db.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, sv.teamId));
    const [sub] = sv.subgroupId ? await this.db.select({ name: s.teamSubgroups.name }).from(s.teamSubgroups).where(eq(s.teamSubgroups.id, sv.subgroupId)) : [];
    return {
      id: sv.id, teamId: sv.teamId, teamName: team?.name ?? "", subgroupName: sub?.name ?? null, title: sv.title, anonymous: sv.anonymous, results: sv.results,
      schedule: sv.schedule, weekdays: sv.weekdays, timeLocal: sv.timeLocal, openHours: sv.openHours, startsOn: sv.startsOn, endsOn: sv.endsOn,
      eventTypes: sv.eventTypes, archived: !!sv.archivedAt, canManage: this.canManage(a, sv.teamId, now),
      questions: await this.questionsOf(id),
      rounds: await Promise.all(rounds.map(async (x) => ({
        id: x.r.id, opensAt: x.r.opensAt, closesAt: x.r.closesAt, open: x.r.opensAt <= now && now < x.r.closesAt, responses: x.responses,
        asked: (await askedPlayers(this.db, sv, x.r)).length, eventType: x.eventType, eventStartsAt: x.eventStartsAt,
      }))),
    };
  }

  /** Titel, Ende und Archiv. Zeitplan und Fragen bleiben fest, damit die Durchgänge vergleichbar sind (neuer Fragebogen statt Umbau). */
  @Patch("surveys/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const sv = await this.loadSurvey(a, id);
    if (!this.canManage(a, sv.teamId, new Date())) throw new ForbiddenException();
    const v = parse(surveyPatchSchema, body);
    if (v.endsOn && v.endsOn < sv.startsOn) throw invalidInput("Ende muss nach dem Beginn liegen");
    await writeWithAudit(this.db, a, "survey:manage", { op: "survey:update", surveyId: id }, async (tx) => {
      await tx.update(s.surveys).set({
        ...(v.title !== undefined ? { title: v.title } : {}), ...(v.endsOn !== undefined ? { endsOn: v.endsOn } : {}),
        ...(v.archived !== undefined ? { archivedAt: v.archived ? sv.archivedAt ?? new Date() : null } : {}),
      }).where(eq(s.surveys.id, id));
    });
    return { ok: true };
  }

  /** Löschen samt Durchgängen, Antworten und daraus entstandenen Messwerten (Fremdschlüssel mit ON DELETE CASCADE). */
  @Delete("surveys/:id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const sv = await this.loadSurvey(a, id);
    if (!this.canManage(a, sv.teamId, new Date())) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "survey:manage", { op: "survey:delete", surveyId: id }, async (tx) => {
      await tx.delete(s.notifications).where(and(eq(s.notifications.status, "pending"), eq(s.notifications.clubId, a.clubId),
        sql`${s.notifications.payload}->>'surveyRoundId' in (select id::text from survey_rounds where survey_id = ${id})`));
      await tx.delete(s.surveys).where(eq(s.surveys.id, id));
    });
  }

  /** Offene Fragebögen für mich und meine Kinder (Startseite, „Fragebögen“). */
  @Get("me/surveys")
  async mine(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const mine = [...visiblePlayerIds(a, now)].filter((id) => mayAnswerForPlayer(a, id, now));
    const rows = await openRoundsForPlayers(this.db, a.clubId, mine, now);
    const eventIds = [...new Set(rows.map((r) => r.round.eventId).filter((x): x is string => !!x))];
    const events = new Map((eventIds.length ? await this.db.select({ id: s.events.id, type: s.events.type, startsAt: s.events.startsAt }).from(s.events)
      .where(inArray(s.events.id, eventIds)) : []).map((e) => [e.id, { type: e.type, startsAt: e.startsAt }]));
    const out = [];
    for (const { round, sv } of rows) {
      const players = (await askedPlayers(this.db, sv, round)).filter((p) => mine.includes(p.id));
      if (!players.length) continue;
      const done = new Set((await this.db.select({ id: s.surveyResponses.playerId }).from(s.surveyResponses)
        .where(and(eq(s.surveyResponses.roundId, round.id), inArray(s.surveyResponses.playerId, players.map((p) => p.id))))).map((r) => r.id));
      out.push({
        roundId: round.id, title: this.shownTitle(sv, req), kind: sv.kind, anonymous: sv.anonymous, closesAt: round.closesAt,
        event: round.eventId ? events.get(round.eventId) ?? null : null,
        players: players.map((p) => ({ id: p.id, firstName: p.firstName, self: a.ownPlayer?.playerId === p.id, answered: done.has(p.id) })),
      });
    }
    return { items: out };
  }

  /** Durchgang zum Antworten bzw. Ansehen. */
  @Get("survey-rounds/:id")
  async round(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const { sv, round } = await this.loadRound(a, id);
    const players = await this.answerablePlayers(a, sv, round, now);
    const staff = this.canSeeValues(a, sv, now);
    if (!players.length && !staff) throw new NotFoundException();
    const done = players.length ? new Set((await this.db.select({ id: s.surveyResponses.playerId }).from(s.surveyResponses)
      .where(and(eq(s.surveyResponses.roundId, id), inArray(s.surveyResponses.playerId, players.map((p) => p.id))))).map((r) => r.id)) : new Set<string>();
    // Teil G: Minuten mit der Termindauer vorbelegen.
    let defaults: Record<string, number> = {};
    // Durchgang nach einem Termin: der Termin steht dabei, damit klar ist, welches Training oder Spiel gemeint ist.
    const [ev] = round.eventId ? await this.db.select({ type: s.events.type, startsAt: s.events.startsAt, endsAt: s.events.endsAt }).from(s.events).where(eq(s.events.id, round.eventId)) : [];
    if (sv.kind === "session_load" && round.eventId) {
      const [mm] = await this.db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.templateKey, LOAD_KEYS.minutes)));
      const q = mm && (await this.questionsOf(sv.id)).find((x) => x.metricId === mm.id);
      if (ev && q) defaults = { [q.id]: Math.max(0, Math.round((ev.endsAt.getTime() - ev.startsAt.getTime()) / 60_000)) };
    }
    return {
      defaults,
      event: ev ? { type: ev.type, startsAt: ev.startsAt } : null,
      id: round.id, surveyId: sv.id, title: this.shownTitle(sv, req), anonymous: sv.anonymous, results: sv.results, opensAt: round.opensAt, closesAt: round.closesAt,
      kind: sv.kind, open: round.opensAt <= now && now < round.closesAt, canSeeResults: staff || (sv.results === "staff_and_team" && players.length > 0),
      questions: await this.shownQuestions(sv, req),
      players: players.map((p) => ({ id: p.id, firstName: p.firstName, self: a.ownPlayer?.playerId === p.id, answered: done.has(p.id) })),
    };
  }

  private async loadRound(a: ActorContext, id: string) {
    const [row] = await this.db.select({ round: s.surveyRounds, sv: s.surveys }).from(s.surveyRounds).innerJoin(s.surveys, eq(s.surveys.id, s.surveyRounds.surveyId))
      .where(and(eq(s.surveyRounds.id, id), eq(s.surveyRounds.clubId, a.clubId)));
    if (!row) throw new NotFoundException();
    return row;
  }

  /**
   * Antworten für einen Spieler. Nur gefragte Spieler, nur im offenen Durchgang, einmal (409 bei zweiter Antwort; anonym ließe
   * sich ohne Zuordnung ohnehin nichts ändern). Fragen mit Messwert schreiben eine Zeile in `measurements`.
   */
  @Post("survey-rounds/:id/answers")
  @HttpCode(200)
  async answer(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(surveyAnswerSchema, body);
    const now = new Date();
    const { sv, round } = await this.loadRound(a, id);
    if (!mayAnswerForPlayer(a, input.playerId, now) || !visiblePlayerIds(a, now).has(input.playerId)) throw new ForbiddenException("Für diesen Spieler darfst du nicht antworten.");
    const sens = sensitiveOf(sv.kind);
    if (sens) {
      const [p] = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players)
        .where(and(eq(s.players.id, input.playerId), eq(s.players.clubId, a.clubId)));
      if (!p || !(await consentedIds(this.db, a.clubId, [p], sens.purpose, now)).has(p.id)) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    }
    if (!(await askedPlayers(this.db, sv, round)).some((p) => p.id === input.playerId)) throw new ForbiddenException("Dieser Spieler ist in diesem Fragebogen nicht gefragt.");
    if (now < round.opensAt || now >= round.closesAt) throw new ConflictException("Der Fragebogen ist nicht mehr offen.");
    const questions = await this.questionsOf(sv.id);
    const byId = new Map(input.answers.map((x) => [x.questionId, x.value]));
    if (byId.size !== input.answers.length) throw invalidInput("Jede Frage nur einmal");
    if ([...byId.keys()].some((k) => !questions.some((q) => q.id === k))) throw invalidInput("Frage gehört nicht zu diesem Fragebogen");
    const checked: { q: SurveyQuestion; num?: number; text?: string }[] = [];
    const errors: string[] = [];
    for (const q of questions) {
      const r = checkAnswer(q, byId.get(q.id));
      if (r.error) errors.push(`${q.label}: ${r.error}`);
      else if (r.num !== undefined || r.text !== undefined) checked.push({ q, ...r });
    }
    if (errors.length) throw invalidInput(errors[0]!);
    if (!checked.length) throw invalidInput("Bitte mindestens eine Frage beantworten");
    await this.db.transaction(async (tx) => {
      const [resp] = await tx.insert(s.surveyResponses).values({ roundId: id, clubId: a.clubId, playerId: input.playerId, answeredByUserId: a.userId, answeredAt: now })
        .onConflictDoNothing().returning();
      if (!resp) throw new ConflictException("Hier wurde schon geantwortet.");
      const plain = checked.filter((c) => !c.q.metricId);
      // Anonym in zufälliger Reihenfolge, damit auch die Einfügereihenfolge nichts verrät.
      if (plain.length) await tx.insert(s.surveyAnswers).values((sv.anonymous ? shuffle(plain) : plain).map((c) => ({
        roundId: id, clubId: a.clubId, questionId: c.q.id, responsePlayerId: sv.anonymous ? null : input.playerId,
        valueNum: c.num !== undefined ? String(c.num) : null, valueText: c.text ?? null,
      })));
      const metric = checked.filter((c) => c.q.metricId && c.num !== undefined);
      const measuredAt = round.eventId ? round.opensAt : now;
      if (metric.length) await tx.insert(s.measurements).values(metric.map((c) => ({
        clubId: a.clubId, metricId: c.q.metricId!, playerId: input.playerId, measuredAt, value: String(c.num),
        eventId: round.eventId, source: "survey", recordedBy: a.userId, surveyRoundId: id,
      })));
      // Teil G: Belastung der Einheit = Anstrengung × Minuten, als gerechneter Messwert (source derived) am selben Durchgang.
      if (sv.kind === "session_load") {
        const keyed = await tx.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.templateKey }).from(s.metricDefinitions)
          .where(and(eq(s.metricDefinitions.clubId, a.clubId), inArray(s.metricDefinitions.templateKey, [LOAD_KEYS.rpe, LOAD_KEYS.minutes, LOAD_KEYS.session])));
        const idOf = (k: string) => keyed.find((m) => m.key === k)?.id;
        const val = (k: string) => metric.find((c) => c.q.metricId === idOf(k))?.num;
        const rpe = val(LOAD_KEYS.rpe), minutes = val(LOAD_KEYS.minutes), sessionId = idOf(LOAD_KEYS.session);
        if (rpe !== undefined && minutes !== undefined && sessionId) await tx.insert(s.measurements).values({
          clubId: a.clubId, metricId: sessionId, playerId: input.playerId, measuredAt, value: String(sessionLoad(rpe, minutes)),
          eventId: round.eventId, source: "derived", recordedBy: a.userId, surveyRoundId: id,
        });
      }
    });
    return { ok: true };
  }

  /**
   * Ergebnis eines Durchgangs. Trainerstab (`survey:view`/`survey:manage`): Zusammenfassung, bei nicht anonymen auch je Spieler.
   * Team bei `staff_and_team`: nur die Zusammenfassung, nach eigener Antwort oder nach Schluss. Anonym erst ab 3 Antworten.
   */
  @Get("survey-rounds/:id/results")
  async results(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const { sv, round } = await this.loadRound(a, id);
    const staff = this.canSeeValues(a, sv, now);
    if (!staff) {
      const players = sv.results === "staff_and_team" ? await this.answerablePlayers(a, sv, round, now) : [];
      if (!players.length) throw new NotFoundException();
      const answered = await this.db.select({ id: s.surveyResponses.playerId }).from(s.surveyResponses)
        .where(and(eq(s.surveyResponses.roundId, id), inArray(s.surveyResponses.playerId, players.map((p) => p.id))));
      if (!answered.length && now < round.closesAt) throw new ForbiddenException("Das Ergebnis siehst du nach deiner Antwort oder nach dem Schluss.");
    }
    const questions = await this.shownQuestions(sv, req);
    const allResponses = await this.db.select({ playerId: s.surveyResponses.playerId, answeredAt: s.surveyResponses.answeredAt, firstName: s.players.firstName, lastName: s.players.lastName,
      birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.surveyResponses).innerJoin(s.players, eq(s.players.id, s.surveyResponses.playerId)).where(eq(s.surveyResponses.roundId, id));
    // Wellness und Belastung: Antworten nur, solange die Einwilligung gilt (z. B. nicht mehr nach neuem eigenen Spielerkonto).
    const sens = sensitiveOf(sv.kind);
    const consented = sens ? await consentedIds(this.db, a.clubId, allResponses.map((r) => ({ id: r.playerId, birthDate: r.birthDate, userId: r.userId })), sens.purpose, now) : null;
    const responses = consented ? allResponses.filter((r) => consented.has(r.playerId)) : allResponses;
    const asked = await askedPlayers(this.db, sv, round);
    if (sv.anonymous && responses.length < ANONYMOUS_MIN_RESPONSES) {
      return { roundId: id, title: this.shownTitle(sv, req), anonymous: true, responses: responses.length, asked: asked.length, hiddenUntil: ANONYMOUS_MIN_RESPONSES, questions, summary: null, perPlayer: null };
    }
    const answers = await this.db.select({ questionId: s.surveyAnswers.questionId, playerId: s.surveyAnswers.responsePlayerId, num: s.surveyAnswers.valueNum, text: s.surveyAnswers.valueText })
      .from(s.surveyAnswers).where(eq(s.surveyAnswers.roundId, id));
    const metricRows = await this.db.select({ metricId: s.measurements.metricId, playerId: s.measurements.playerId, value: s.measurements.value })
      .from(s.measurements).where(and(eq(s.measurements.surveyRoundId, id), isNotNull(s.measurements.surveyRoundId)));
    const all = [
      ...answers.map((x) => ({ questionId: x.questionId, playerId: x.playerId, num: x.num === null ? null : Number(x.num), text: x.text })),
      ...metricRows.flatMap((m) => questions.filter((q) => q.metricId === m.metricId).map((q) => ({ questionId: q.id, playerId: m.playerId, num: Number(m.value), text: null }))),
    ].filter((x) => !consented || (x.playerId !== null && consented.has(x.playerId)));
    if (sens) await logSensitiveAccess(this.db, a, sens.module, "survey", all.flatMap((x) => (x.playerId ? [x.playerId] : [])), now);
    const summary = summarize(questions, all).map((x) => ({ ...x, texts: sv.anonymous ? shuffle(x.texts) : x.texts }));
    // Einzelantworten nur für den Trainerstab und nur bei nicht anonymen Fragebögen.
    const perPlayer = staff && !sv.anonymous
      ? responses.sort((x, y) => x.firstName.localeCompare(y.firstName, "de")).map((r) => ({
        playerId: r.playerId, name: `${r.firstName} ${r.lastName}`.trim(), answeredAt: r.answeredAt,
        answers: Object.fromEntries(all.filter((x) => x.playerId === r.playerId).map((x) => [x.questionId, x.num ?? x.text])),
      }))
      : null;
    return {
      roundId: id, title: this.shownTitle(sv, req), anonymous: sv.anonymous, responses: responses.length, asked: asked.length, hiddenUntil: null, questions,
      summary: staff ? summary : summary.map((x) => ({ ...x, texts: [] })), perPlayer,
      missing: staff && !sv.anonymous ? asked.filter((p) => !responses.some((r) => r.playerId === p.id)).map((p) => `${p.firstName} ${p.lastName}`.trim()) : null,
    };
  }
}
