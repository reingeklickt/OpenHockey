import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { OFFICE_PROVIDERS } from "@openhockey/shared";
import { clubsOf, schema as s, type Db } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import { ForeignAccountError, type OfficePerson, type OfficeProviders } from "./adapters/office/oidc";
import type { Config } from "./config";
import { activeOfficeAccount, beginOffice, identifyOffice, logOfficeProblem, OFFICE_SESSION_MS, takeOfficeState } from "./office";

export const OFFICE_START_PATH = "/sign-in/office/start";
export const OFFICE_SIGN_IN_PATH = "/sign-in/office";
/** Pfade, auf denen nach dem Code die eigentliche Sitzung entsteht (Plugin `twoFactor`). */
const AFTER_CODE_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code"]);
/** Vorsilbe, unter der `twoFactor` eine Anmeldung merkt, die auf den Code wartet (`2fa-attempts-…` zählt nur Versuche). */
const isSecondStep = (identifier: string) => identifier.startsWith("2fa-") && !identifier.startsWith("2fa-attempts-");

/** `code` liest die Anmeldeseite und zeigt den Text dazu in ihrer Sprache. */
const refuse = (code: string) => new APIError("UNAUTHORIZED", { code, message: code });
const officeSession = (identityId: string) => ({ officeIdentityId: identityId, officeExpiresAt: new Date(Date.now() + OFFICE_SESSION_MS) });

/** Merkt die Verknüpfung für die laufende Anfrage; `context` teilen sich Endpunkt und Hooks einer Anfrage. */
interface Marked { officeIdentityId?: string }

/**
 * M26: Anmeldung mit dem Vereinskonto. Eigene Endpunkte statt „Social Login“ von Better Auth, weil Zugangsdaten und Grenzen je Verein
 * gelten und nie über die E-Mail-Adresse zugeordnet wird. Der zweite Faktor bleibt Pflicht: `twoFactor` (auth.ts) fragt auch auf
 * `/sign-in/office` danach. Es merkt sich bis zum Code nur die Person, die Grenzen der Sitzung stehen so lange in `office_pending_sign_ins`.
 */
export const officePlugin = (db: Db, cfg: Config, providers: OfficeProviders) => {
  const cookie = (ctx: { context: { createAuthCookie: (name: string, o?: object) => { name: string; attributes: object } } }) => ctx.context.createAuthCookie("office_state", { maxAge: 600 });
  return {
    id: "office",
    init: () => ({
      options: {
        databaseHooks: {
          verification: { create: { before: async (v: { identifier: string; expiresAt: Date }, ctx: unknown) => {
            const c = ctx as { path?: string; context: Marked } | null;
            if (c?.path !== OFFICE_SIGN_IN_PATH || !isSecondStep(v.identifier)) return;
            if (!c.context.officeIdentityId) throw new APIError("INTERNAL_SERVER_ERROR");
            await db.insert(s.officePendingSignIns).values({ identifier: v.identifier, identityId: c.context.officeIdentityId, expiresAt: v.expiresAt });
          } } },
          session: { create: { before: async (session: { userId: string }, ctx: unknown) => {
            const c = ctx as { path?: string; getSignedCookie: (name: string, secret: string) => Promise<string | null | undefined | false>; context: { secret: string; createAuthCookie: (name: string) => { name: string } } } | null;
            if (!c || !AFTER_CODE_PATHS.has(c.path ?? "")) return;
            const identifier = await c.getSignedCookie(c.context.createAuthCookie("two_factor").name, c.context.secret);
            const [pending] = identifier ? await db.delete(s.officePendingSignIns).where(eq(s.officePendingSignIns.identifier, identifier)).returning() : [];
            if (!pending) return; // Anmeldung mit Passwort
            const [link] = await db.select({ id: s.officeIdentities.id }).from(s.officeIdentities).where(and(eq(s.officeIdentities.id, pending.identityId), eq(s.officeIdentities.userId, session.userId)));
            if (!link) throw refuse("OFFICE_NOT_LINKED"); // inzwischen gelöst oder vom Verein entfernt
            return { data: officeSession(link.id) };
          } } },
        },
      },
    }),
    endpoints: {
      /** Adresse der Anmeldung beim Anbieter. Das Cookie bindet sie an diesen Browser. */
      startOfficeSignIn: createAuthEndpoint(OFFICE_START_PATH, { method: "POST", body: z.object({ clubId: z.string().uuid(), provider: z.enum(OFFICE_PROVIDERS) }) }, async (ctx) => {
        const account = await activeOfficeAccount(db, ctx.body.clubId, ctx.body.provider);
        if (!account) throw refuse("OFFICE_OFF");
        const { url, state } = await beginOffice(db, cfg, providers, account, "login", null).catch((e: unknown) => { logOfficeProblem(e); throw refuse("OFFICE_DOWN"); });
        const c = cookie(ctx);
        await ctx.setSignedCookie(c.name, state, ctx.context.secret, c.attributes);
        return ctx.json({ url });
      }),
      /** Rückkehr vom Anbieter. */
      signInOffice: createAuthEndpoint(OFFICE_SIGN_IN_PATH, { method: "POST", body: z.object({ code: z.string().min(1).max(4000), state: z.string().max(100), iss: z.string().max(300).optional() }) }, async (ctx) => {
        const c = cookie(ctx);
        const mine = await ctx.getSignedCookie(c.name, ctx.context.secret);
        ctx.setCookie(c.name, "", { ...c.attributes, maxAge: 0 });
        if (!mine || mine !== ctx.body.state) throw refuse("OFFICE_STATE");
        const st = await takeOfficeState(db, ctx.body.state, "login", null);
        if (!st) throw refuse("OFFICE_STATE");
        const account = await activeOfficeAccount(db, st.clubId, st.provider);
        if (!account) throw refuse("OFFICE_OFF");
        let who: OfficePerson;
        try { who = await identifyOffice(cfg, providers, account, st, ctx.body); }
        catch (e) {
          if (e instanceof ForeignAccountError) throw refuse("OFFICE_FOREIGN");
          logOfficeProblem(e);
          if (e instanceof CloudAuthError) throw refuse("OFFICE_REFUSED");
          if (e instanceof CloudUnavailableError) throw refuse("OFFICE_DOWN");
          throw e;
        }
        const i = s.officeIdentities;
        const [link] = await db.select({ id: i.id, userId: i.userId }).from(i).where(and(eq(i.clubId, st.clubId), eq(i.provider, st.provider), eq(i.subject, who.subject)));
        const user = link && (await clubsOf(db, link.userId)).includes(st.clubId) ? await ctx.context.internalAdapter.findUserById(link.userId) : null;
        if (!link || !user) throw refuse("OFFICE_NOT_LINKED");
        (ctx.context as Marked).officeIdentityId = link.id;
        const session = await ctx.context.internalAdapter.createSession(user.id, false, officeSession(link.id));
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ ok: true });
      }),
    },
    hooks: {
      // Steht in auth.ts hinter `twoFactor`: Wartet die Anmeldung noch auf den Code, gibt es hier keine neue Sitzung.
      after: [{
        matcher: (ctx) => ctx.path === OFFICE_SIGN_IN_PATH || AFTER_CODE_PATHS.has(ctx.path ?? ""),
        handler: createAuthMiddleware(async (ctx) => {
          const fresh = ctx.context.newSession;
          const identityId = fresh?.session.officeIdentityId as string | null | undefined;
          if (!fresh || !identityId) return;
          const [link] = await db.update(s.officeIdentities).set({ lastUsedAt: new Date() }).where(eq(s.officeIdentities.id, identityId)).returning({ clubId: s.officeIdentities.clubId, provider: s.officeIdentities.provider });
          if (link) await db.insert(s.auditLog).values({ clubId: link.clubId, actorId: fresh.user.id, action: "office:login", subject: { provider: link.provider } });
        }),
      }],
    },
  } satisfies BetterAuthPlugin;
};
