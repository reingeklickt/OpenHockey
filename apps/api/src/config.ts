import { z } from "zod";

/** Leer = nicht gesetzt. Sonst eine https-Adresse (die Links stehen auch auf Seiten ohne Anmeldung). */
function optionalHttpsUrl(name: string) {
  return z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined))
    .refine((v) => v === undefined || isHttpsUrl(v), `${name} muss eine Adresse mit https:// sein`);
}
function isHttpsUrl(v: string): boolean {
  try { return new URL(v).protocol === "https:" && !/\s/.test(v); } catch { return false; }
}

export const DEFAULT_SOURCE_URL = "https://github.com/reingeklickt/OpenHockey";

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
  /** Web Push (VAPID). Beides leer = Push aus. Erzeugen: `pnpm --filter @openhockey/api vapid:generate`. Nicht ohne Not wechseln: ein Wechsel macht alle Abos ungültig. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** `mailto:` oder `https:` (Pflicht laut Push-Diensten). */
  VAPID_SUBJECT: z.string().optional(),
  /** Zusätzlich erlaubte Push-Dienst-Hosts, kommagetrennt, auch mit Platzhalter am Anfang (`*.example.org`). */
  PUSH_ENDPOINT_ALLOWLIST: z.string().optional(),
  MAIL_FROM: z.string().default("OpenHockey <noreply@localhost>"),
  /** M8: Impressum und Datenschutzerklärung des Betreibers (https). Erscheinen als Links in der Fußzeile jeder Seite. */
  IMPRINT_URL: optionalHttpsUrl("IMPRINT_URL"),
  PRIVACY_URL: optionalHttpsUrl("PRIVACY_URL"),
  /**
   * Link „Quellcode“ in der Fußzeile (AGPL-3.0, Abschnitt 13: wer eine geänderte Fassung als Dienst anbietet, muss den
   * Quellcode anbieten). Standard: das offizielle Repo. Wer OpenHockey ändert, trägt hier sein eigenes Repo ein.
   */
  SOURCE_URL: optionalHttpsUrl("SOURCE_URL").transform((v) => v ?? DEFAULT_SOURCE_URL),
  /** v0.9.0 Teil K: Ordner für Videos (Uploads und umgewandelte Dateien). Im Container ein eigenes Volume, siehe docs/Betrieb.md. */
  VIDEO_DIR: z.string().default("./data/videos"),
  /** Programme für den Video-Dienst (`pnpm --filter @openhockey/api video-worker`). */
  FFMPEG_PATH: z.string().default("ffmpeg"),
  FFPROBE_PATH: z.string().default("ffprobe"),
});
export type Config = z.infer<typeof schema>;

/** https überall; http nur für Loopback (lokales Ausprobieren). URL wird geparst, nicht per Präfix geprüft. */
export function isSecureOrLoopback(raw: string): boolean {
  const u = new URL(raw);
  return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
}

/** Erlaubte Herkünfte: WEB_URL, bei Loopback zusätzlich die andere Schreibweise (localhost <-> 127.0.0.1). */
export function allowedOrigins(webUrl: string): string[] {
  const u = new URL(webUrl);
  const out = [u.origin];
  if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
    const other = new URL(u.origin);
    other.hostname = u.hostname === "localhost" ? "127.0.0.1" : "localhost";
    out.push(other.origin);
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Ungültige Konfiguration: ${msg}`);
  }
  if (r.data.NODE_ENV === "production" && !r.data.SMTP_URL) {
    throw new Error("Ungültige Konfiguration: SMTP_URL fehlt (nötig für Passwort-vergessen).");
  }
  if (r.data.NODE_ENV === "production" && !isSecureOrLoopback(r.data.WEB_URL)) {
    throw new Error("Ungültige Konfiguration: WEB_URL muss in Produktion mit https:// beginnen (sichere Cookies). Nur http://localhost und http://127.0.0.1 sind zum lokalen Ausprobieren erlaubt.");
  }
  if (r.data.NODE_ENV === "production" && r.data.DISABLE_RATE_LIMIT) {
    throw new Error("Ungültige Konfiguration: DISABLE_RATE_LIMIT ist in Produktion nicht erlaubt.");
  }
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subj } = r.data;
  if (!!pub !== !!priv) throw new Error("Ungültige Konfiguration: VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY nur zusammen setzen.");
  if (pub && !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(subj ?? "")) {
    throw new Error("Ungültige Konfiguration: VAPID_SUBJECT fehlt oder ist ungültig (mailto:… oder https://…).");
  }
  return r.data;
}

export const pushEnabled = (cfg: Config) => !!cfg.VAPID_PUBLIC_KEY && !!cfg.VAPID_PRIVATE_KEY;
