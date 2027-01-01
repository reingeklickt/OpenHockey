import "reflect-metadata";
import { createHash, createHmac, createSign, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication, Type } from "@nestjs/common";
import { Logger } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { ModulesContainer } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ThrottlerStorage } from "@nestjs/throttler";
import { and, desc, eq, isNotNull, like, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { officeDirectory } from "@openhockey/shared";
import { oidcProvider } from "./adapters/office/oidc";
import { appModule } from "./app.module";
import { AuthGuard } from "./auth.guard";
import { removeFromClub } from "./club-leave";
import { loadConfig } from "./config";
import { ACCOUNT_KEY } from "./module-key";
import { NotificationWorker } from "./notifications";
import { logOfficeProblem, sweepOffice } from "./office";
import { anonymizeAccount } from "./privacy.controller";
import { setupApp } from "./setup";

const DB = "openhockey_vereinskonto_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000", BACK = `${ORIGIN}/anmelden/vereinskonto`;
const PW = "dummy-passwort", SECRET = "geheimes-geheimnis", DOMAIN = "dummy.example", TENANT = "11111111-2222-3333-4444-555555555555";
const HOUR = 3600_000;
const today = new Date().toISOString().slice(0, 10);

/** Nachbau der Anbieter: OpenID Connect mit echten Signaturen. `claims` überschreibt Angaben im Token. */
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }), foreignKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const remote = {
  person: "person-1", claims: {} as Record<string, unknown>, forged: false, tokenStatus: 200, tokenError: "", down: false,
  asked: new Map<string, URLSearchParams>(), body: new URLSearchParams(),
  reset() { Object.assign(this, { person: "person-1", claims: {}, forged: false, tokenStatus: 200, tokenError: "", down: false }); this.asked.clear(); },
};
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
let provider: Server, base: string;
let app: INestApplication, db: ReturnType<typeof createDb>["db"];
let ids: Awaited<ReturnType<typeof seedDummy>>;

type Agent = ReturnType<typeof request.agent>;
const agent = () => request.agent(app.getHttpServer());
const send = (a: Agent, method: "post" | "put" | "patch" | "delete", path: string, body: object = {}) => a[method](path).set("Origin", ORIGIN).send(body);
const inClub = (a: Agent, method: "post" | "put" | "patch" | "delete", path: string, body: object = {}, club = ids.clubId) => send(a, method, path, body).set("x-club-id", club);
async function login(email: string) {
  const a = agent();
  await send(a, "post", "/api/auth/sign-in/email", { email, password: PW }).expect(200);
  return a;
}
/** Anmeldung beim Anbieter: merkt sich die Anfrage zum Code und liefert die Angaben der Rückkehrseite. */
function visit(to: string) {
  const q = new URL(to).searchParams, code = `code-${remote.asked.size}`;
  remote.asked.set(code, q);
  return { code, state: q.get("state")!, url: new URL(to) };
}
const start = async (a: Agent, clubId = ids.clubId, which = "google") => visit((await send(a, "post", "/api/auth/sign-in/office/start", { clubId, provider: which }).expect(200)).body.url);
const finish = (a: Agent, { code, state }: { code: string; state: string }) => send(a, "post", "/api/auth/sign-in/office", { code, state });
async function officeLogin(a = agent(), clubId = ids.clubId, which = "google") {
  await finish(a, await start(a, clubId, which)).expect(200);
  return a;
}
async function link(a: Agent, clubId = ids.clubId, which = "google") {
  const back = visit((await inClub(a, "post", `/me/office/${which}/link`, { password: PW }, clubId).expect(200)).body.url);
  return inClub(a, "post", "/me/office/complete", { code: back.code, state: back.state }, clubId);
}
const userId = async (email: string) => (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email)))[0]!.id;
const identities = () => db.select().from(s.officeIdentities);
const officeSessions = () => db.select().from(s.sessions).where(isNotNull(s.sessions.officeIdentityId));
const setModule = (clubId: string, moduleId: string, enabled: boolean) => db.insert(s.clubModules).values({ clubId, moduleId, enabled, changedAt: new Date() })
  .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled } });
const account = (o: object = {}) => ({ directory: DOMAIN, clientId: "client-1", clientSecret: SECRET, contractOn: today, ...o });
const code = (r: request.Response) => r.body.code;
const freshLimits = () => {
  const st = app.get(ThrottlerStorage) as unknown as { storage: Map<string, unknown>; hitExpirations: Map<string, unknown> };
  st.storage.clear(); st.hitExpirations.clear();
};
function totp(uri: string): string {
  const bits = [...new URL(uri).searchParams.get("secret")!.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))).update(step).digest();
  return String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

beforeAll(async () => {
  provider = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; }).on("end", () => {
      const path = new URL(req.url!, "http://x").pathname;
      const json = (status: number, v: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v)); };
      if (remote.down) return json(503, {});
      const [, which, directory, ...rest] = path.split("/");
      const issuer = `${base}/${which}/${directory}`, at = rest.join("/");
      if (at === ".well-known/openid-configuration") return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, id_token_signing_alg_values_supported: ["RS256"] });
      if (at === "keys") return json(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
      if (at !== "token") return json(404, {});
      const f = new URLSearchParams(body), asked = remote.asked.get(f.get("code") ?? "");
      remote.body = f;
      if (remote.tokenError) return json(remote.tokenStatus, { error: remote.tokenError });
      const verified = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") === asked?.get("code_challenge");
      if (!asked || !verified || f.get("client_secret") !== SECRET || f.get("redirect_uri") !== BACK) return json(400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: issuer, aud: f.get("client_id"), iat: now, exp: now + 600, nonce: asked.get("nonce"), sub: `sub-${remote.person}`,
        ...(which === "google" ? { hd: directory, email: `${remote.person}@${directory}` } : { tid: directory, oid: `oid-${remote.person}`, preferred_username: `${remote.person}@verein.example` }), ...remote.claims };
      const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
      json(200, { access_token: "zugang", token_type: "bearer", expires_in: 600, id_token: `${head}.${createSign("RSA-SHA256").update(head).sign((remote.forged ? foreignKey : key).privateKey, "base64url")}` });
    });
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const pg = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  const m = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", OFFICE_TEST_URL: base }));
  const mod = await Test.createTestingModule({ imports: [m.module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), m.auth, false, [ORIGIN]);
  await app.init();
  // Die Admin-Person gehört auch zum zweiten Verein, beide bieten die Anmeldung an.
  await db.insert(s.clubRoles).values({ clubId: ids.otherClubId, userId: await userId("admin@dummy.test"), role: "admin" });
  for (const c of [ids.clubId, ids.otherClubId]) for (const mId of ["office", "office_login"]) await setModule(c, mId, true);
});
afterAll(async () => { await app?.close(); provider?.close(); });

/** Jeder Test beginnt ohne Verknüpfungen, mit eingerichtetem Zugang im ersten Verein. */
beforeEach(async () => {
  remote.reset(); freshLimits();
  await db.delete(s.officeAccounts); await db.delete(s.officePendingSignIns); await db.delete(s.notifications);
  const admin = await login("admin@dummy.test");
  await inClub(admin, "put", "/club/office/google", account()).expect(200);
  await inClub(admin, "put", "/club/office/google", account({ directory: "zweiter.example" }), ids.otherClubId).expect(200);
});

describe("Zugangsdaten des Vereins", () => {
  it("speichert verschlüsselt, gibt das Geheimnis nie aus und behält es beim Ändern ohne neues", async () => {
    const admin = await login("admin@dummy.test");
    const r = await inClub(admin, "put", "/club/office/microsoft", { directory: TENANT.toUpperCase(), clientId: "app", clientSecret: SECRET, secretExpiresOn: "2030-01-31", contractOn: today }).expect(200);
    expect(JSON.stringify(r.body)).not.toContain(SECRET);
    expect(r.body.redirectUri).toBe(BACK);
    expect(r.body.providers[1]).toMatchObject({ id: "microsoft", linked: 0, account: { directory: TENANT, clientId: "app", secretExpiresOn: "2030-01-31", contractOn: today } });
    const before = (await db.select().from(s.officeAccounts).where(eq(s.officeAccounts.provider, "microsoft")))[0]!;
    expect(before.clientSecretEnc).not.toContain(SECRET);
    await inClub(admin, "put", "/club/office/microsoft", { directory: TENANT, clientId: "app-2", contractOn: today }).expect(200);
    expect((await db.select().from(s.officeAccounts).where(eq(s.officeAccounts.provider, "microsoft")))[0]).toMatchObject({ clientId: "app-2", clientSecretEnc: before.clientSecretEnc });
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "club:settings"));
    expect(JSON.stringify(audit)).not.toContain(SECRET);
  });
  it("prüft die Eingaben und verlangt den Vertrag", async () => {
    const admin = await login("admin@dummy.test");
    for (const bad of [{ directory: "keine domain" }, { directory: "https://verein.example" }, { contractOn: undefined }, { contractOn: "2999-01-01" }, { clientSecret: "mit leer" }, { extra: 1 }]) {
      await inClub(admin, "put", "/club/office/google", account(bad)).expect(400);
    }
    await inClub(admin, "put", "/club/office/microsoft", account()).expect(400); // Domain statt Verzeichnis-ID
    await inClub(admin, "put", "/club/office/microsoft", { directory: TENANT, clientId: "x", contractOn: today }).expect(400); // erstes Mal ohne Geheimnis
    await inClub(admin, "put", "/club/office/anderer", account()).expect(400);
    expect(officeDirectory("google", " Verein.Example ")).toBe("verein.example");
  });
  it("nur mit Vereinsrecht und eingeschaltetem Modul", async () => {
    await inClub(await login("trainer@dummy.test"), "put", "/club/office/google", account()).expect(403);
    const admin = await login("admin@dummy.test");
    await setModule(ids.clubId, "office", false);
    try {
      await admin.get("/club/office").set("x-club-id", ids.clubId).expect(404);
      expect((await agent().get(`/office/providers?club=${ids.clubId}`).expect(200)).body).toEqual({ clubId: null, providers: [] });
    } finally { await setModule(ids.clubId, "office", true); }
  });
  it("Anmeldeseite: nennt Anbieter nur für einen angegebenen oder den einzigen Verein", async () => {
    const get = async (q = "") => (await agent().get(`/office/providers${q}`).expect(200)).body;
    expect(await get()).toEqual({ clubId: null, providers: [] }); // zwei Vereine
    expect(await get(`?club=${ids.clubId}`)).toEqual({ clubId: ids.clubId, providers: ["google"] });
    expect(await get("?club=unsinn")).toEqual({ clubId: null, providers: [] });
    await db.delete(s.officeAccounts).where(eq(s.officeAccounts.clubId, ids.otherClubId));
    expect(await get()).toEqual({ clubId: ids.clubId, providers: ["google"] });
  });
});

describe("Verknüpfen", () => {
  it("fragt nach dem Passwort, merkt die Kennung und schreibt eine Mail", async () => {
    const a = await login("trainer@dummy.test");
    await inClub(a, "post", "/me/office/google/link", { password: "falsch-falsch" }).expect(403);
    const r = await link(a);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: "Google Workspace", label: `person-1@${DOMAIN}` });
    expect(await identities()).toMatchObject([{ userId: await userId("trainer@dummy.test"), clubId: ids.clubId, provider: "google", subject: "sub-person-1" }]);
    expect((await a.get("/me/office").expect(200)).body.providers).toMatchObject([{ id: "google", offered: true, link: { label: `person-1@${DOMAIN}` } }]);
    expect((await a.get("/me/export").expect(200)).body.officeAccounts).toMatchObject([{ provider: "google", providerUserId: "sub-person-1" }]);
    const mails: { subject: string; text: string }[] = [];
    (app.get(NotificationWorker) as unknown as { send: unknown }).send = async (m: { subject: string; text: string }) => { mails.push(m); };
    await app.get(NotificationWorker).runOnce();
    expect(mails.map((m) => m.subject)).toEqual(["OpenHockey: Vereinskonto verknüpft"]);
    await inClub(a, "delete", "/me/office/google").expect(200);
    expect(await identities()).toEqual([]);
    expect((await db.select().from(s.auditLog).where(like(s.auditLog.action, "office:%"))).map((x) => x.action)).toEqual(["office:link", "office:unlink"]);
  });
  it("Passwortabfrage ist begrenzt", async () => {
    const a = await login("trainer@dummy.test");
    for (let i = 0; i < 5; i++) await inClub(a, "post", "/me/office/google/link", { password: "falsch-falsch" }).expect(403);
    await inClub(a, "post", "/me/office/google/link", { password: PW }).expect(429);
  });
  it("nimmt nur Konten des Vereins, ein Konto nur einmal und den Rückweg nur von derselben Person", async () => {
    const a = await login("trainer@dummy.test"), b = await login("manager@dummy.test");
    for (const claims of [{ hd: undefined }, { hd: "fremd.example" }]) { remote.claims = claims; expect((await link(a)).status).toBe(400); }
    remote.claims = {};
    expect(await identities()).toEqual([]);
    const back = visit((await inClub(a, "post", "/me/office/google/link", { password: PW }).expect(200)).body.url);
    await inClub(b, "post", "/me/office/complete", { code: back.code, state: back.state }).expect(400);
    await inClub(a, "post", "/me/office/complete", { code: back.code, state: back.state }).expect(200);
    await inClub(a, "post", "/me/office/complete", { code: back.code, state: back.state }).expect(400); // gilt einmal
    expect((await link(b)).status).toBe(409);
    expect(await identities()).toHaveLength(1);
  });
  it("ein zum Verknüpfen begonnener Vorgang meldet niemanden an, und umgekehrt", async () => {
    const a = await login("trainer@dummy.test");
    await link(a);
    const l = visit((await inClub(a, "post", "/me/office/google/link", { password: PW }).expect(200)).body.url);
    expect(code(await finish(a, l).expect(401))).toBe("OFFICE_STATE");
    const o = await start(a);
    await inClub(a, "post", "/me/office/complete", { code: o.code, state: o.state.replace("login.", "link.") }).expect(400);
  });
  it("gilt nicht mehr, wenn der Verein das Verzeichnis währenddessen wechselt", async () => {
    const a = await login("trainer@dummy.test"), admin = await login("admin@dummy.test");
    const back = visit((await inClub(a, "post", "/me/office/google/link", { password: PW }).expect(200)).body.url);
    await inClub(admin, "put", "/club/office/google", account({ directory: "neu.example" })).expect(200);
    await inClub(a, "post", "/me/office/complete", { code: back.code, state: back.state }).expect(400);
    expect(await identities()).toEqual([]);
  });
});

describe("Anmelden", () => {
  it("meldet die verknüpfte Person an, für 24 Stunden und mit Eintrag im Protokoll", async () => {
    await link(await login("trainer@dummy.test"));
    const b = agent(), back = await start(b);
    expect(Object.fromEntries(back.url.searchParams)).toMatchObject({ hd: DOMAIN, scope: "openid email", response_type: "code", code_challenge_method: "S256", redirect_uri: BACK });
    await finish(b, back).expect(200);
    const me = (await b.get("/me").expect(200)).body;
    expect(me).toMatchObject({ user: { email: "trainer@dummy.test" }, activeClubId: ids.clubId, office: { provider: "Google Workspace" } });
    expect(Math.abs(Date.parse(me.office.expiresAt) - Date.now() - 24 * HOUR)).toBeLessThan(60_000);
    expect((await identities())[0]!.lastUsedAt).not.toBeNull();
    expect((await db.select().from(s.auditLog).where(eq(s.auditLog.action, "office:login"))).length).toBeGreaterThan(0);
    expect((await (await login("trainer@dummy.test")).get("/me")).body.office).toBeNull();
  });
  it("Microsoft: Zuordnung über Verzeichnis und Personenkennung", async () => {
    const admin = await login("admin@dummy.test");
    await inClub(admin, "put", "/club/office/microsoft", { directory: TENANT, clientId: "app", clientSecret: SECRET, contractOn: today }).expect(200);
    await link(await login("trainer@dummy.test"), ids.clubId, "microsoft");
    expect((await identities())[0]).toMatchObject({ provider: "microsoft", subject: "oid-person-1", label: "person-1@verein.example" });
    await officeLogin(agent(), ids.clubId, "microsoft");
    remote.claims = { tid: "99999999-2222-3333-4444-555555555555" };
    const b = agent();
    expect(code(await finish(b, await start(b, ids.clubId, "microsoft")).expect(401))).toBe("OFFICE_FOREIGN");
  });
  it("CRITICAL: gleiche E-Mail-Adresse wird nie zugeordnet", async () => {
    remote.claims = { email: "trainer@dummy.test", email_verified: true };
    const b = agent();
    expect(code(await finish(b, await start(b)).expect(401))).toBe("OFFICE_NOT_LINKED");
    await b.get("/me").expect(401);
  });
  it("CRITICAL: falsche Signatur, Empfänger, Aussteller, Nonce oder abgelaufenes Token", async () => {
    await link(await login("trainer@dummy.test"));
    const bad: [string, () => void][] = [
      ["Signatur", () => { remote.forged = true; }],
      ["Empfänger", () => { remote.claims = { aud: "andere-app" }; }],
      ["Aussteller", () => { remote.claims = { iss: "https://böse.example" }; }],
      ["Nonce", () => { remote.claims = { nonce: "falsch" }; }],
      ["Ablauf", () => { remote.claims = { exp: 1000 }; }],
      ["Domain", () => { remote.claims = { hd: "zweiter.example" }; }],
    ];
    for (const [what, set] of bad) {
      remote.reset(); set();
      const b = agent();
      expect([what, code(await finish(b, await start(b)).expect(401))]).toEqual([what, what === "Domain" ? "OFFICE_FOREIGN" : "OFFICE_REFUSED"]);
      await b.get("/me").expect(401);
    }
    expect(await officeSessions()).toEqual([]);
  });
  it("CRITICAL: Rückkehr gilt einmal, zehn Minuten und nur im selben Browser", async () => {
    await link(await login("trainer@dummy.test"));
    const a = agent(), other = agent();
    const one = await start(a);
    await start(other);
    expect(code(await finish(other, one).expect(401))).toBe("OFFICE_STATE");
    expect(code(await finish(agent(), one).expect(401))).toBe("OFFICE_STATE");
    await finish(a, one).expect(200);
    expect(code(await finish(a, one).expect(401))).toBe("OFFICE_STATE");
    const late = await start(a);
    await db.update(s.officeStates).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(code(await finish(a, late).expect(401))).toBe("OFFICE_STATE");
  });
  it("nennt Störungen: Anbieter weg, Zugangsdaten falsch, nicht angeboten", async () => {
    const a = agent();
    const back = await start(a);
    remote.tokenStatus = 401; remote.tokenError = "invalid_client";
    expect(code(await finish(a, back).expect(401))).toBe("OFFICE_REFUSED");
    remote.reset();
    const again = await start(a);
    remote.down = true;
    expect(code(await finish(a, again).expect(401))).toBe("OFFICE_DOWN");
    expect(code(await send(a, "post", "/api/auth/sign-in/office/start", { clubId: ids.clubId, provider: "microsoft" }).expect(401))).toBe("OFFICE_OFF");
  });
  it("ein unbekannter Anbieter-Server macht die Anmeldung nicht kaputt", async () => {
    await expect(oidcProvider("google", "http://127.0.0.1:1").authorizeUrl({ directory: DOMAIN, clientId: "x", clientSecret: "y" }, BACK, "s", { verifier: "v".repeat(43), nonce: "n" })).rejects.toThrow("google");
  });
});

describe("Grenzen der Sitzung", () => {
  it("CRITICAL: zwei Vereine, angemeldet über einen, auch nach dem zweiten Faktor nur dieser", async () => {
    const admin = await login("admin@dummy.test");
    await link(admin);
    const a = await officeLogin();
    const me = (await a.get("/me").expect(200)).body;
    expect([me.clubIds, me.clubs.length, me.activeClubId]).toEqual([[ids.clubId], 1, ids.clubId]);
    await a.get("/me").set("x-club-id", ids.otherClubId).expect(400);
    await a.get(`/clubs/${ids.otherClubId}/logo`).expect(404);

    const { uri } = (await send(admin, "post", "/me/two-factor/start", { password: PW }).expect(201)).body;
    await send(admin, "post", "/me/two-factor/confirm", { code: totp(uri) }).expect(201);
    try {
      const b = agent(), r = await finish(b, await start(b)).expect(200);
      expect(r.body.twoFactorRedirect).toBe(true);
      await b.get("/me").expect(401); // ohne Code keine Sitzung
      expect(await officeSessions()).toEqual([]);
      await send(b, "post", "/api/auth/two-factor/verify-totp", { code: totp(uri), trustDevice: true }).expect(200);
      expect((await b.get("/me").expect(200)).body).toMatchObject({ clubIds: [ids.clubId], office: { provider: "Google Workspace" } });
      await b.get("/me").set("x-club-id", ids.otherClubId).expect(400);
      await send(b, "post", "/me/two-factor/disable", { password: PW, code: totp(uri) }).expect(403);
      // Vertrautes Gerät: ohne Code, aber mit denselben Grenzen.
      await send(b, "post", "/api/auth/sign-out").expect(200);
      await officeLogin(b);
      expect((await b.get("/me").expect(200)).body.clubIds).toEqual([ids.clubId]);
      // Mit Passwort angemeldet gilt alles wie vorher.
      const c = agent();
      await send(c, "post", "/api/auth/sign-in/email", { email: "admin@dummy.test", password: PW }).expect(200);
      await send(c, "post", "/api/auth/two-factor/verify-totp", { code: totp(uri) }).expect(200);
      expect((await c.get("/me").expect(200)).body).toMatchObject({ office: null });
    } finally {
      await db.delete(s.twoFactors); await db.update(s.users).set({ twoFactorEnabled: false });
    }
  });
  it("CRITICAL: Verknüpfung fällt zwischen Anmeldung und Code weg, dann keine Sitzung", async () => {
    const t = await login("trainer@dummy.test");
    await link(t);
    const { uri } = (await send(t, "post", "/me/two-factor/start", { password: PW }).expect(201)).body;
    await send(t, "post", "/me/two-factor/confirm", { code: totp(uri) }).expect(201);
    try {
      const b = agent();
      await finish(b, await start(b)).expect(200);
      await db.delete(s.officeIdentities);
      await sweepOffice(db); // räumt die wartende Zeile nicht weg
      expect(code(await send(b, "post", "/api/auth/two-factor/verify-totp", { code: totp(uri) }).expect(401))).toBe("OFFICE_NOT_LINKED");
      await b.get("/me").expect(401);
    } finally {
      await db.delete(s.twoFactors); await db.update(s.users).set({ twoFactorEnabled: false });
    }
  });
  it("CRITICAL: endet nach 24 Stunden, auch wenn die Sitzung sonst verlängert würde", async () => {
    await link(await login("trainer@dummy.test"));
    const a = await officeLogin();
    await db.update(s.sessions).set({ officeExpiresAt: new Date(Date.now() - 1000), expiresAt: new Date(Date.now() + 14 * 24 * HOUR) }).where(isNotNull(s.sessions.officeIdentityId));
    await a.get("/me").expect(401);
    expect(await officeSessions()).toEqual([]);
  });
  it("endet, wenn Bereich, Zugang, Verknüpfung oder Mitgliedschaft wegfällt", async () => {
    const t = await login("trainer@dummy.test"), admin = await login("admin@dummy.test");
    const fresh = async () => { await db.delete(s.officeIdentities); await link(t); return officeLogin(); };

    let a = await fresh();
    await setModule(ids.clubId, "office_login", false);
    await a.get("/me").expect(401);
    await setModule(ids.clubId, "office_login", true);

    a = await fresh(); freshLimits();
    await inClub(admin, "put", "/club/office/google", account({ clientSecret: undefined, clientId: "client-2" })).expect(200);
    await a.get("/me").expect(200); // neue Zugangsdaten allein ändern nichts
    await inClub(admin, "put", "/club/office/google", account({ directory: "neu.example" })).expect(200);
    await a.get("/me").expect(401);
    await inClub(admin, "put", "/club/office/google", account()).expect(200);

    a = await fresh();
    await inClub(admin, "delete", "/club/office/google").expect(200);
    await a.get("/me").expect(401);
    await inClub(admin, "delete", "/club/office/google").expect(404);
    await inClub(admin, "put", "/club/office/google", account()).expect(200);

    a = await fresh(); freshLimits();
    const uid = await userId("trainer@dummy.test");
    await db.transaction(async (tx) => { await removeFromClub(tx, uid, ids.clubId, new Date()); }).then(() => a.get("/me").expect(401));
    expect(await identities()).toEqual([]);
  });
  it("CRITICAL: kontoweite Seiten bleiben zu, die Sprache lässt sich ändern", async () => {
    await link(await login("manager@dummy.test"));
    const a = await officeLogin();
    for (const [method, path] of [["get", "/me/export"], ["get", "/me/two-factor"], ["get", "/push-subscriptions"], ["get", "/me/office"], ["get", "/role-switch"]] as const) {
      expect([path, (await a[method](path)).status]).toEqual([path, 403]);
    }
    for (const path of ["/me/delete", "/me/two-factor/start", "/invitations/accept", "/me/office/google/link"]) {
      const r = await send(a, "post", path, { password: PW });
      expect([path, r.status, r.body.message]).toEqual([path, 403, "Dafür bitte mit dem Passwort anmelden. Die Anmeldung mit dem Vereinskonto gilt nur für diesen Verein."]);
    }
    await send(a, "patch", "/me/settings", { notifyEmail: false }).expect(403);
    await send(a, "patch", "/me/settings", { locale: "en", notifyPush: false }).expect(403);
    await send(a, "patch", "/me/settings", { locale: "de" }).expect(200);
  });
  it("CRITICAL: kein Kalender-Link, denn der gälte über das Ende der Sitzung hinaus; beenden geht", async () => {
    await link(await login("manager@dummy.test"));
    const a = await officeLogin();
    await send(a, "post", "/me/calendar-feed").expect(403);
    expect(await db.select().from(s.calendarFeeds)).toEqual([]);
    await send(a, "delete", "/me/calendar-feed").expect(204);
  });
  it("CRITICAL: jede Route ohne Vereinskontext ist eingeordnet", () => {
    /** Ohne gewählten Verein erreichbar und trotzdem auf den Verein der Sitzung begrenzt (`req.clubs`, `req.actor`). */
    const CHECKED = ["MeController.me", "MeController.settings", "ClubRemindersController.logo"];
    const open: string[] = [];
    for (const mod of app.get(ModulesContainer).values()) for (const { metatype } of mod.controllers.values()) {
      const c = metatype as Type;
      const guards = (target: object): unknown[] => Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
      const d = Object.getOwnPropertyDescriptors(c.prototype as object) as Record<string, PropertyDescriptor>;
      const proto = Object.fromEntries(Object.entries(d).map(([n, x]) => [n, x.value as unknown]));
      const names = Object.keys(proto).filter((n) => n !== "constructor" && typeof proto[n] === "function");
      const src = (n: string) => String(proto[n]);
      // Methoden, die den Vereinskontext verlangen, auch über Hilfsmethoden.
      const safe = new Set<string>();
      for (let grew = true; grew;) {
        grew = false;
        for (const n of names) if (!safe.has(n) && (/requireActor\)?\(/.test(src(n)) || [...safe].some((h) => src(n).includes(`this.${h}(`)))) { safe.add(n); grew = true; }
      }
      for (const n of names) {
        const fn = proto[n] as object;
        if (Reflect.getMetadata("path", fn) === undefined || ![...guards(c), ...guards(fn)].includes(AuthGuard)) continue;
        const account = Reflect.getMetadata(ACCOUNT_KEY, fn) ?? Reflect.getMetadata(ACCOUNT_KEY, c);
        if (!safe.has(n) && !account) open.push(`${c.name}.${n}`);
      }
    }
    expect(open.sort()).toEqual([...CHECKED].sort());
  });
});

describe("Aufräumen", () => {
  it("Konto löschen entfernt Verknüpfung und Sitzung", async () => {
    await link(await login("eltern1@dummy.test"));
    const a = await officeLogin();
    await db.transaction(async (tx) => anonymizeAccount(tx, await userId("eltern1@dummy.test"), new Date()));
    expect(await identities()).toEqual([]);
    await a.get("/me").expect(401);
  });
  it("ein neues Passwort löst die Verknüpfung, damit eine fremde nicht bestehen bleibt", async () => {
    const uid = await userId("manager@dummy.test");
    await link(await login("manager@dummy.test"));
    const a = await officeLogin();
    await db.insert(s.verifications).values({ identifier: "reset-password:tokentokentoken", value: uid, expiresAt: new Date(Date.now() + HOUR) });
    await send(agent(), "post", "/api/auth/reset-password", { newPassword: PW, token: "tokentokentoken" }).expect(200);
    expect(await identities()).toEqual([]);
    await a.get("/me").expect(401);
  });
  it("warnt einmal vor dem Ablauf des Geheimnisses, nach einem neuen Datum wieder", async () => {
    const admin = await login("admin@dummy.test");
    const on = (days: number) => new Date(Date.now() + days * 24 * HOUR).toISOString().slice(0, 10);
    const sent = async () => (await db.select().from(s.notifications).where(eq(s.notifications.kind, "office_secret_expires")).orderBy(desc(s.notifications.createdAt))).length;
    await inClub(admin, "put", "/club/office/google", account({ secretExpiresOn: on(40) })).expect(200);
    await sweepOffice(db);
    expect(await sent()).toBe(0);
    await inClub(admin, "put", "/club/office/google", account({ secretExpiresOn: on(20) })).expect(200);
    await sweepOffice(db); await sweepOffice(db);
    expect(await sent()).toBe(1);
    await inClub(admin, "put", "/club/office/google", account({ secretExpiresOn: on(10) })).expect(200);
    await sweepOffice(db);
    expect(await sent()).toBe(2);
  });
  it("räumt abgelaufene Vorgänge und Sitzungen weg", async () => {
    await link(await login("manager@dummy.test"));
    await officeLogin(); await start(agent());
    const past = new Date(Date.now() - 25 * HOUR);
    await db.update(s.officeStates).set({ expiresAt: past });
    await db.update(s.sessions).set({ officeExpiresAt: past }).where(isNotNull(s.sessions.officeIdentityId));
    await db.insert(s.officePendingSignIns).values({ identifier: "2fa-alt", identityId: ids.clubId, expiresAt: past });
    await sweepOffice(db);
    expect([await db.$count(s.officeStates), (await officeSessions()).length, await db.$count(s.officePendingSignIns)]).toEqual([0, 0, 0]);
  });
  it("die Datenbank lässt keine halbe Begrenzung zu", async () => {
    await expect(db.update(s.sessions).set({ officeExpiresAt: new Date() }).where(and(sql`true`))).rejects.toThrow();
  });
});

describe("Protokoll des Servers", () => {
  it("nennt bei Datenbankfehlern keine Werte der Abfrage", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
    try {
      await db.execute(sql`select ${"person@verein.example"}::int`).catch(logOfficeProblem);
      expect(warn.mock.calls).toEqual([["DrizzleQueryError"]]);
    } finally { warn.mockRestore(); }
  });
});

describe("Konfiguration", () => {
  it("der Nachbau ist in Produktion verboten", () => {
    expect(() => loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "production", WEB_URL: "https://verein.example", SMTP_URL: "smtps://u:p@mail.example", OFFICE_TEST_URL: base })).toThrow("OFFICE_TEST_URL");
  });
});
