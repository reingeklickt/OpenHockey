import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { schema as s, type Db } from "@openhockey/db";
import type { Config } from "./config";
import type { SendMail } from "./mailer";

export function createAuth(db: Db, cfg: Config, sendMail: SendMail) {
  return betterAuth({
    baseURL: cfg.WEB_URL,
    basePath: "/api/auth",
    secret: cfg.APP_SECRET,
    trustedOrigins: [cfg.WEB_URL],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: s.users, session: s.sessions, account: s.accounts, verification: s.verifications },
    }),
    advanced: { database: { generateId: "uuid" }, disableOriginCheck: false }, // Herkunftsprüfung auch in Tests an
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // Konten legt ein Admin an (M1), keine offene Registrierung
      minPasswordLength: 10,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url }) => {
        await sendMail({
          to: user.email,
          subject: "OpenHockey: Passwort zurücksetzen",
          text: `Hallo ${user.name},\n\nmit diesem Link setzt du dein Passwort neu (1 Stunde gültig):\n${url}\n\nWenn du das nicht angefordert hast, ignoriere diese Mail.`,
        });
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 14 },
    rateLimit: { enabled: cfg.NODE_ENV === "production" },
  });
}
export type Auth = ReturnType<typeof createAuth>;
