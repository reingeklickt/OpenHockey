import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { officeProviders } from "./adapters/office/oidc";
import { appModule } from "./app.module";
import { createAuth } from "./auth";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_sicherheit_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
/** Team eines anderen Vereins mit einem Spieler, der dort in alles eingewilligt hat. */
let foreignTeam: string;

const send = (agent: any, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
async function account(name: string, email: string) {
  const [u] = await db.insert(s.users).values({ name, email, emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!.id;
}
/** Konto, dessen Rechte nur aus einer Gruppe des eigenen Vereins kommen (`teamId: null` = vereinsweit). */
async function groupAccount(name: string, email: string, teamId: string | null, actions: string[]) {
  const userId = await account(name, email);
  const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId, name }).returning();
  await db.insert(s.groupMembers).values({ groupId: g!.id, userId });
  await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId: g!.id, action })) as (typeof s.groupGrants.$inferInsert)[]);
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);

  const [season] = await db.insert(s.seasons).values({ clubId: ids.otherClubId, name: "2026/27", startDate: "2026-08-01", endDate: "2027-07-31" }).returning();
  const [team] = await db.insert(s.teams).values({ clubId: ids.otherClubId, seasonId: season!.id, name: "Fremd U20", ageGroup: "U20" }).returning();
  foreignTeam = team!.id;
  const userId = await account("Frida Fremd", "frida@dummy.test");
  const [p] = await db.insert(s.players).values({ clubId: ids.otherClubId, firstName: "Frida", lastName: "Fremd", birthDate: "2000-03-01", userId }).returning();
  const [child] = await db.insert(s.players).values({ clubId: ids.otherClubId, firstName: "Kim", lastName: "Fremdkind", birthDate: "2018-03-01" }).returning();
  await db.insert(s.teamMemberships).values([p!, child!].map((x) => ({ playerId: x.id, teamId: foreignTeam, validFrom: new Date("2026-08-01T00:00:00Z") })));
  await db.insert(s.consents).values((["health", "wellness", "load"] as const).map((purpose) => ({ playerId: p!.id, guardianUserId: userId, purpose, textVersion: 1, grantedAt: new Date() })));
  await db.insert(s.healthRecords).values({ clubId: ids.otherClubId, playerId: p!.id, kind: "injury", title: "Geheime Verletzung", occurredOn: "2026-12-01", createdBy: userId });

  await groupAccount("Vera Vereinsweit", "vereinsweit@dummy.test", null, ["team:view", "health:record", "health:status", "wellness:view", "load:view", "survey:manage", "video:view", "video:manage"]);
  await groupAccount("Willi Wellness", "nur-wellness@dummy.test", ids.u11, ["team:view", "wellness:view"]);
  await groupAccount("Lena Last", "nur-last@dummy.test", ids.u11, ["team:view", "load:view"]);

  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  const a = await login("admin@dummy.test");
  for (const m of ["surveys", "wellness", "load", "health", "video"]) await send(a, "put", `/club/modules/${m}`, { enabled: true }).expect(200);
});
afterAll(() => app?.close());

describe("Teams anderer Vereine", () => {
  it("vereinsweite Rechte gelten nicht für ein Team eines anderen Vereins", async () => {
    const agent = await login("vereinsweit@dummy.test");
    const got: Record<string, string> = {};
    const seen = (r: { status: number; body: unknown }) => `${r.status}${/Frida|Kim|Geheime/.test(JSON.stringify(r.body)) ? " mit fremden Namen" : ""}`;
    const paths = ["health", "health?view=status", "wellness", "wellness/day", "load", "load/setup", "videos"];
    for (const path of paths) {
      await agent.get(`/teams/${ids.u11}/${path}`).expect(200);
      got[path] = seen(await agent.get(`/teams/${foreignTeam}/${path}`));
    }
    // Anlegen: weder die Namen der Kinder in der Fehlermeldung noch ein Video am fremden Team.
    got["Video anlegen"] = seen(await send(agent, "post", `/teams/${foreignTeam}/videos`, { title: "Fremd", bytes: 1000 }));
    expect(got).toEqual(Object.fromEntries([...paths, "Video anlegen"].map((p) => [p, "404"])));
    expect(await db.select().from(s.videos).where(eq(s.videos.teamId, foreignTeam))).toHaveLength(0);
  });

  it("jeder Lese-Endpunkt mit Team in der Adresse antwortet beim fremden Team mit 404, auch für Admins", async () => {
    const dir = new globalThis.URL(".", import.meta.url);
    const paths = readdirSync(dir).filter((f) => f.endsWith(".controller.ts"))
      .flatMap((f) => [...readFileSync(new globalThis.URL(f, dir), "utf8").matchAll(/@Get\("(teams\/:(?:id|teamId)\/[^":]+)"/g)].map((m) => m[1]!));
    expect(paths.length).toBeGreaterThan(20);
    const agent = await login("admin@dummy.test");
    const other: string[] = [];
    for (const p of paths) {
      const r = await agent.get(`/${p.replace(/:(id|teamId)/, foreignTeam)}`);
      if (r.status !== 404) other.push(`${p}: ${r.status}`);
    }
    expect(other).toEqual([]);
  });
});

describe("Antworten zu Wellness und Belastung", () => {
  it("jede Art braucht ihr eigenes Recht und ihren eingeschalteten Bereich", async () => {
    const wellness = await login("nur-wellness@dummy.test");
    const load = await login("nur-last@dummy.test");
    const round = async (kind: "wellness" | "session_load") => {
      const [sv] = await db.insert(s.surveys).values({ clubId: ids.clubId, teamId: ids.u11, kind, title: kind, anonymous: false, results: "staff", schedule: "once", timeLocal: "08:00", openHours: 24, startsOn: "2026-12-01", createdBy: (await db.select().from(s.users).limit(1))[0]!.id } as typeof s.surveys.$inferInsert).returning();
      const [r] = await db.insert(s.surveyRounds).values({ surveyId: sv!.id, clubId: ids.clubId, opensAt: new Date("2026-12-01T08:00:00Z"), closesAt: new Date("2026-12-02T08:00:00Z") }).returning();
      return r!.id;
    };
    const w = await round("wellness");
    const l = await round("session_load");
    for (const suffix of ["", "/results"]) {
      await wellness.get(`/survey-rounds/${w}${suffix}`).expect(200);
      await wellness.get(`/survey-rounds/${l}${suffix}`).expect(404);
      await load.get(`/survey-rounds/${l}${suffix}`).expect(200);
      await load.get(`/survey-rounds/${w}${suffix}`).expect(404);
    }
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/load", { enabled: false }).expect(200);
    await load.get(`/survey-rounds/${l}/results`).expect(404);
    await send(admin, "put", "/club/modules/load", { enabled: true }).expect(200);
  });
});

describe("Anmelde-Endpunkte", () => {
  it("der eigene Anzeigename lässt sich nicht an der App vorbei ändern", async () => {
    const agent = await login("eltern1@dummy.test");
    const name = async () => (await db.select({ n: s.users.name }).from(s.users).where(eq(s.users.email, "eltern1@dummy.test")))[0]!.n;
    const before = await name();
    await send(agent, "post", "/api/auth/update-user", { name: "Cheftrainer" }).expect(404);
    expect(await name()).toBe(before);
  });

  it("nur die genutzten Endpunkte sind erreichbar", async () => {
    const agent = await login("eltern1@dummy.test");
    for (const p of ["update-user", "update-session", "change-email", "change-password", "set-password", "delete-user", "verify-password", "link-social", "unlink-account", "sign-in/social", "sign-up/email", "send-verification-email", "get-access-token", "refresh-token", "Update-User", "update-user/", "%75pdate-user"])
      expect({ p, status: (await send(agent, "post", `/api/auth/${p}`, { password: "dummy-passwort" })).status }).toEqual({ p, status: 404 });
    for (const p of ["list-sessions", "list-accounts", "account-info", "ok", "error"]) expect({ p, status: (await agent.get(`/api/auth/${p}`)).status }).toEqual({ p, status: 404 });
    expect((await agent.get("/api/auth/get-session").expect(200)).body.user.email).toBe("eltern1@dummy.test");
    // Link aus der Mail: ungültiges Token leitet auf die App zurück, statt 404 zu liefern.
    await agent.get(`/api/auth/reset-password/falsch?callbackURL=${encodeURIComponent(`${ORIGIN}/reset`)}`).expect(302);
    await send(agent, "post", "/api/auth/sign-out", {}).expect(200);
  });

  it("„Passwort vergessen“ wartet nicht auf den Mailserver (sonst verrät die Dauer, ob es das Konto gibt)", async () => {
    let started = 0;
    const slow = createAuth(db, loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any), () => { started++; return new Promise(() => {}); }, officeProviders());
    const done = slow.api.requestPasswordReset({ body: { email: "eltern1@dummy.test" } }).then(() => "fertig");
    expect(await Promise.race([done, new Promise((r) => setTimeout(() => r("wartet"), 2000))])).toBe("fertig");
    expect(started).toBe(1);
  });
});
