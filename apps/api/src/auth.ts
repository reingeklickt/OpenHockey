import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins/two-factor";
import { schema as s, type Db } from "@openhockey/db";
import { allowedOrigins, trustedProxies, type Config } from "./config";
import type { SendMail } from "./mailer";
import type { OfficeProviders } from "./adapters/office/oidc";
import { unlinkAllOffice } from "./office";
import { OFFICE_SIGN_IN_PATH, OFFICE_START_PATH, officePlugin } from "./office-plugin";
import { roleSwitchPlugin } from "./role-switch-plugin";
import { signInAttempts } from "./sign-in-attempts";

/** Gültigkeit einer Sitzung in Sekunden (14 Tage). Steht auch im Löschkonzept (`docs-sync.test.ts`). */
export const SESSION_EXPIRES_S = 60 * 60 * 24 * 14;
/** Gültigkeit des Links "Passwort vergessen" in Sekunden (1 Stunde). Steht auch im Löschkonzept. */
export const RESET_TOKEN_EXPIRES_S = 3600;

/**
 * Better Auth bringt mehr Endpunkte mit, als die App nutzt (z. B. `/update-user`: Anzeigename frei ändern, ohne Prüfung und Audit-Log).
 * Erreichbar ist nur, was hier steht (`setup.ts`); so öffnet auch ein Update der Bibliothek nichts Neues.
 */
const PUBLIC_AUTH_PATHS = new Set(["/get-session", "/sign-in/email", "/sign-out", "/request-password-reset", "/reset-password", OFFICE_START_PATH, OFFICE_SIGN_IN_PATH].map((p) => `/api/auth${p}`));
/**
 * #324: zweiter Schritt der Anmeldung, nur ohne gültige Sitzung (`setup.ts`). In einer Sitzung prüften diese Routen Codes ohne Grenze je
 * Konto, und `verify-totp` würde das Einrichten am Beenden der anderen Sitzungen vorbei abschließen. Dafür gibt es `me/two-factor`.
 */
const SECOND_STEP_PATHS = ["/two-factor/verify-totp", "/two-factor/verify-backup-code"] as const;
export const isSecondStepPath = (path: string) => SECOND_STEP_PATHS.some((p) => path === `/api/auth${p}`);
/** So lange fragt ein vertrautes Gerät nicht nach dem Code (30 Tage ab der letzten Anmeldung). Steht auch im Löschkonzept. */
export const TRUST_DEVICE_S = 60 * 60 * 24 * 30;
/** `path` ist der Pfad ohne Abfrageteil. Der Link aus der Mail trägt das Token im Pfad. */
export const isPublicAuthPath = (path: string) => PUBLIC_AUTH_PATHS.has(path) || isSecondStepPath(path) || /^\/api\/auth\/reset-password\/[\w-]+$/.test(path);

/**
 * Der zweite Faktor mit allen Anmeldewegen. Das Plugin fragt von sich aus nur nach einer Anmeldung mit E-Mail, Benutzername oder Telefon;
 * auf eigenen Pfaden bliebe die Sitzung ohne Code gültig. Jeder neue Anmeldeweg muss deshalb hier stehen.
 */
function secondFactor() {
  const plugin = twoFactor({ issuer: "OpenHockey", trustDeviceMaxAge: TRUST_DEVICE_S });
  const [ask] = plugin.hooks.after;
  const known = ask!.matcher;
  ask!.matcher = (ctx) => ctx.path === OFFICE_SIGN_IN_PATH || known(ctx);
  return plugin;
}

export function createAuth(db: Db, cfg: Config, sendMail: SendMail, office: OfficeProviders) {
  const attempts = signInAttempts(db);
  return betterAuth({
    baseURL: cfg.WEB_URL,
    basePath: "/api/auth",
    secret: cfg.APP_SECRET,
    trustedOrigins: allowedOrigins(cfg.WEB_URL),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: s.users, session: s.sessions, account: s.accounts, verification: s.verifications, twoFactor: s.twoFactors },
    }),
    // #478: Der Code aus dem Link steht nur als SHA-256 in der Datenbank. Wer eine Sicherung liest, kann damit kein Passwort setzen.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } } },
    advanced: {
      database: { generateId: "uuid" },
      disableOriginCheck: false,
      // „Passwort vergessen“ antwortet, ohne auf den Mailserver zu warten: Sonst verrät die Dauer, ob es das Konto gibt.
      // Better Auth protokolliert Fehler beim Versand selbst.
      backgroundTasks: { handler: (task) => void task },
      // Ohne Liste vertraut Better Auth nur Headern mit genau einer Adresse. Hinter dem Web-Proxy landen sonst alle in einem Topf.
      ipAddress: cfg.TRUSTED_PROXIES ? { trustedProxies: trustedProxies(cfg) } : undefined,
    }, // Herkunftsprüfung auch in Tests an
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // Konten legt ein Admin an (M1), keine offene Registrierung
      minPasswordLength: 10,
      resetPasswordTokenExpiresIn: RESET_TOKEN_EXPIRES_S,
      // QA 14.12.: Ein gesetztes Passwort meldet alle Sitzungen ab und macht übrige Links (ältere Einladung, "Passwort vergessen")
      // ungültig. Better Auth löscht nur den benutzten Link; mit einem älteren ließ sich das Passwort sonst still wieder ändern.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        // Alles der Person: übrige Links (am gehashten Eintrag nicht mehr zu erkennen), offene zweite Schritte und vertraute Geräte.
        // Nach einem neuen Passwort fragt deshalb jedes Gerät wieder nach dem Code (#324).
        await db.delete(s.verifications).where(eq(s.verifications.value, user.id));
        await unlinkAllOffice(db, user.id); // M26
        await attempts.clear(user.email); // #476
      },
      sendResetPassword: async ({ user, url }) => {
        await sendMail({
          to: user.email,
          subject: "OpenHockey: Passwort zurücksetzen",
          text: `Hallo ${user.name},\n\nmit diesem Link setzt du dein Passwort neu (1 Stunde gültig):\n${url}\n\nWenn du das nicht angefordert hast, ignoriere diese Mail.`,
        });
      },
    },
    session: {
      expiresIn: SESSION_EXPIRES_S,
      additionalFields: {
        switchedFrom: { type: "string", required: false, input: false }, // Rollenwechsel im Testsystem
        // M26: Anmeldung mit dem Vereinskonto, begrenzt auf einen Verein und 24 Stunden (`sessionScope`).
        officeIdentityId: { type: "string", required: false, input: false },
        officeExpiresAt: { type: "date", required: false, input: false },
      },
    },
    // Passwort ändern gibt es in der App nicht (nur "Passwort vergessen"). Der Endpunkt würde sonst mit einer fremden Sitzung
    // das Raten des aktuellen Passworts erlauben, nur per IP begrenzt (3 in 10 s). Passwortabfragen in der Sitzung
    // ("Konto löschen", zweiter Faktor) haben eine eigene Begrenzung je Konto (app.module.ts).
    // Kein Code per Mail (#324): Wer das Postfach hat, könnte damit Passwort und zweiten Faktor zugleich überwinden.
    disabledPaths: ["/change-password", "/two-factor/send-otp", "/two-factor/verify-otp"],
    plugins: [secondFactor(), roleSwitchPlugin(), officePlugin(db, cfg, office), ...(cfg.DISABLE_RATE_LIMIT ? [] : [attempts.plugin])],
    rateLimit: {
      enabled: cfg.NODE_ENV !== "test" && !cfg.DISABLE_RATE_LIMIT,
      customRules: {
        // Pro IP, zählt auch Erfolge: großzügig, damit Eltern im Hallen-WLAN (gleiche IP) nicht gesperrt werden. Je Konto: sign-in-attempts.ts.
        "/sign-in/email": { window: 60, max: 20 },
        [OFFICE_START_PATH]: { window: 60, max: 20 },
        [OFFICE_SIGN_IN_PATH]: { window: 60, max: 20 },
        "/request-password-reset": { window: 300, max: 3 },
        "/reset-password": { window: 300, max: 5 },
        // Gegen das Raten zählt das Plugin selbst: 5 Versuche je Anmeldung, 10 Fehler in Folge sperren das Konto 15 Minuten.
        ...Object.fromEntries(SECOND_STEP_PATHS.map((p) => [p, { window: 60, max: 20 }])),
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
