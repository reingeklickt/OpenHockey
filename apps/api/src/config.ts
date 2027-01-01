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

/** #479: Mindestlänge in Produktion. Entwicklung und Tests kommen mit 16 Zeichen aus. */
export const APP_SECRET_MIN = 32;

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_SECRET: z.string().min(16, "APP_SECRET fehlt oder ist kürzer als 16 Zeichen"),
  PORT: z.coerce.number().default(3001),
  NODE_ENV: z.string().default("development"),
  /** Öffentliche Adresse der Web-App (für Links in E-Mails und erlaubte Herkunft). */
  WEB_URL: z.string().url().default("http://localhost:3000"),
  /** z. B. smtp://user:pass@host:587. Ohne Wert werden Mails in Entwicklung ins Log geschrieben. */
  SMTP_URL: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  /**
   * Wie Mails rausgehen. `smtp` (Standard): über SMTP_URL. `microsoft-graph`: Microsoft 365 über die Graph-Schnittstelle
   * (HTTPS, ohne SMTP), braucht MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET und MS_SENDER.
   */
  MAIL_TRANSPORT: z.enum(["smtp", "microsoft-graph"]).default("smtp"),
  /** Leer: Anmeldung mit Benutzer und Passwort aus SMTP_URL. `microsoft`: SMTP bei Microsoft 365 mit App-Token (OAuth 2.0) statt Passwort. */
  SMTP_OAUTH: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)).pipe(z.enum(["microsoft"]).optional()),
  /** Microsoft 365: Verzeichnis-ID (Mandant), App-ID und geheimer Clientschlüssel der App-Registrierung in Entra ID. */
  MS_TENANT_ID: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  MS_CLIENT_ID: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  MS_CLIENT_SECRET: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  /** Microsoft 365: Postfach, das sendet (z. B. ein freigegebenes Postfach openhockey@verein.example). */
  MS_SENDER: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  /**
   * Höchstens so viele Mails je Minute (leer = ohne Grenze, bei Microsoft 365 automatisch 30: Exchange Online lässt je Postfach
   * 30 Nachrichten in der Minute zu und bremst darüber). Für Anbieter mit eigener Grenze hier eintragen.
   */
  MAIL_MAX_PER_MINUTE: z.string().optional().transform((v) => (v?.trim() ? Number(v.trim()) : undefined))
    .refine((v) => v === undefined || (Number.isInteger(v) && v >= 4 && v <= 10_000), "MAIL_MAX_PER_MINUTE muss eine ganze Zahl von 4 bis 10000 sein (der Versand läuft alle 15 Sekunden, mindestens 1 Mail je Takt)"),
  /** Kommagetrennte IPs/CIDR-Bereiche der Reverse-Proxys (z. B. des Web-Containers), damit die Client-IP für die Ratenbegrenzung stimmt. */
  TRUSTED_PROXIES: z.string().optional(),
  /** Swagger-Doku unter /api/docs. In Produktion nur mit ENABLE_API_DOCS=1. */
  ENABLE_API_DOCS: z.string().optional(),
  /** Nur für automatische Oberflächentests (E2E): schaltet die Ratenbegrenzung der Anmeldung aus. In Produktion verboten. */
  DISABLE_RATE_LIMIT: z.string().optional().transform((v) => v === "1"),
  /**
   * Nur für Testsysteme mit erfundenen Daten: Admins wechseln ohne Passwort in die Konten ihres Vereins (role-switch.ts). In Produktion
   * wirkt es nur zusammen mit TEST_SYSTEM=1 (#477); nie für einen echten Verein, sonst lesen Admins fremde Gesundheitsdaten.
   */
  TEST_ROLE_SWITCH: z.string().optional().transform((v) => v === "1"),
  /** Kennzeichnet eine Installation im Produktionsmodus ausdrücklich als Testsystem mit erfundenen Daten. */
  TEST_SYSTEM: z.string().optional().transform((v) => v === "1"),
  /** #171: Nur für automatische Tests: Adresse eines Nachbaus statt des echten Fitness-Anbieters. In Produktion verboten. */
  FITNESS_TEST_CLOUD_URL: z.string().url().optional(),
  /** M26: Nur für automatische Tests: Adresse eines nachgebauten Anbieters für das Vereinskonto. In Produktion verboten. */
  OFFICE_TEST_URL: z.string().url().optional(),
  /** M23: Nur für automatische Tests: Adresse eines nachgebauten Verbandssystems. In Produktion verboten. */
  CONNECTION_TEST_URL: z.string().url().optional(),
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
  /** #56: Ordner mit Erweiterungen (`<key>/extension.json` und `<key>/secret`), leer = keine. Gelesen beim Start, siehe docs/Erweiterungen.md. */
  EXTENSIONS_DIR: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  /** v0.9.0 Teil K: Ordner für Videos (Uploads und umgewandelte Dateien). Im Container ein eigenes Volume, siehe docs/Betrieb.md. */
  VIDEO_DIR: z.string().default("./data/videos"),
  /**
   * #172: Wo die umgewandelten Videos liegen. `file` (Standard): in VIDEO_DIR. `s3`: in einem S3-kompatiblen Bucket (auch selbst
   * gehostet); VIDEO_DIR braucht es dann weiter für Uploads und die Umwandlung. Zugangsdaten gelten für die ganze Instanz.
   */
  VIDEO_STORAGE: z.enum(["file", "s3"]).default("file"),
  /** z. B. https://s3.example.org (leer = Standard-Endpunkt der S3-Bibliothek für S3_REGION). */
  S3_ENDPOINT: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().optional(),
  /** Präfix der Schlüssel im Bucket, z. B. `openhockey/` (mehrere Instanzen in einem Bucket). */
  S3_PREFIX: z.string().default("").refine((v) => v === "" || (/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/.test(v) && !v.split("/").some((x) => /^\.+$/.test(x))), "S3_PREFIX nur aus Buchstaben, Ziffern, . _ - und mit / am Ende"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Für die meisten selbst gehosteten Speicher `1`: Bucket im Pfad statt im Hostnamen. */
  S3_FORCE_PATH_STYLE: z.string().optional().transform((v) => v === "1" || v === "true"),
  /** #55: Adresse und Geheimnis des Analyse-Dienstes für die automatische Erkennung, leer = gibt es nicht. Siehe docs/Video-Analyse.md. */
  VIDEO_ANALYSIS_URL: z.string().optional().transform((v) => (v?.trim() ? v.trim().replace(/\/+$/, "") : undefined)),
  VIDEO_ANALYSIS_SECRET: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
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

/**
 * Rechner, zu dem unverschlüsselt verbunden werden darf: dieser Rechner oder ein Dienstname im Compose-Netz (ein Name ohne Punkt,
 * z. B. `mailpit`). Beginnt mit einem Buchstaben, damit eine IP-Adresse als Zahl nicht als Name durchgeht.
 */
export function isInternalHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || /^[a-z][a-z0-9_-]*$/i.test(hostname);
}

/** https überall; http nur zu `isInternalHost`. */
function plainAllowed(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || (u.protocol === "http:" && isInternalHost(u.hostname));
  } catch { return false; }
}

/** Fehler in SMTP_URL, die die Verschlüsselung aufheben würden (nur Produktion), sonst `null`. */
function smtpUrlProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "SMTP_URL ist keine gültige Adresse (smtp://… oder smtps://…)."; }
  if (!["smtp:", "smtps:"].includes(u.protocol) || !u.hostname) return "SMTP_URL muss mit smtp:// oder smtps:// beginnen.";
  if (isInternalHost(u.hostname)) return null;
  for (const [key, value] of u.searchParams) {
    const k = key.toLowerCase();
    const mustBeTrue = ["requiretls", "secure", "tls.rejectunauthorized"].includes(k);
    if (["ignoretls", "opportunistictls", "host", "port", "service"].includes(k) || (mustBeTrue && value !== "true")) {
      return `SMTP_URL enthält „${key}“. Mails gehen im Betrieb nur verschlüsselt und mit geprüftem Zertifikat raus, bitte die Angabe entfernen.`;
    }
  }
  return null;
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
  const d = r.data;
  // Ein einzelner vergessener Schalter darf im Betrieb nichts öffnen: Ohne die zweite Angabe bleibt der Rollenwechsel aus (#477).
  if (d.NODE_ENV === "production" && d.TEST_ROLE_SWITCH && !d.TEST_SYSTEM) {
    console.warn("Hinweis: TEST_ROLE_SWITCH=1 bleibt ohne Wirkung. Der Rollenwechsel braucht in Produktion zusätzlich TEST_SYSTEM=1, nur für Testsysteme mit erfundenen Daten.");
    d.TEST_ROLE_SWITCH = false;
  }
  if (d.NODE_ENV === "production" && d.APP_SECRET.length < APP_SECRET_MIN) {
    throw new Error(`Ungültige Konfiguration: APP_SECRET braucht in Produktion mindestens ${APP_SECRET_MIN} Zeichen (openssl rand -base64 32). Achtung bei einer bestehenden Installation: Ein neuer Wert macht gespeicherte Zugangsdaten und zweite Faktoren unlesbar, siehe docs/Betrieb.md.`);
  }
  if (d.NODE_ENV === "production" && d.MAIL_TRANSPORT === "smtp" && !d.SMTP_URL) {
    throw new Error("Ungültige Konfiguration: SMTP_URL fehlt (nötig für Passwort-vergessen). Für Microsoft 365 ohne SMTP: MAIL_TRANSPORT=microsoft-graph.");
  }
  if (d.NODE_ENV === "production" && d.MAIL_TRANSPORT === "smtp" && d.SMTP_URL) {
    const problem = smtpUrlProblem(d.SMTP_URL);
    if (problem) throw new Error(`Ungültige Konfiguration: ${problem}`);
  }
  if (d.MAIL_TRANSPORT === "microsoft-graph" || d.SMTP_OAUTH === "microsoft") {
    const missing = (["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET", "MS_SENDER"] as const).filter((k) => !d[k]);
    const what = d.MAIL_TRANSPORT === "microsoft-graph" ? "MAIL_TRANSPORT=microsoft-graph" : "SMTP_OAUTH=microsoft";
    if (missing.length) throw new Error(`Ungültige Konfiguration: ${what} braucht ${missing.join(", ")}.`);
    if (!/^[^\s@]+@[^\s@]+$/.test(d.MS_SENDER!)) throw new Error("Ungültige Konfiguration: MS_SENDER muss eine E-Mail-Adresse sein.");
  }
  if (d.SMTP_OAUTH === "microsoft") {
    let u: URL | undefined;
    try { u = d.SMTP_URL ? new URL(d.SMTP_URL) : undefined; } catch { u = undefined; }
    if (!u || !["smtp:", "smtps:"].includes(u.protocol)) throw new Error("Ungültige Konfiguration: SMTP_OAUTH=microsoft braucht SMTP_URL=smtp://smtp.office365.com:587 (ohne Passwort).");
    if (u.username || u.password) throw new Error("Ungültige Konfiguration: Mit SMTP_OAUTH=microsoft gehören Benutzer und Passwort nicht in SMTP_URL (angemeldet wird MS_SENDER mit App-Token).");
  }
  if (r.data.NODE_ENV === "production" && !isSecureOrLoopback(r.data.WEB_URL)) {
    throw new Error("Ungültige Konfiguration: WEB_URL muss in Produktion mit https:// beginnen (sichere Cookies). Nur http://localhost und http://127.0.0.1 sind zum lokalen Ausprobieren erlaubt.");
  }
  if (r.data.NODE_ENV === "production" && r.data.DISABLE_RATE_LIMIT) {
    throw new Error("Ungültige Konfiguration: DISABLE_RATE_LIMIT ist in Produktion nicht erlaubt.");
  }
  if (r.data.NODE_ENV === "production" && r.data.FITNESS_TEST_CLOUD_URL) {
    throw new Error("Ungültige Konfiguration: FITNESS_TEST_CLOUD_URL ist in Produktion nicht erlaubt.");
  }
  if (r.data.NODE_ENV === "production" && r.data.OFFICE_TEST_URL) {
    throw new Error("Ungültige Konfiguration: OFFICE_TEST_URL ist in Produktion nicht erlaubt.");
  }
  if (r.data.NODE_ENV === "production" && r.data.CONNECTION_TEST_URL) {
    throw new Error("Ungültige Konfiguration: CONNECTION_TEST_URL ist in Produktion nicht erlaubt.");
  }
  if (r.data.VIDEO_STORAGE === "s3") {
    if (!r.data.S3_BUCKET) throw new Error("Ungültige Konfiguration: VIDEO_STORAGE=s3 braucht S3_BUCKET.");
    if (!!r.data.S3_ACCESS_KEY_ID !== !!r.data.S3_SECRET_ACCESS_KEY) throw new Error("Ungültige Konfiguration: S3_ACCESS_KEY_ID und S3_SECRET_ACCESS_KEY nur zusammen setzen.");
    if (r.data.S3_ENDPOINT && !plainAllowed(r.data.S3_ENDPOINT)) {
      throw new Error("Ungültige Konfiguration: S3_ENDPOINT muss mit https:// beginnen (http nur für localhost oder einen Dienstnamen im Compose-Netz, z. B. http://speicher:9000).");
    }
  }
  if (d.VIDEO_ANALYSIS_URL) {
    if (!plainAllowed(d.VIDEO_ANALYSIS_URL)) throw new Error("Ungültige Konfiguration: VIDEO_ANALYSIS_URL muss mit https:// beginnen (http nur für diesen Rechner oder einen Dienstnamen im Compose-Netz).");
    if ((d.VIDEO_ANALYSIS_SECRET?.length ?? 0) < 32) throw new Error("Ungültige Konfiguration: VIDEO_ANALYSIS_SECRET braucht mindestens 32 Zeichen (openssl rand -hex 32).");
  }
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subj } = r.data;
  if (!!pub !== !!priv) throw new Error("Ungültige Konfiguration: VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY nur zusammen setzen.");
  if (pub && !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(subj ?? "")) {
    throw new Error("Ungültige Konfiguration: VAPID_SUBJECT fehlt oder ist ungültig (mailto:… oder https://…).");
  }
  return r.data;
}

export const pushEnabled = (cfg: Config) => !!cfg.VAPID_PUBLIC_KEY && !!cfg.VAPID_PRIVATE_KEY;

/** Adressen der vertrauten Proxys; leer, wenn keine eingetragen sind. */
export const trustedProxies = (cfg: Pick<Config, "TRUSTED_PROXIES">): string[] => (cfg.TRUSTED_PROXIES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
