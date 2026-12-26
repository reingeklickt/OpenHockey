import { ConfidentialClientApplication } from "@azure/msal-node";
import nodemailer from "nodemailer";
import { isInternalHost, type Config } from "./config";

export interface Mail { to: string; subject: string; text: string }
export type SendMail = (m: Mail) => Promise<void>;

/** Ohne Mailversand (nur Entwicklung/Test): Mail ins Log und in `outbox`. */
export const outbox: Mail[] = [];

/** Liefert ein gültiges Zugriffstoken für den angefragten Bereich (scope). */
export type TokenSource = (scope: string) => Promise<{ token: string; expiresOn: number }>;

export const MS_SMTP_SCOPE = "https://outlook.office365.com/.default";
export const MS_GRAPH_SCOPE = "https://graph.microsoft.com/.default";

/** Ist überhaupt ein Mailversand eingerichtet (sonst landen Mails nur im Log)? */
export function mailConfigured(cfg: Pick<Config, "MAIL_TRANSPORT" | "SMTP_URL">): boolean {
  return cfg.MAIL_TRANSPORT === "microsoft-graph" || !!cfg.SMTP_URL;
}

/**
 * Microsoft 365 (Exchange Online): App-Anmeldung ohne Benutzerpasswort (OAuth 2.0, Client-Credentials). Die Bibliothek merkt
 * sich das Token und holt erst kurz vor Ablauf ein neues.
 */
export function microsoftTokenSource(cfg: Config): TokenSource {
  const app = new ConfidentialClientApplication({
    auth: {
      clientId: cfg.MS_CLIENT_ID!,
      clientSecret: cfg.MS_CLIENT_SECRET!,
      authority: `https://login.microsoftonline.com/${encodeURIComponent(cfg.MS_TENANT_ID!)}`,
    },
  });
  return async (scope) => {
    const r = await app.acquireTokenByClientCredential({ scopes: [scope] });
    if (!r?.accessToken) throw new Error("Microsoft 365: kein Zugriffstoken erhalten (Mandant, App-ID und Geheimnis prüfen).");
    return { token: r.accessToken, expiresOn: r.expiresOn?.getTime() ?? Date.now() + 5 * 60_000 };
  };
}

/** Grenze je Minute: eingestellt, sonst 30 bei Microsoft 365 (Grenze von Exchange Online je Postfach), sonst keine. */
export function mailRatePerMinute(cfg: Pick<Config, "MAIL_MAX_PER_MINUTE" | "MAIL_TRANSPORT" | "SMTP_OAUTH">): number | undefined {
  if (cfg.MAIL_MAX_PER_MINUTE) return cfg.MAIL_MAX_PER_MINUTE;
  return cfg.MAIL_TRANSPORT === "microsoft-graph" || cfg.SMTP_OAUTH === "microsoft" ? 30 : undefined;
}

export interface MailerDeps { tokens?: TokenSource; fetch?: typeof fetch }

export function createMailer(cfg: Config, deps: MailerDeps = {}): SendMail {
  if (cfg.MAIL_TRANSPORT === "microsoft-graph") return graphMailer(cfg, deps.tokens ?? microsoftTokenSource(cfg), deps.fetch ?? fetch);
  if (!cfg.SMTP_URL) {
    return async (m) => {
      outbox.push(m);
      if (cfg.NODE_ENV !== "test") console.log(`[Mail an ${m.to}] ${m.subject}\n${m.text}`);
    };
  }
  if (cfg.SMTP_OAUTH === "microsoft") {
    const tokens = deps.tokens ?? microsoftTokenSource(cfg);
    const transport = nodemailer.createTransport(smtpOAuthOptions(cfg, tokens));
    const from = smtpOAuthFrom(cfg);
    return async (m) => { await transport.sendMail({ from, ...m }); };
  }
  const transport = nodemailer.createTransport(smtpOptions(cfg));
  return async (m) => { await transport.sendMail({ from: cfg.MAIL_FROM, ...m }); };
}

/**
 * SMTP mit Passwort: im Betrieb nur verschlüsselt (STARTTLS Pflicht bei `smtp://`), außer zu einem Dienst auf demselben Rechner.
 * Bietet der Mailserver kein TLS, scheitert der Versand sichtbar, statt Einladungslinks offen zu verschicken.
 */
export function smtpOptions(cfg: Pick<Config, "SMTP_URL" | "NODE_ENV">) {
  const u = new URL(cfg.SMTP_URL!);
  const force = cfg.NODE_ENV === "production" && u.protocol === "smtp:" && !isInternalHost(u.hostname);
  return { url: cfg.SMTP_URL!, ...(force ? { requireTLS: true } : {}) };
}

/**
 * Absender beim SMTP-Weg mit App-Token: Exchange Online nimmt nur das angemeldete Postfach an (sonst `554 5.2.252 SendAsDenied`).
 * Adresse daher immer MS_SENDER, aus MAIL_FROM nur der Anzeigename.
 */
export function smtpOAuthFrom(cfg: Pick<Config, "MAIL_FROM" | "MS_SENDER">): string | { name: string; address: string } {
  const name = /^\s*"?([^"<]*?)"?\s*<[^>]*>\s*$/.exec(cfg.MAIL_FROM)?.[1]?.trim();
  return name ? { name, address: cfg.MS_SENDER! } : cfg.MS_SENDER!;
}

/** SMTP mit XOAUTH2: Server und Port aus SMTP_URL, angemeldet wird das Postfach MS_SENDER mit einem App-Token. */
export function smtpOAuthOptions(cfg: Config, tokens: TokenSource) {
  const u = new URL(cfg.SMTP_URL!);
  const port = Number(u.port) || (u.protocol === "smtps:" ? 465 : 587);
  return {
    host: u.hostname,
    port,
    secure: u.protocol === "smtps:",
    requireTLS: u.protocol !== "smtps:",
    auth: {
      type: "OAuth2" as const,
      user: cfg.MS_SENDER!,
      provisionCallback: (_user: string, _renew: boolean, cb: (err: Error | null, token?: string, expires?: number) => void) => {
        tokens(MS_SMTP_SCOPE).then((t) => cb(null, t.token, t.expiresOn), (e: Error) => cb(e));
      },
    },
  };
}

/** Microsoft Graph `sendMail` (HTTPS, Port 443): sendet als Postfach MS_SENDER, ohne Kopie in „Gesendete Elemente“. */
function graphMailer(cfg: Config, tokens: TokenSource, doFetch: typeof fetch): SendMail {
  const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.MS_SENDER!)}/sendMail`;
  return async (m) => {
    const { token } = await tokens(MS_GRAPH_SCOPE);
    const res = await doFetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          subject: m.subject,
          body: { contentType: "Text", content: m.text },
          toRecipients: [{ emailAddress: { address: m.to } }],
        },
        saveToSentItems: false,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status !== 202) {
      // Nur Status und Fehlercode ins Protokoll, nie das Token.
      const body = await res.text().catch(() => "");
      const code = /"code"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? "";
      throw new Error(`Microsoft Graph sendMail: HTTP ${res.status}${code ? ` (${code})` : ""}`);
    }
  };
}
