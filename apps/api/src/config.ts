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
  /** Kommagetrennte IPs/CIDR-Bereiche der Reverse-Proxys (z. B. des Web-Containers), damit die Client-IP für die Ratenbegrenzung stimmt. */
  TRUSTED_PROXIES: z.string().optional(),
  /** Swagger-Doku unter /api/docs. In Produktion nur mit ENABLE_API_DOCS=1. */
  ENABLE_API_DOCS: z.string().optional(),
  /** Nur für automatische Oberflächentests (E2E): schaltet die Ratenbegrenzung der Anmeldung aus. In Produktion verboten. */
  DISABLE_RATE_LIMIT: z.string().optional().transform((v) => v === "1"),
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
  if (r.data.NODE_ENV === "production" && !r.data.WEB_URL.startsWith("https://")) {
    throw new Error("Ungültige Konfiguration: WEB_URL muss in Produktion mit https:// beginnen (sichere Cookies).");
  }
  if (r.data.NODE_ENV === "production" && r.data.DISABLE_RATE_LIMIT) {
    throw new Error("Ungültige Konfiguration: DISABLE_RATE_LIMIT ist in Produktion nicht erlaubt.");
  }
  return r.data;
}
