import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  can, fitnessStatusSchema, healthRecordCreateSchema, healthDatesConflict, healthRecordPatchSchema, healthTreatmentSchema, HEALTH_PURPOSE, mayGrantAs, visiblePlayerIds,
  type ActorContext, type HealthLogAction,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { consentStates, insertConsent, mayRevokeOwnConsent, revokeOnlyChildren, revokeOwnConsent, shownConsentText } from "./sensitive-consent";
import { DB } from "./tokens";

type Q = Db | Tx;

/** Lesezugriff ins Protokoll schreiben (gleiche Transaktion wie das Lesen; ohne Zeile keine Antwort). */
export async function logHealthAccess(tx: Tx, clubId: string, actorUserId: string | null, playerIds: readonly string[], action: HealthLogAction, recordId: string | null = null) {
  if (!playerIds.length) return;
  await tx.insert(s.healthAccessLog).values(playerIds.map((playerId) => ({ clubId, playerId, actorUserId, action, recordId })));
}

/** Einträge eines Spielers mit Behandlungen (neueste zuerst). */
export async function healthRecordsOf(q: Q, playerIds: readonly string[]) {
  if (!playerIds.length) return [];
  const records = await q.select().from(s.healthRecords).where(inArray(s.healthRecords.playerId, [...playerIds])).orderBy(desc(s.healthRecords.occurredOn), desc(s.healthRecords.createdAt));
  const treatments = records.length ? await q.select().from(s.healthTreatments).where(inArray(s.healthTreatments.recordId, records.map((r) => r.id))).orderBy(asc(s.healthTreatments.treatedOn)) : [];
  return records.map((r) => ({
    id: r.id, playerId: r.playerId, kind: r.kind, title: r.title, bodyRegion: r.bodyRegion, occurredOn: r.occurredOn, note: r.note, closedOn: r.closedOn,
    treatments: treatments.filter((t) => t.recordId === r.id).map((t) => ({ id: t.id, treatedOn: t.treatedOn, note: t.note })),
  }));
}

/**
 * v0.9.0 Teil J Gesundheit (Modul `health`, Standard aus, #34/#35). Details (Einträge, Behandlungen) nur mit `health:record`
 * (keine Standardrolle) und für die betroffene Person; jeder Lesezugriff anderer steht im Protokoll. Spielfähigkeit ohne Details
 * mit `health:status` (Trainerstab). Einträge und Spielfähigkeit nur mit Einwilligung (`consents.purpose = 'health'`, Rechtsprüfung
 * 21.12.: auch „eingeschränkt“ und „nicht spielfähig“ sind Gesundheitsdaten); ohne bleibt die Ausfallmeldung ohne Grund.
 */
@ApiTags("health")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("health")
export class PlayerHealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private team(a: ActorContext, teamId: string) { return { type: "team" as const, clubId: a.clubId, teamId }; }

  /** Selbst oder Elternteil (`consent:answer`). */
  private role(a: ActorContext, playerId: string, now: Date): "own" | "parent" | null {
    if (a.ownPlayer?.playerId === playerId) return "own";
    return can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now) ? "parent" : null;
  }

  private async player(a: ActorContext, id: string) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    return p;
  }

  /** Was die Person beim Spieler darf: Details (`record`), nur Status (`status`) oder als Betroffene (`own`). */
  private async access(a: ActorContext, playerId: string, now: Date) {
    const teamIds = await playerTeamIdsAt(this.db, playerId, now);
    const record = teamIds.some((t) => can(a, "health:record", this.team(a, t), now));
    const status = record || teamIds.some((t) => can(a, "health:status", this.team(a, t), now));
    return { record, status, own: this.role(a, playerId, now) !== null };
  }

  private async consentOk(clubId: string, p: { id: string; birthDate: string; userId: string | null }, now: Date) {
    return (await consentStates(this.db, clubId, [p], HEALTH_PURPOSE, now, true)).get(p.id) === "ok";
  }

  private async statusOf(playerIds: readonly string[]) {
    if (!playerIds.length) return new Map<string, { status: string; until: string | null; updatedAt: Date }>();
    const rows = await this.db.select().from(s.playerFitnessStatus).where(inArray(s.playerFitnessStatus.playerId, [...playerIds]));
    return new Map(rows.map((r) => [r.playerId, { status: r.status, until: r.untilDate, updatedAt: r.updatedAt }]));
  }

  /** Team: Spielfähigkeit aller Spieler; mit `health:record` dazu die offenen Einträge (Protokoll je Spieler mit Einträgen). */
  @Get("teams/:teamId/health")
  async teamHealth(@Param("teamId", uuidPipe()) teamId: string, @Query("view") view: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const mayRecord = can(a, "health:record", this.team(a, teamId), now);
    // `?view=status` („Heute im Team“): nur die Spielfähigkeit, auch für Berechtigte, also ohne Einblick in Einträge und ohne Protokollzeile.
    const canRecord = mayRecord && view !== "status";
    if (!mayRecord && !can(a, "health:status", this.team(a, teamId), now)) throw new ForbiddenException();
    const players = (await teamPlayersAt(this.db, teamId, now)).sort((x, y) => x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de"));
    const consent = await consentStates(this.db, a.clubId, players, HEALTH_PURPOSE, now, true);
    // Spielfähigkeit und Einträge nur bei gültiger Einwilligung zeigen (alte Werte ohne Einwilligung bleiben unsichtbar).
    const allowed = players.filter((p) => consent.get(p.id) === "ok").map((p) => p.id);
    const status = await this.statusOf(allowed);
    const open = canRecord ? await this.db.transaction(async (tx) => {
      const recs = (await healthRecordsOf(tx, allowed)).filter((r) => !r.closedOn || healthDatesConflict(r)); // Widersprüchliche Daten (#455) auch nach dem Abschluss, damit sie jemand klärt.
      await logHealthAccess(tx, a.clubId, a.userId, [...new Set(recs.map((r) => r.playerId))], "view_list");
      return recs;
    }) : [];
    return {
      canRecord,
      players: players.map((p) => ({
        playerId: p.id, name: `${p.firstName} ${p.lastName}`.trim(), status: status.get(p.id)?.status ?? null, until: status.get(p.id)?.until ?? null,
        ...(canRecord ? { consent: consent.get(p.id) === "ok", open: open.filter((r) => r.playerId === p.id).map((r) => ({ id: r.id, kind: r.kind, title: r.title, occurredOn: r.occurredOn, datesConflict: healthDatesConflict(r) })) } : {}),
      })),
    };
  }

  /** Ein Spieler: Status für den Trainerstab; Einträge für `health:record` (protokolliert) und die betroffene Person mit Protokoll. */
  @Get("players/:id/health")
  async playerHealth(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const p = await this.player(a, id);
    const acc = await this.access(a, id, now);
    if (!acc.status && !acc.own) throw new NotFoundException();
    const consent = await this.consentOk(a.clubId, p, now);
    // Ohne Einwilligung sieht nur die betroffene Person einen alten Stand (Auskunft), der Trainerstab und die Physio nicht.
    const st = consent || acc.own ? (await this.statusOf([id])).get(id) ?? null : null;
    const base = { playerId: id, name: `${p.firstName} ${p.lastName}`.trim(), canRecord: acc.record, status: st?.status ?? null, until: st?.until ?? null, consent };
    // Auch Einträge und Behandlungen: ausgeblendet, nicht gelöscht; nach neuer Zustimmung sind sie wieder da.
    if (!acc.own && (!acc.record || !consent)) return base;
    const records = await this.db.transaction(async (tx) => {
      if (!acc.own) await logHealthAccess(tx, a.clubId, a.userId, [id], "view_record");
      return healthRecordsOf(tx, [id]);
    });
    if (!acc.own) return { ...base, records };
    const log = await this.db.select({ at: s.healthAccessLog.at, action: s.healthAccessLog.action, by: s.users.name }).from(s.healthAccessLog)
      .leftJoin(s.users, eq(s.users.id, s.healthAccessLog.actorUserId)).where(eq(s.healthAccessLog.playerId, id)).orderBy(desc(s.healthAccessLog.at)).limit(200);
    return { ...base, records, log: log.map((l) => ({ at: l.at, action: l.action, by: l.by ?? null })) };
  }

  private async recorderFor(a: ActorContext, playerId: string, now: Date) {
    const p = await this.player(a, playerId);
    if (!(await this.access(a, playerId, now)).record) throw new NotFoundException();
    return p;
  }

  @Put("players/:id/health/status")
  @HttpCode(200)
  async setStatus(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const p = await this.recorderFor(a, id, now);
    const v = parse(fitnessStatusSchema, body);
    if (!(await this.consentOk(a.clubId, p, now))) throw new ForbiddenException("Ohne Einwilligung lässt sich die Spielfähigkeit nicht speichern.");
    await writeWithAudit(this.db, a, "health:record", { playerId: id, op: "status" }, async (tx) => {
      const row = { status: v.status, untilDate: v.until ?? null, updatedBy: a.userId, updatedAt: now };
      await tx.insert(s.playerFitnessStatus).values({ playerId: id, clubId: a.clubId, ...row }).onConflictDoUpdate({ target: s.playerFitnessStatus.playerId, set: row });
    });
    return { status: v.status, until: v.until ?? null };
  }

  @Post("players/:id/health/records")
  async createRecord(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const p = await this.recorderFor(a, id, now);
    const v = parse(healthRecordCreateSchema, body);
    if (!(await this.consentOk(a.clubId, p, now))) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    const [r] = await writeWithAudit(this.db, a, "health:record", { playerId: id, op: "create" }, (tx) =>
      tx.insert(s.healthRecords).values({ clubId: a.clubId, playerId: id, kind: v.kind, title: v.title, bodyRegion: v.bodyRegion || null, occurredOn: v.occurredOn, note: v.note, createdBy: a.userId }).returning());
    return { id: r!.id };
  }

  private async recordFor(a: ActorContext, id: string, now: Date) {
    const [r] = await this.db.select().from(s.healthRecords).where(and(eq(s.healthRecords.id, id), eq(s.healthRecords.clubId, a.clubId)));
    if (!r) throw new NotFoundException();
    const p = await this.recorderFor(a, r.playerId, now);
    return { r, p };
  }

  @Patch("health/records/:id")
  async updateRecord(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const { r, p } = await this.recordFor(a, id, now);
    const v = parse(healthRecordPatchSchema, body);
    // Ein Zahlendreher nach vorn schöbe das Löschen um Jahre hinaus. „Heute“ kommt vom Gerät, deshalb zählt der späteste Kalendertag der Welt (UTC+14).
    if (v.closedOn && v.closedOn > new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10)) {
      throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["closedOn: Das Datum liegt in der Zukunft"] });
    }
    if (!(await this.consentOk(a.clubId, p, now))) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    await writeWithAudit(this.db, a, "health:record", { playerId: r.playerId, op: "update", recordId: id }, async (tx) => {
      // #455: Der Gesamtstand zählt, nicht das einzelne Feld. Gesperrt gelesen, damit zwei gleichzeitige Änderungen nicht zusammen einen Widerspruch ergeben.
      const [cur] = await tx.select({ occurredOn: s.healthRecords.occurredOn, closedOn: s.healthRecords.closedOn }).from(s.healthRecords).where(eq(s.healthRecords.id, id)).for("update");
      if (!cur) throw new NotFoundException();
      if (healthDatesConflict({ occurredOn: v.occurredOn ?? cur.occurredOn, closedOn: v.closedOn === undefined ? cur.closedOn : v.closedOn })) {
        const text = "Der Abschluss darf nicht vor dem Beginn liegen.";
        const sent = (["occurredOn", "closedOn"] as const).filter((f) => v[f] !== undefined);
        throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: sent.length ? sent.map((f) => `${f}: ${text}`) : [text] });
      }
      await tx.update(s.healthRecords).set({ ...v, ...(v.bodyRegion !== undefined ? { bodyRegion: v.bodyRegion || null } : {}), updatedAt: now }).where(eq(s.healthRecords.id, id));
    });
    return { ok: true };
  }

  @Delete("health/records/:id")
  @HttpCode(200)
  async deleteRecord(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { r } = await this.recordFor(a, id, new Date());
    await writeWithAudit(this.db, a, "health:record", { playerId: r.playerId, op: "delete", recordId: id }, (tx) => tx.delete(s.healthRecords).where(eq(s.healthRecords.id, id)));
    return { ok: true };
  }

  @Post("health/records/:id/treatments")
  async addTreatment(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const { r, p } = await this.recordFor(a, id, now);
    const v = parse(healthTreatmentSchema, body);
    if (!(await this.consentOk(a.clubId, p, now))) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    const [t] = await writeWithAudit(this.db, a, "health:record", { playerId: r.playerId, op: "treatment", recordId: id }, (tx) =>
      tx.insert(s.healthTreatments).values({ recordId: id, clubId: a.clubId, treatedOn: v.treatedOn, note: v.note, createdBy: a.userId }).returning());
    return { id: t!.id };
  }

  // ---------- Einwilligung (eigener Spieler, Kinder) ----------

  @Get("me/health")
  async mine(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const ids = [...visiblePlayerIds(a, now)].filter((id) => this.role(a, id, now) !== null);
    const players = ids.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.players).where(and(inArray(s.players.id, ids), isNull(s.players.anonymizedAt))) : [];
    const given = players.length ? await this.db.select({ playerId: s.consents.playerId }).from(s.consents)
      .where(and(inArray(s.consents.playerId, players.map((p) => p.id)), eq(s.consents.purpose, HEALTH_PURPOSE), eq(s.consents.guardianUserId, a.userId), isNull(s.consents.revokedAt))) : [];
    const st = await consentStates(this.db, a.clubId, players, HEALTH_PURPOSE, now, true);
    // Ab der Altersgrenze: eine früher gegebene Einwilligung bleibt widerrufbar, sonst nichts (keine Einträge).
    const only = (await revokeOnlyChildren(this.db, a, now)).filter((p) => p.given.some((g) => g.purpose === HEALTH_PURPOSE));
    return {
      players: [...players.map((p) => {
        const role = this.role(a, p.id, now)!;
        return { playerId: p.id, firstName: p.firstName, self: role === "own", state: st.get(p.id), mine: given.some((g) => g.playerId === p.id), canGrant: mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now) };
      }), ...only.map((p) => ({ playerId: p.id, firstName: p.firstName, self: false, mine: true, canGrant: false, revokeOnly: true }))],
    };
  }

  @Put("me/health-consents/:playerId")
  @HttpCode(200)
  async grant(@Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const role = this.role(a, playerId, now);
    if (!role) throw new NotFoundException();
    const p = await this.player(a, playerId);
    if (!mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now)) throw new ForbiddenException("Volljährige Athleten willigen selbst ein.");
    const textVersion = shownConsentText(body, HEALTH_PURPOSE);
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "grant", purpose: HEALTH_PURPOSE }, (tx) => insertConsent(tx, a.userId, playerId, HEALTH_PURPOSE, textVersion, now));
    return { state: (await consentStates(this.db, a.clubId, [p], HEALTH_PURPOSE, now, true)).get(p.id) };
  }

  /** Widerruf: alle Zustimmungen enden, Einträge, Behandlungen und Spielfähigkeit werden gelöscht; das Protokoll bleibt. */
  @Delete("me/health-consents/:playerId")
  @HttpCode(200)
  async revoke(@Param("playerId", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (await mayRevokeOwnConsent(this.db, a, playerId, HEALTH_PURPOSE, now)) {
      await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose: HEALTH_PURPOSE }, async (tx) => {
        if (await revokeOwnConsent(tx, a, playerId, HEALTH_PURPOSE, now)) await eraseHealth(tx, a.clubId, playerId);
      });
      return { ok: true }; // keine Anzahl: das Elternteil darf die Einträge nicht mehr sehen
    }
    if (!this.role(a, playerId, now)) throw new NotFoundException();
    await this.player(a, playerId);
    const deleted = await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose: HEALTH_PURPOSE }, async (tx) => {
      await tx.update(s.consents).set({ revokedAt: now }).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, HEALTH_PURPOSE), isNull(s.consents.revokedAt)));
      return eraseHealth(tx, a.clubId, playerId);
    });
    return { deleted };
  }
}

/** Einträge mit Behandlungen und Spielfähigkeit eines Spielers löschen (Widerruf der Einwilligung). */
export async function eraseHealth(tx: Tx, clubId: string, playerId: string): Promise<number> {
  await tx.delete(s.playerFitnessStatus).where(and(eq(s.playerFitnessStatus.playerId, playerId), eq(s.playerFitnessStatus.clubId, clubId)));
  return (await tx.delete(s.healthRecords).where(and(eq(s.healthRecords.playerId, playerId), eq(s.healthRecords.clubId, clubId))).returning({ id: s.healthRecords.id })).length;
}
