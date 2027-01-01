import { ConflictException, Controller, ForbiddenException, Get, HttpException, Inject, Post, Body, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { APIError } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq, like, ne, or } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import { secondFactorCode } from "@openhockey/shared";
import { clubsOf, enqueueSystemMail, schema as s, type Db, type Tx } from "@openhockey/db";
import type { Auth } from "./auth";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import { parse } from "./http";
import { AccountRoute } from "./module-key";
import { AUTH, DB } from "./tokens";

/** Was am zweiten Faktor geändert wurde: `on` eingerichtet, `off` selbst abgeschaltet, `codes` neue Codes, `reset` vom Verein oder Server zurückgesetzt. */
export type TwoFactorChange = "on" | "off" | "codes" | "reset";

const WRONG_APP_CODE = "Der Code stimmt nicht. Geht die Uhr des Handys richtig?";
const WRONG_BACKUP_CODE = "Der Wiederherstellungscode stimmt nicht. Achte auf Groß- und Kleinschreibung. Jeder Code gilt nur einmal.";

const password = z.string().min(1).max(200);
/** Code aus der App oder ein Wiederherstellungscode, so wie ihn jemand eintippt (`secondFactorCode`). */
const code = z.string().max(40).transform((v) => secondFactorCode(v).code).pipe(z.string().min(6).max(20));
const passwordSchema = z.object({ password }).strict();
const codeSchema = z.object({ code }).strict();
const bothSchema = z.object({ password, code }).strict();

/** Vertraute Geräte und offene zweite Schritte einer Person (Better Auth legt sie in `verifications` ab). */
const signInLeftovers = (userId: string) => and(eq(s.verifications.value, userId), or(like(s.verifications.identifier, "trust-device-%"), like(s.verifications.identifier, "2fa-%")));

/** Vertraute Geräte vergessen: Die nächste Anmeldung fragt überall wieder nach dem Code. */
export async function forgetTrustedDevices(q: Db | Tx, userId: string) {
  await q.delete(s.verifications).where(signInLeftovers(userId));
}

/**
 * Einziger Weg, einen zweiten Faktor zu entfernen (selbst abschalten, Admin, Server-Befehl, Konto löschen): Geheimnis und Codes weg,
 * vertraute Geräte vergessen und alle Sitzungen beendet. `keepSessionId`: die eigene laufende Sitzung beim Abschalten.
 * Gibt zurück, ob es einen gab.
 */
export async function resetTwoFactor(tx: Tx, userId: string, keepSessionId?: string): Promise<boolean> {
  const gone = await tx.delete(s.twoFactors).where(eq(s.twoFactors.userId, userId)).returning({ verified: s.twoFactors.verified });
  await tx.update(s.users).set({ twoFactorEnabled: false }).where(eq(s.users.id, userId));
  await forgetTrustedDevices(tx, userId);
  await tx.delete(s.sessions).where(and(eq(s.sessions.userId, userId), keepSessionId ? ne(s.sessions.id, keepSessionId) : undefined));
  return gone.some((x) => x.verified);
}

/** Eintrag im Audit-Log jedes Vereins der Person und eine Mail an sie. Die Mail hängt am Postausgang eines Vereins, sie nennt ihn nicht. */
export async function recordTwoFactorChange(tx: Tx, userId: string, change: TwoFactorChange, by: { actorId: string | null; auditClubs?: string[] }) {
  const clubs = await clubsOf(tx, userId);
  for (const clubId of by.auditClubs ?? clubs) await tx.insert(s.auditLog).values({ clubId, actorId: by.actorId, action: `mfa:${change}`, subject: { userId } });
  if (clubs[0]) await enqueueSystemMail(tx, clubs[0], [userId], "mfa_changed", { change });
}

/** Cookies aus `set-cookie` als `cookie`-Header, um die eben ausgestellte Sitzung nachzuschlagen. */
const cookieHeader = (set: string[]) => new Headers({ cookie: set.map((c) => c.split(";", 1)[0]!).join("; ") });

/**
 * #324: Zweiten Faktor des eigenen Kontos einrichten, abschalten und Codes erneuern. Eigene Routen statt der des Plugins, damit jede
 * Passwort- und Codeabfrage in der Sitzung je Konto begrenzt ist (wie „Konto löschen“, Zähler `default` in app.module.ts) und das
 * Einschalten alle anderen Sitzungen beendet. Von den Plugin-Routen ist nur der zweite Schritt der Anmeldung offen (auth.ts).
 */
@ApiTags("me")
@Controller("me/two-factor")
@UseGuards(AuthGuard)
@AccountRoute()
export class TwoFactorController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AUTH) private readonly auth: Auth) {}

  @Get()
  async state(@Req() req: SignedInRequest) {
    if (!req.user.twoFactorEnabled) return { enabled: false, codesLeft: 0 };
    const { backupCodes } = await this.auth.api.viewBackupCodes({ body: { userId: req.user.id } });
    return { enabled: true, codesLeft: backupCodes.length };
  }

  /** Schritt 1: Geheimnis und Codes erzeugen. Wirkt erst nach Schritt 2; wer abbricht, meldet sich weiter wie bisher an. */
  @Post("start")
  @UseGuards(ThrottlerGuard)
  async start(@Body() body: unknown, @Req() req: SignedInRequest) {
    const input = parse(passwordSchema, body);
    if (req.user.twoFactorEnabled) throw new ConflictException("Der zweite Faktor ist schon eingerichtet.");
    await this.checkPassword(req, input.password);
    const r = await this.auth.api.enableTwoFactor({ body: { password: input.password }, headers: fromNodeHeaders(req.headers) });
    if (r.method !== "totp") throw new ConflictException("Bitte die Einrichtung neu beginnen."); // nur für den Typ, wir fragen nie etwas anderes an
    return { uri: r.totpURI, backupCodes: r.backupCodes };
  }

  /** Schritt 2: erster Code aus der App. Ab jetzt gilt der zweite Faktor, alle anderen Sitzungen enden. */
  @Post("confirm")
  @UseGuards(ThrottlerGuard)
  async confirm(@Body() body: unknown, @Req() req: SignedInRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(codeSchema, body);
    const uid: string = req.user.id;
    const [row] = await this.db.select({ verified: s.twoFactors.verified }).from(s.twoFactors).where(eq(s.twoFactors.userId, uid));
    if (!row || row.verified) throw new ConflictException(row ? "Der zweite Faktor ist schon eingerichtet." : "Bitte die Einrichtung neu beginnen.");
    // Das Plugin stellt dabei eine neue Sitzung aus; ihr Cookie geht an den Browser weiter.
    const { headers } = await this.wrongCode(() => this.auth.api.verifyTOTP({ body: { code: input.code }, headers: fromNodeHeaders(req.headers), returnHeaders: true }));
    const cookies = headers.getSetCookie();
    for (const c of cookies) res.append("set-cookie", c);
    const fresh = await this.auth.api.getSession({ headers: cookieHeader(cookies) });
    await this.db.transaction(async (tx) => {
      await tx.delete(s.sessions).where(and(eq(s.sessions.userId, uid), fresh ? ne(s.sessions.id, fresh.session.id) : undefined));
      await recordTwoFactorChange(tx, uid, "on", { actorId: uid });
    });
    return { ok: true };
  }

  @Post("disable")
  @UseGuards(ThrottlerGuard)
  async disable(@Body() body: unknown, @Req() req: SignedInRequest) {
    await this.checkBoth(req, body);
    const uid: string = req.user.id;
    await this.db.transaction(async (tx) => {
      await resetTwoFactor(tx, uid, req.sessionId);
      await recordTwoFactorChange(tx, uid, "off", { actorId: uid });
    });
    return { ok: true };
  }

  /** Neue Wiederherstellungscodes, die alten gelten nicht mehr. */
  @Post("codes")
  @UseGuards(ThrottlerGuard)
  async codes(@Body() body: unknown, @Req() req: SignedInRequest) {
    const input = await this.checkBoth(req, body);
    const r = await this.auth.api.generateBackupCodes({ body: { password: input.password }, headers: fromNodeHeaders(req.headers) });
    await this.db.transaction((tx) => recordTwoFactorChange(tx, req.user.id, "codes", { actorId: req.user.id }));
    return { backupCodes: r.backupCodes };
  }

  private async checkPassword(req: SignedInRequest, pw: string) {
    try {
      await this.auth.api.verifyPassword({ body: { password: pw }, headers: fromNodeHeaders(req.headers) });
    } catch { throw new ForbiddenException("Passwort stimmt nicht"); } // kein 401: die Sitzung ist gültig, nur das Passwort nicht
  }

  /** Abschalten und neue Codes: Passwort und zweiter Faktor. Eine offene Sitzung allein reicht nicht, ein erratenes Passwort auch nicht. */
  private async checkBoth(req: SignedInRequest, body: unknown) {
    const input = parse(bothSchema, body);
    if (!req.user.twoFactorEnabled) throw new ConflictException("Der zweite Faktor ist nicht eingerichtet.");
    await this.checkPassword(req, input.password);
    const headers = fromNodeHeaders(req.headers);
    if (secondFactorCode(input.code).fromApp) await this.wrongCode(() => this.auth.api.verifyTOTP({ body: { code: input.code }, headers }));
    else await this.wrongCode(() => this.auth.api.verifyBackupCode({ body: { code: input.code, disableSession: true }, headers }), WRONG_BACKUP_CODE);
    return input;
  }

  /** 403 statt 401: Die Web-App wertet 401 als abgelaufene Sitzung und ginge zur Anmeldung. */
  private async wrongCode<T>(run: () => Promise<T>, text = WRONG_APP_CODE): Promise<T> {
    try { return await run(); } catch (e) {
      if (e instanceof APIError && e.status === "UNAUTHORIZED") throw new ForbiddenException(text);
      if (e instanceof APIError && e.statusCode < 500) throw new HttpException("Der Code konnte nicht geprüft werden. Bitte noch einmal versuchen.", 409);
      throw e;
    }
  }
}
