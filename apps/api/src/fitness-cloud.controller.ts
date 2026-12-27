import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { can, FITNESS_CLOUD_NAMES, FITNESS_CLOUDS, fitnessPurpose, fitnessSource, type ActorContext, type FitnessCloudId } from "@openhockey/shared";
import { decryptSecret, encryptSecret, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { CloudAuthError } from "./adapters/fitness-cloud";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import { FITNESS_SYNC_EVERY_MS, FitnessSync, RETRY_MS, type FitnessClouds } from "./fitness-sync";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { hashToken, isTokenFormat, newToken } from "./secret-token";
import { consentStates, endConnections } from "./sensitive-consent";
import { CONFIG, DB, FITNESS_CLOUDS as CLOUDS, FITNESS_SYNC } from "./tokens";

type ActorRequest = Parameters<typeof requireActor>[0];

/** So lange darf die Anmeldung beim Anbieter dauern. */
const STATE_VALID_MS = 10 * 60_000;
/** „Jetzt abrufen“ höchstens so oft je Verbindung (die Anbieter begrenzen Anfragen je Verein). */
export const MANUAL_SYNC_GAP_MS = 10 * 60_000;
/** So lange wartet das Abmelden früherer Verbindungen, während sich jemand neu anmeldet. */
const DISCONNECT_PAUSE_MS = 5 * 60_000;
const adapterSchema = z.enum(FITNESS_CLOUDS);
const field = z.string().trim().min(1, "Pflichtfeld").max(200).regex(/^[\x21-\x7e]+$/, "Nur Buchstaben, Ziffern und Zeichen ohne Leerzeichen");
const providerSchema = z.object({ clientId: field.refine((v) => !v.includes(":"), "Ungültig"), clientSecret: field }).strict();
const completeSchema = z.object({ code: z.string().min(1).max(2000), state: z.string().refine(isTokenFormat, "Ungültig") }).strict();
/** 424 statt 502: Bei 5xx zeigt die Web-App nur eine allgemeine Meldung. */
const reauth = () => new ConflictException("Die Freigabe beim Anbieter gilt nicht mehr. Bitte neu verbinden.");
const unreachable = () => new HttpException("Der Anbieter ist gerade nicht erreichbar. Bitte später erneut versuchen.", 424);
const EXPIRED = "Die Anmeldung ist abgelaufen oder gehört zu einem anderen Konto. Bitte neu verbinden.";

/**
 * #171: Fitnessdaten aus dem Konto beim Anbieter. Der Verein hinterlegt eigene Zugangsdaten (`club:settings`), verbinden darf nur der
 * Spieler selbst oder ein Elternteil (`consent:answer`), und nur mit gültiger Einwilligung für genau diesen Anbieter. Beenden heißt:
 * Einwilligung widerrufen. Geholt werden die Werte in `fitness-sync.ts`.
 */
@ApiTags("fitness")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("fitness")
export class FitnessCloudController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    @Inject(CLOUDS) private readonly clouds: FitnessClouds, @Inject(FITNESS_SYNC) private readonly sync: FitnessSync) {}

  /** Diese Adresse trägt der Verein beim Anbieter ein. */
  private get redirectUri() { return `${this.cfg.WEB_URL.replace(/\/+$/, "")}/konto/verbinden`; }

  private admin(req: ActorRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  /** Einstellungen: alle Anbieter mit Stand. Das Geheimnis wird nie ausgegeben. */
  @Get("club/fitness-providers")
  async providers(@Req() req: ActorRequest) {
    const a = this.admin(req);
    const rows = await this.db.select({ adapter: s.fitnessProviders.adapter, clientId: s.fitnessProviders.clientId, updatedAt: s.fitnessProviders.updatedAt }).from(s.fitnessProviders).where(eq(s.fitnessProviders.clubId, a.clubId));
    return {
      redirectUri: this.redirectUri,
      providers: FITNESS_CLOUDS.map((id) => {
        const p = rows.find((r) => r.adapter === id);
        return { id, name: FITNESS_CLOUD_NAMES[id], clientId: p?.clientId ?? null, updatedAt: p?.updatedAt ?? null };
      }),
    };
  }

  @Put("club/fitness-providers/:adapter")
  async setProvider(@Param("adapter") raw: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const adapter = parse(adapterSchema, raw, "adapter");
    const v = parse(providerSchema, body ?? {});
    const values = { clientId: v.clientId, clientSecretEnc: encryptSecret(v.clientSecret, this.cfg.APP_SECRET), updatedAt: new Date(), updatedBy: a.userId };
    await writeWithAudit(this.db, a, "club:settings", { op: "fitness-provider", adapter }, (tx) => tx.insert(s.fitnessProviders).values({ clubId: a.clubId, adapter, ...values })
      .onConflictDoUpdate({ target: [s.fitnessProviders.clubId, s.fitnessProviders.adapter], set: values }));
    return this.providers(req);
  }

  /** Anbieter entfernen: alle Verbindungen und Einwilligungen dafür enden, die Werte dieser Quelle werden gelöscht. */
  @Delete("club/fitness-providers/:adapter")
  @HttpCode(200)
  async removeProvider(@Param("adapter") raw: string, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const adapter = parse(adapterSchema, raw, "adapter");
    const now = new Date();
    await writeWithAudit(this.db, a, "club:settings", { op: "fitness-provider-remove", adapter }, async (tx) => {
      const gone = await tx.delete(s.fitnessProviders).where(and(eq(s.fitnessProviders.clubId, a.clubId), eq(s.fitnessProviders.adapter, adapter))).returning({ a: s.fitnessProviders.adapter });
      if (!gone.length) throw new NotFoundException();
      await tx.delete(s.fitnessOauthStates).where(and(eq(s.fitnessOauthStates.clubId, a.clubId), eq(s.fitnessOauthStates.adapter, adapter)));
      await tx.update(s.consents).set({ revokedAt: now }).where(and(eq(s.consents.purpose, fitnessPurpose(adapter)), isNull(s.consents.revokedAt),
        inArray(s.consents.playerId, tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.clubId, a.clubId)))));
      await endConnections(tx, and(eq(s.fitnessConnections.clubId, a.clubId), eq(s.fitnessConnections.adapter, adapter))!, now);
      await tx.delete(s.measurements).where(and(eq(s.measurements.clubId, a.clubId), eq(s.measurements.source, fitnessSource(adapter))));
    });
    return this.providers(req);
  }

  /** Spieler, für den die angemeldete Person einwilligen darf (selbst oder Elternteil); sonst 404. */
  private async ownPlayer(a: ActorContext, playerId: string, now: Date) {
    const mine = a.ownPlayer?.playerId === playerId || can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now);
    const [p] = mine ? await this.db.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt))) : [];
    if (!p) throw new NotFoundException();
    return p;
  }

  private async ready(a: ActorContext, playerId: string, adapter: FitnessCloudId, now: Date) {
    const p = await this.ownPlayer(a, playerId, now);
    if ((await consentStates(this.db, a.clubId, [p], fitnessPurpose(adapter), now)).get(p.id) !== "ok") throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    const [provider] = await this.db.select().from(s.fitnessProviders).where(and(eq(s.fitnessProviders.clubId, a.clubId), eq(s.fitnessProviders.adapter, adapter)));
    if (!provider) throw new ConflictException("Der Verein hat diesen Anbieter nicht eingerichtet.");
    return { p, client: { id: provider.clientId, secret: decryptSecret(provider.clientSecretEnc, this.cfg.APP_SECRET) } };
  }

  /** Beginnt die Anmeldung beim Anbieter und liefert die Adresse dafür. */
  @Post("players/:id/fitness/:adapter/connect")
  @HttpCode(200)
  async connect(@Param("id", uuidPipe()) id: string, @Param("adapter") raw: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const adapter = parse(adapterSchema, raw, "adapter");
    const now = new Date();
    const { client } = await this.ready(a, id, adapter, now);
    const state = newToken();
    await this.db.transaction(async (tx) => {
      // Je Person und Spieler gilt nur die letzte begonnene Anmeldung.
      await tx.delete(s.fitnessOauthStates).where(and(eq(s.fitnessOauthStates.userId, a.userId), eq(s.fitnessOauthStates.playerId, id), eq(s.fitnessOauthStates.adapter, adapter)));
      await tx.insert(s.fitnessOauthStates).values({ stateHash: hashToken(state), clubId: a.clubId, playerId: id, userId: a.userId, adapter, expiresAt: new Date(now.getTime() + STATE_VALID_MS) });
    });
    return { url: this.clouds[adapter].authorizeUrl(client, this.redirectUri, state) };
  }

  /** Rückkehr vom Anbieter. Der `state` gilt einmal und nur für die Person, die begonnen hat. */
  @Post("fitness/connect/complete")
  @HttpCode(200)
  async complete(@Body() body: unknown, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const v = parse(completeSchema, body ?? {});
    const now = new Date();
    const [st] = await this.db.delete(s.fitnessOauthStates).where(and(eq(s.fitnessOauthStates.stateHash, hashToken(v.state)), eq(s.fitnessOauthStates.userId, a.userId),
      eq(s.fitnessOauthStates.clubId, a.clubId), gt(s.fitnessOauthStates.expiresAt, now))).returning();
    if (!st) throw new BadRequestException(EXPIRED);
    const adapter = parse(adapterSchema, st.adapter, "adapter");
    const { client } = await this.ready(a, st.playerId, adapter, now);
    // Offene Abmeldungen warten, bis die neue Verbindung steht. Sonst löscht der Lauf (`fitness-sync.ts`) bei demselben Konto die
    // Freigabe, die gleich entsteht. Läuft gerade eine, wartet das Update auf ihre Zeilensperre.
    const c = s.fitnessConnections;
    await this.db.update(c).set({ nextSyncAt: new Date(now.getTime() + DISCONNECT_PAUSE_MS) })
      .where(and(eq(c.clubId, a.clubId), eq(c.adapter, adapter), isNotNull(c.endedAt), lt(c.nextSyncAt, new Date(now.getTime() + DISCONNECT_PAUSE_MS))));
    let got: { accessToken: string; remoteUserId: string };
    try { got = await this.clouds[adapter].exchange(client, this.redirectUri, v.code, v.state, randomUUID()); }
    catch (e) {
      throw e instanceof CloudAuthError
        ? new BadRequestException("Der Anbieter hat die Verbindung abgelehnt. Bitte dort allen Freigaben zustimmen und neu verbinden. Hilft das nicht, stimmen die Zugangsdaten des Vereins nicht.")
        : unreachable();
    }
    const result = await writeWithAudit(this.db, a, "consent:answer", { playerId: st.playerId, op: "fitness-connect", adapter }, async (tx) => {
      const [p] = await tx.select().from(s.players).where(and(eq(s.players.id, st.playerId), isNull(s.players.anonymizedAt))).for("update");
      // Anbieter inzwischen entfernt: wie ein Widerruf. Die Sperre hält ein gleichzeitiges Entfernen auf, bis die Verbindung steht.
      const [provider] = await tx.select({ a: s.fitnessProviders.adapter }).from(s.fitnessProviders)
        .where(and(eq(s.fitnessProviders.clubId, a.clubId), eq(s.fitnessProviders.adapter, adapter))).for("share");
      const remote = and(eq(c.clubId, a.clubId), eq(c.adapter, adapter), eq(c.remoteUserId, got.remoteUserId));
      const row = { clubId: a.clubId, adapter, remoteUserId: got.remoteUserId, accessTokenEnc: encryptSecret(got.accessToken, this.cfg.APP_SECRET), nextSyncAt: now };
      const [other] = await tx.select({ id: c.id }).from(c).where(and(remote, ne(c.playerId, st.playerId), isNull(c.endedAt)));
      if (other) return { taken: true as const };
      // Eine noch nicht abgemeldete frühere Verbindung desselben Kontos entfällt: Das Abmelden träfe sonst die neue.
      await tx.delete(c).where(and(remote, or(isNull(c.playerId), eq(c.playerId, st.playerId))));
      // Während der Anmeldung widerrufen: nichts verbinden, die eben erteilte Freigabe beim Anbieter wieder löschen.
      if (!p || !provider || (await consentStates(tx, a.clubId, [p], fitnessPurpose(adapter), now)).get(p.id) !== "ok") {
        await tx.insert(c).values({ ...row, playerId: null, endedAt: now });
        return { revoked: true as const };
      }
      await endConnections(tx, and(eq(c.playerId, p.id), eq(c.adapter, adapter))!, now); // vorher ein anderes Konto
      const [n] = await tx.insert(c).values({ ...row, playerId: p.id, connectedBy: a.userId, connectedAt: now }).returning({ id: c.id });
      return { id: n!.id };
    });
    if ("taken" in result) throw new ConflictException("Dieses Konto beim Anbieter ist schon mit einem anderen Spieler verbunden.");
    if ("revoked" in result) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    // Der erste Abruf darf scheitern: Die Verbindung steht, der nächste Lauf versucht es erneut.
    const values = await this.sync.sync(result.id, now).catch(() => null);
    return { playerId: st.playerId, name: FITNESS_CLOUD_NAMES[adapter], values: values ?? 0 };
  }

  /** „Jetzt abrufen“. */
  @Post("players/:id/fitness/:adapter/sync")
  @HttpCode(200)
  async syncNow(@Param("id", uuidPipe()) id: string, @Param("adapter") raw: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const adapter = parse(adapterSchema, raw, "adapter");
    const now = new Date();
    await this.ownPlayer(a, id, now);
    const [c] = await this.db.select().from(s.fitnessConnections).where(and(eq(s.fitnessConnections.playerId, id), eq(s.fitnessConnections.clubId, a.clubId), eq(s.fitnessConnections.adapter, adapter)));
    if (!c) throw new NotFoundException();
    if (c.lastError === "reauth") throw reauth();
    // Der letzte Abruf ergibt sich aus dem nächsten geplanten.
    const lastTry = c.nextSyncAt.getTime() - (c.lastError ? RETRY_MS : FITNESS_SYNC_EVERY_MS);
    if (now.getTime() - lastTry < MANUAL_SYNC_GAP_MS) throw new ConflictException("Eben erst abgerufen. Bitte in ein paar Minuten erneut versuchen.");
    await this.db.update(s.fitnessConnections).set({ nextSyncAt: now }).where(and(eq(s.fitnessConnections.id, c.id), eq(s.fitnessConnections.nextSyncAt, c.nextSyncAt)));
    const values = await this.sync.sync(c.id, now);
    if (values === null) throw new ConflictException("Gerade lassen sich keine Werte abrufen. Bitte Einwilligung, Team und eingeschaltete Bereiche prüfen.");
    const [after] = await this.db.select({ error: s.fitnessConnections.lastError }).from(s.fitnessConnections).where(eq(s.fitnessConnections.id, c.id));
    if (after?.error === "reauth") throw reauth();
    if (after?.error) throw unreachable();
    return { values };
  }
}
