import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_SECRET: z.string().min(16, "APP_SECRET fehlt oder ist kürzer als 16 Zeichen"),
  PORT: z.coerce.number().default(3001),
  NODE_ENV: z.string().default("development"),
  /** Öffentliche Adresse der Web-App (für Links in E-Mails und erlaubte Herkunft). */
  WEB_URL: z.string().url().default("http://localhost:3000"),
  /** z. B. smtp://user:pass@host:587. Ohne Wert werden Mails in Entwicklung ins Log geschrieben. */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default("OpenHockey <noreply@localhost>"),
});
export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Ungültige Konfiguration: ${msg}`);
  }
  if (r.data.NODE_ENV === "production" && !r.data.SMTP_URL) {
    throw new Error("Ungültige Konfiguration: SMTP_URL fehlt (nötig für Passwort-vergessen).");
  }
  return r.data;
}
