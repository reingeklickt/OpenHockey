import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

/**
 * Rollenwechsel im Testsystem: stellt Sitzungen aus und setzt ihr Cookie. Nur auf dem Server aufrufbar, ohne HTTP-Adresse. Wer das darf,
 * prüft allein `role-switch.controller.ts`. Das Admin-Plugin von Better Auth passt hier nicht: Es kennt nur eigene globale Rollen,
 * unsere gelten je Verein.
 */
export const roleSwitchPlugin = () => ({
  id: "role-switch",
  endpoints: {
    /** Neue Sitzung für `userId`, verknüpft mit der Sitzung der Admin-Person. */
    openSwitchedSession: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ userId: z.string(), switchedFrom: z.string() }) }, async (ctx) => {
      const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
      if (!user) throw new APIError("NOT_FOUND");
      const session = await ctx.context.internalAdapter.createSession(user.id, false, { switchedFrom: ctx.body.switchedFrom });
      await setSessionCookie(ctx, { session, user });
      return { sessionId: session.id };
    }),
    /** Zurück zu einer laufenden Sitzung. */
    resumeSession: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ token: z.string() }) }, async (ctx) => {
      const found = await ctx.context.internalAdapter.findSession(ctx.body.token);
      if (!found || found.session.expiresAt <= new Date()) throw new APIError("UNAUTHORIZED");
      await setSessionCookie(ctx, found);
      return { ok: true };
    }),
  },
}) satisfies BetterAuthPlugin;
