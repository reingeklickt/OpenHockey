import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getIP } from "better-auth/api";
import { and, eq, gt, sql } from "drizzle-orm";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import { schema as s, type Db } from "@openhockey/db";
import { hashToken } from "./secret-token";

/** So viele Fehlversuche je Konto im Zeitfenster, danach wartet jede weitere Anmeldung bis zu dessen Ende. */
export const SIGN_IN_ATTEMPTS = 10;
export const SIGN_IN_WINDOW_S = 15 * 60;

const PATH = "/sign-in/email";

/**
 * #476: Bremse je Konto, zusätzlich zur Grenze je Adresse (`auth.ts`): Wer von vielen Adressen aus rät, kommt sonst beliebig oft dran.
 * Gezählt wird vor der Passwortprüfung, damit gleichzeitige Versuche nicht durchrutschen; eine richtige Anmeldung löscht den Zähler.
 * Unbekannte E-Mail-Adressen zählen genauso, die Antwort verrät also kein Konto.
 * Damit Fremde niemanden aussperren: Von einer Adresse, an der die Person noch eine Sitzung hat, zählt ein eigener Zähler weiter, und ein
 * neues Passwort hebt die Bremse auf. Die Zähler liegen im Speicher, ein Neustart der API setzt sie zurück.
 */
export function signInAttempts(db: Db) {
  const perAccount = new RateLimiterMemory({ keyPrefix: "konto", points: SIGN_IN_ATTEMPTS, duration: SIGN_IN_WINDOW_S });
  const perKnownIp = new RateLimiterMemory({ keyPrefix: "konto-adresse", points: SIGN_IN_ATTEMPTS, duration: SIGN_IN_WINDOW_S });
  const keyOf = (email: string) => hashToken(email.trim().toLowerCase());
  const emailOf = (body: unknown) => { const e = (body as { email?: unknown } | undefined)?.email; return typeof e === "string" && e ? e : null; };

  async function signedInFrom(email: string, ip: string): Promise<boolean> {
    const [x] = await db.select({ id: s.sessions.id }).from(s.sessions).innerJoin(s.users, eq(s.users.id, s.sessions.userId))
      .where(and(eq(sql`lower(${s.users.email})`, email.trim().toLowerCase()), eq(s.sessions.ipAddress, ip), gt(s.sessions.expiresAt, new Date()))).limit(1);
    return !!x;
  }
  /** `null` = darf, sonst die Wartezeit in Sekunden. */
  async function take(limiter: RateLimiterMemory, key: string): Promise<number | null> {
    try { await limiter.consume(key); return null; } catch (e) {
      if (e instanceof RateLimiterRes) return Math.max(1, Math.ceil(e.msBeforeNext / 1000));
      throw e;
    }
  }

  const plugin = {
    id: "sign-in-attempts",
    hooks: {
      before: [{
        matcher: (ctx) => ctx.path === PATH,
        handler: createAuthMiddleware(async (ctx) => {
          const email = emailOf(ctx.body);
          if (!email) return;
          const key = keyOf(email);
          let wait = await take(perAccount, key);
          if (wait === null) return;
          const ip = ctx.headers ? getIP(ctx.headers, ctx.context.options) : null;
          if (ip && (await signedInFrom(email, ip))) wait = await take(perKnownIp, `${key}:${ip}`);
          if (wait !== null) throw new APIError("TOO_MANY_REQUESTS", { message: "Zu viele Versuche. Bitte später erneut probieren." }, { "Retry-After": String(wait) });
        }),
      }],
      after: [{
        matcher: (ctx) => ctx.path === PATH,
        handler: createAuthMiddleware(async (ctx) => {
          const email = emailOf(ctx.body);
          if (!email || ctx.context.returned instanceof Error) return;
          const key = keyOf(email);
          const ip = ctx.headers ? getIP(ctx.headers, ctx.context.options) : null;
          if (ip) await perKnownIp.delete(`${key}:${ip}`);
          // Läuft die Bremse gerade gegen Fremde, bleibt sie an, auch wenn sich die Person von ihrer eigenen Adresse anmeldet.
          const state = await perAccount.get(key);
          if (!state || state.consumedPoints <= SIGN_IN_ATTEMPTS) await perAccount.delete(key);
        }),
      }],
    },
  } satisfies BetterAuthPlugin;

  return { plugin, clear: async (email: string) => { await perAccount.delete(keyOf(email)); } };
}
