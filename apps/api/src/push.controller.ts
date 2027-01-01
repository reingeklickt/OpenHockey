import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { encryptSecret, schema as s, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { parse } from "./http";
import { AccountRoute } from "./module-key";
import { isAllowedPushEndpoint } from "./push";
import { CONFIG, DB } from "./tokens";

const MAX_SUBS_PER_USER = 10;
/** Base64url mit fester Länge nach dem Dekodieren (p256dh = 65 Byte unkomprimierter P-256-Punkt, auth = 16 Byte). */
const b64url = (bytes: number) => z.string().max(200).regex(/^[A-Za-z0-9_-]+$/).refine((v) => Buffer.from(v, "base64url").length === bytes, "Länge passt nicht");

/** Push-Abos sind kontoweit (kein Vereinskontext nötig) und gehören der eigenen Zeile, wie `PATCH /me/settings`. */
@ApiTags("push")
@Controller()
@UseGuards(AuthGuard)
@AccountRoute()
export class PushController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  @Get("push/config")
  config() {
    return pushEnabled(this.cfg) ? { enabled: true, publicKey: this.cfg.VAPID_PUBLIC_KEY } : { enabled: false, publicKey: null };
  }

  /** Eigene Geräte, ohne Endpunkt und Schlüssel. */
  @Get("push-subscriptions")
  async list(@Req() req: any) {
    return this.db.select({ id: s.pushSubscriptions.id, deviceLabel: s.pushSubscriptions.deviceLabel, createdAt: s.pushSubscriptions.createdAt, lastSuccessAt: s.pushSubscriptions.lastSuccessAt })
      .from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, req.user.id)).orderBy(desc(s.pushSubscriptions.createdAt));
  }

  /**
   * Upsert auf den Endpunkt. Gehört er einem anderen Konto (geteiltes Handy), wird er neu zugeordnet: der zuletzt
   * angemeldete Nutzer gewinnt. Restrisiko: Wer einen Endpunkt kennt, kann ihn mit eigenen Schlüsseln übernehmen und
   * dem Opfer so den Push abdrehen (Inhalt bekommt er nicht). Endpunkte sind nicht erratbar.
   */
  @Put("push-subscriptions")
  async put(@Body() body: unknown, @Req() req: any) {
    const input = parse(z.object({
      endpoint: z.string().max(2048),
      keys: z.object({ p256dh: b64url(65), auth: b64url(16) }),
      deviceLabel: z.string().max(200).optional(),
    }), body);
    if (!pushEnabled(this.cfg)) throw new ConflictException("Push ist auf diesem Server nicht eingerichtet");
    if (!isAllowedPushEndpoint(input.endpoint, this.cfg)) throw new BadRequestException("Dieser Push-Dienst wird nicht unterstützt.");
    // eslint-disable-next-line no-control-regex -- Steuerzeichen sollen gerade weg
    const label = (input.deviceLabel ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60);
    const values = { userId: req.user.id, p256dh: input.keys.p256dh, authEnc: encryptSecret(input.keys.auth, this.cfg.APP_SECRET), deviceLabel: label, createdAt: new Date(), lastError: null };
    await this.db.transaction(async (tx) => {
      await tx.insert(s.pushSubscriptions).values({ endpoint: input.endpoint, ...values })
        .onConflictDoUpdate({ target: s.pushSubscriptions.endpoint, set: { ...values, lastSuccessAt: null } });
      // Höchstens 10 Geräte je Konto: die ältesten fliegen raus.
      const keep = (await tx.select({ id: s.pushSubscriptions.id }).from(s.pushSubscriptions)
        .where(eq(s.pushSubscriptions.userId, req.user.id)).orderBy(desc(s.pushSubscriptions.createdAt)).limit(MAX_SUBS_PER_USER)).map((r) => r.id);
      await tx.delete(s.pushSubscriptions).where(and(eq(s.pushSubscriptions.userId, req.user.id), notInArray(s.pushSubscriptions.id, keep)));
    });
    return { ok: true };
  }

  /** Löscht nur ein eigenes Abo. Fremder oder unbekannter Endpunkt: gleiche Antwort, kein Hinweis. */
  @Delete("push-subscriptions")
  @HttpCode(204)
  async remove(@Body() body: unknown, @Req() req: any) {
    const { endpoint } = parse(z.object({ endpoint: z.string().max(2048) }), body);
    await this.db.delete(s.pushSubscriptions).where(and(eq(s.pushSubscriptions.userId, req.user.id), eq(s.pushSubscriptions.endpoint, endpoint)));
  }
}
