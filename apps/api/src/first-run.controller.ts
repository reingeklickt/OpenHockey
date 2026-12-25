import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { inviteUserSchema } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, type ClubFileResult, type Db, type Tx } from "@openhockey/db";
import { clubFileBody, runClubFile, withPasswordRule } from "./club-file.controller";
import type { Config } from "./config";
import { parse } from "./http";
import { requestLocale } from "./i18n-filter";
import { CONFIG, DB } from "./tokens";

/** Zeichen ohne Verwechslungsgefahr (kein I, L, O, U). */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/**
 * Code für die Ersteinrichtung, aus APP_SECRET abgeleitet: Er steht im Protokoll der API, solange es keinen Verein gibt. Wer ihn
 * kennt, hat Zugriff auf den Server. Ohne ihn könnte die erste fremde Person im Netz eine leere Installation übernehmen.
 */
export function setupCode(secret: string): string {
  const bytes = createHmac("sha256", secret).update("openhockey:first-run").digest();
  return [...bytes.subarray(0, 12)].map((b) => ALPHABET[b % 32]).join("").replace(/(.{4})(?=.)/g, "$1-");
}

/** Leer heißt: kein Verein und kein Konto. Sobald eines davon da ist, gibt es die Ersteinrichtung nicht mehr. */
export async function isEmptyInstallation(q: Db | Tx): Promise<boolean> {
  const r = await q.execute(sql`select not exists (select 1 from clubs) and not exists (select 1 from users) as empty`);
  return (r.rows[0] as { empty: boolean }).empty;
}

/** Beim Start der API: Code ins Protokoll, solange noch nichts eingerichtet ist. Ist die Datenbank noch nicht bereit, später erneut. */
export async function announceFirstRun(db: Db, cfg: Pick<Config, "WEB_URL" | "APP_SECRET">, log: (line: string) => void = console.log, retryMs = 10_000): Promise<void> {
  try {
    if (await isEmptyInstallation(db)) log(`Noch kein Verein angelegt. Einrichten: ${cfg.WEB_URL}/einrichtung, Einrichtungscode: ${setupCode(cfg.APP_SECRET)}`);
  } catch {
    setTimeout(() => void announceFirstRun(db, cfg, log, retryMs), retryMs).unref();
  }
}

const code = z.string().max(40);
const codeSchema = z.object({ code }).strict();
const fileSchema = withPasswordRule(z.object({ code, ...clubFileBody }).strict());
const clubSchema = z.object({
  code, clubName: z.string().trim().min(1).max(120),
  name: inviteUserSchema.shape.name, email: inviteUserSchema.shape.email, password: z.string().min(10).max(128),
}).strict();

/**
 * Ersteinrichtung im Browser (docs/Betrieb.md): Eine frische Installation enthält keinen Verein und kein Konto. Beim ersten Öffnen
 * liest man hier den Testverein ein oder legt den eigenen Verein mit dem ersten Admin an.
 */
@ApiTags("system")
@Controller("first-run")
@UseGuards(ThrottlerGuard)
// Hinter dem Web-Server zählen alle als eine Adresse. Kurzes Fenster, damit niemand die Einrichtung durch Fehlversuche lange
// sperren kann; der Code hat 60 Bit und ist auch so nicht zu erraten.
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class FirstRunController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /** Ohne Begrenzung: die Anmeldeseite fragt bei jedem Öffnen. */
  @Get()
  @Throttle({ default: { limit: 10_000, ttl: 60_000 } })
  async status() {
    return { needed: await isEmptyInstallation(this.db) };
  }

  @Post("code")
  @HttpCode(200)
  async check(@Body() body: unknown) {
    await this.allow(parse(codeSchema, body).code);
    return { ok: true };
  }

  @Post("test-club")
  @HttpCode(200)
  async testClub(@Body() body: unknown): Promise<ClubFileResult> {
    const v = parse(fileSchema, body);
    await this.allow(v.code);
    return runClubFile(this.db, v, (fn) => this.exclusive(fn));
  }

  @Post("club")
  @HttpCode(200)
  async club(@Body() body: unknown, @Req() req: any) {
    const v = parse(clubSchema, body);
    await this.allow(v.code);
    const hash = await hashPassword(v.password);
    return this.exclusive(async (tx) => {
      const [club] = await tx.insert(s.clubs).values({ name: v.clubName }).returning({ id: s.clubs.id });
      await tx.insert(s.clubSettings).values({ clubId: club!.id });
      await seedMetricTemplate(tx, club!.id);
      const [user] = await tx.insert(s.users).values({ email: v.email, name: v.name, locale: requestLocale(req) }).returning({ id: s.users.id });
      await tx.insert(s.accounts).values({ userId: user!.id, accountId: user!.id, providerId: "credential", password: hash });
      await tx.insert(s.clubRoles).values({ clubId: club!.id, userId: user!.id, role: "admin" });
      await tx.insert(s.auditLog).values({ clubId: club!.id, actorId: null, action: "club:create", subject: { name: v.clubName, adminUserId: user!.id, source: "first-run" } });
      return { clubId: club!.id };
    });
  }

  private async allow(given: string) {
    if (!(await isEmptyInstallation(this.db))) throw this.done();
    const norm = (x: string) => createHash("sha256").update(x.toUpperCase().replace(/[^0-9A-Z]/g, "")).digest(); // gleiche Länge zum Vergleichen
    if (!timingSafeEqual(norm(given), norm(setupCode(this.cfg.APP_SECRET)))) throw new ForbiddenException("Der Einrichtungscode stimmt nicht.");
  }

  /** Genau eine Einrichtung gewinnt, auch bei zwei gleichzeitigen Anfragen. */
  private exclusive<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openhockey:first-run'))`);
      if (!(await isEmptyInstallation(tx))) throw this.done();
      return fn(tx);
    });
  }
  private done() { return new ConflictException("OpenHockey ist schon eingerichtet. Bitte anmelden."); }
}
