import { describe, expect, it } from "vitest";
import { isInternalHost, loadConfig } from "./config";
import { createMailer, mailConfigured, mailRatePerMinute, MS_GRAPH_SCOPE, MS_SMTP_SCOPE, smtpOAuthFrom, smtpOAuthOptions, smtpOptions, type TokenSource } from "./mailer";

const base = { DATABASE_URL: "postgres://x@localhost/x", APP_SECRET: "x".repeat(20), NODE_ENV: "production", WEB_URL: "https://verein.example" };
const ms = { MS_TENANT_ID: "11111111-2222-3333-4444-555555555555", MS_CLIENT_ID: "app-id", MS_CLIENT_SECRET: "geheim", MS_SENDER: "openhockey@verein.example" };

describe("Mailanbindung: Konfiguration", () => {
  it("Microsoft Graph braucht kein SMTP_URL, aber alle MS_*-Werte", () => {
    expect(() => loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms } as any)).not.toThrow();
    expect(() => loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms, MS_CLIENT_SECRET: "" } as any)).toThrow(/MS_CLIENT_SECRET/);
    expect(() => loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms, MS_SENDER: "kein-postfach" } as any)).toThrow(/MS_SENDER/);
    expect(() => loadConfig({ ...base, MAIL_TRANSPORT: "exchange" } as any)).toThrow(/MAIL_TRANSPORT/);
  });

  it("SMTP mit App-Token: SMTP_URL ohne Passwort, MS_*-Werte Pflicht", () => {
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "microsoft", ...ms } as any)).not.toThrow();
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://u:p@smtp.office365.com:587", SMTP_OAUTH: "microsoft", ...ms } as any)).toThrow(/gehören Benutzer und Passwort nicht/);
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "microsoft" } as any)).toThrow(/MS_TENANT_ID/);
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "google", ...ms } as any)).toThrow(/SMTP_OAUTH/);
  });

  it("leere Werte aus docker-compose gelten als nicht gesetzt", () => {
    const c = loadConfig({ ...base, SMTP_URL: "smtp://m:25", SMTP_OAUTH: "", MS_SENDER: "" } as any);
    expect(c.SMTP_OAUTH).toBeUndefined();
    expect(mailConfigured(c)).toBe(true);
    expect(() => loadConfig({ ...base, SMTP_URL: "  " } as any)).toThrow(/SMTP_URL fehlt/);
  });
});

describe("Mailanbindung: Versand", () => {
  const tokens: TokenSource = async (scope) => ({ token: `token-für-${scope}`, expiresOn: Date.now() + 3600_000 });

  it("Graph: sendet als MS_SENDER mit Bearer-Token und reinem Text", async () => {
    const cfg = loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms } as any);
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status: 202 }); }) as unknown as typeof fetch;
    await createMailer(cfg, { tokens, fetch: fake })({ to: "eltern@verein.example", subject: "Training fällt aus", text: "Hallo" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://graph.microsoft.com/v1.0/users/openhockey%40verein.example/sendMail");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer token-für-${MS_GRAPH_SCOPE}`);
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toEqual({
      message: { subject: "Training fällt aus", body: { contentType: "Text", content: "Hallo" }, toRecipients: [{ emailAddress: { address: "eltern@verein.example" } }] },
      saveToSentItems: false,
    });
  });

  it("Graph: Fehler nennt Status und Code, aber nie das Token", async () => {
    const cfg = loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms } as any);
    const fake = (async () => new Response(JSON.stringify({ error: { code: "ErrorAccessDenied", message: "Access is denied." } }), { status: 403 })) as unknown as typeof fetch;
    const send = createMailer(cfg, { tokens, fetch: fake });
    const err = await send({ to: "a@verein.example", subject: "s", text: "t" }).then(() => null, (e: Error) => e);
    expect(err?.message).toBe("Microsoft Graph sendMail: HTTP 403 (ErrorAccessDenied)");
    expect(err?.message).not.toContain("token");
  });

  it("SMTP mit App-Token: Server aus SMTP_URL, XOAUTH2 für MS_SENDER mit Outlook-Token", async () => {
    const cfg = loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "microsoft", ...ms } as any);
    const o = smtpOAuthOptions(cfg, tokens);
    expect(o).toMatchObject({ host: "smtp.office365.com", port: 587, secure: false, requireTLS: true, auth: { type: "OAuth2", user: "openhockey@verein.example" } });
    const got = await new Promise<string | undefined>((res, rej) => o.auth.provisionCallback("x", false, (e, t) => (e ? rej(e) : res(t))));
    expect(got).toBe(`token-für-${MS_SMTP_SCOPE}`);
  });

  it("SMTP mit App-Token: Absender ist immer MS_SENDER, aus MAIL_FROM nur der Name (sonst SendAsDenied)", () => {
    const c = (MAIL_FROM?: string) => loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "microsoft", ...ms, ...(MAIL_FROM ? { MAIL_FROM } : {}) } as any);
    expect(smtpOAuthFrom(c("EC Musterstadt <noreply@anders.example>"))).toEqual({ name: "EC Musterstadt", address: "openhockey@verein.example" });
    expect(smtpOAuthFrom(c('"EC Musterstadt e. V." <openhockey@verein.example>'))).toEqual({ name: "EC Musterstadt e. V.", address: "openhockey@verein.example" });
    expect(smtpOAuthFrom(c("noreply@anders.example"))).toBe("openhockey@verein.example");
    expect(smtpOAuthFrom(c())).toEqual({ name: "OpenHockey", address: "openhockey@verein.example" });
  });
});

describe("Mailanbindung: Grenze je Minute", () => {
  it("Microsoft 365 bremst automatisch auf 30, sonst ohne Grenze, Wert in .env geht vor", () => {
    expect(mailRatePerMinute(loadConfig({ ...base, SMTP_URL: "smtp://m:25" } as any))).toBeUndefined();
    expect(mailRatePerMinute(loadConfig({ ...base, MAIL_TRANSPORT: "microsoft-graph", ...ms } as any))).toBe(30);
    expect(mailRatePerMinute(loadConfig({ ...base, SMTP_URL: "smtp://smtp.office365.com:587", SMTP_OAUTH: "microsoft", ...ms } as any))).toBe(30);
    expect(mailRatePerMinute(loadConfig({ ...base, SMTP_URL: "smtp://m:25", MAIL_MAX_PER_MINUTE: "100" } as any))).toBe(100);
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://m:25", MAIL_MAX_PER_MINUTE: "0" } as any)).toThrow(/MAIL_MAX_PER_MINUTE/);
    expect(() => loadConfig({ ...base, SMTP_URL: "smtp://m:25", MAIL_MAX_PER_MINUTE: "3" } as any)).toThrow(/von 4 bis/);
  });
});

describe("SMTP mit Passwort: im Betrieb nur verschlüsselt", () => {
  const cfg = (SMTP_URL: string, NODE_ENV = "production") => loadConfig({ ...base, SMTP_URL, NODE_ENV } as any);
  it("smtp:// zu einem Mailserver im Internet verlangt STARTTLS", () => {
    expect(smtpOptions(cfg("smtp://u:p@smtp.example.org:587"))).toMatchObject({ requireTLS: true });
    expect(smtpOptions(cfg("smtp://u:p@203.0.113.5:25"))).toMatchObject({ requireTLS: true });
  });
  it("ohne Pflicht: smtps, dieser Rechner, Dienst im Compose-Netz und Entwicklung", () => {
    for (const u of ["smtps://u:p@smtp.example.org", "smtp://localhost:25", "smtp://127.0.0.1:25", "smtp://mailpit:1025"]) expect(smtpOptions(cfg(u))).toEqual({ url: u });
    expect(smtpOptions(cfg("smtp://smtp.example.org:587", "development"))).not.toHaveProperty("requireTLS");
  });
  it("Angaben in der Adresse können die Verschlüsselung nicht aufheben", () => {
    for (const q of ["ignoreTLS=true", "requireTLS=false", "opportunisticTLS=true", "tls.rejectUnauthorized=false", "tls.rejectUnauthorized=0", "secure=false", "host=andere.example"]) {
      expect(() => cfg(`smtp://u:p@smtp.example.org:587/?${q}`), q).toThrow(/SMTP_URL enthält/);
    }
    expect(() => cfg("smtp://u:p@smtp.example.org:587/?requireTLS=true&name=verein.example")).not.toThrow();
    expect(() => cfg("http://smtp.example.org")).toThrow(/smtp:\/\/ oder smtps/);
  });
  it("IP-Adresse als Zahl gilt nicht als Dienstname", () => {
    expect(isInternalHost("mailpit")).toBe(true);
    for (const h of ["2130706433", "0x7f000001", "smtp.example.org", "[::1]", ""]) expect(isInternalHost(h), h).toBe(false);
  });
});
