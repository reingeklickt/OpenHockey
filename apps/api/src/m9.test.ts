import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_m9_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app.close());

describe("M9 Vereinsfarbe", () => {
  it("Standard: keine eigene Farbe, /me liefert die Werte aus DESIGN.md", async () => {
    const eltern = await login("eltern@dummy.test");
    const me = (await eltern.get("/me").expect(200)).body;
    expect(me.club.tint).toEqual({ tint: "#0B5CAD", onTint: "#FFFFFF", tintText: "#0B5CAD", tintTextDark: "#6AA8EC" });
    expect((await eltern.get("/club/appearance").expect(200)).body).toMatchObject({ color: null, canEdit: false });
  });

  it("nur Admins ändern die Farbe, ungültige Werte gibt es nicht", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", "/club/appearance", { color: "#AA0000" }).expect(403);
    const kader = await login("kader@dummy.test");
    await send(kader, "put", "/club/appearance", { color: "#AA0000" }).expect(403);
    const admin = await login("admin@dummy.test");
    for (const bad of ["red", "#fff", "#12345G", "#AA0000;x:y", "", 5]) await send(admin, "put", "/club/appearance", { color: bad }).expect(400);
    await send(admin, "put", "/club/appearance", { color: "#AA0000", extra: 1 }).expect(400);
    const [cs] = await db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, ids.clubId));
    expect(cs?.color ?? null).toBeNull();
  });

  it("Admin setzt Hellgelb: dunkle Schrift auf der Fläche, Text abgedunkelt, wirkt sofort für alle im Verein", async () => {
    const admin = await login("admin@dummy.test");
    const r = (await send(admin, "put", "/club/appearance", { color: "#ffee00" }).expect(200)).body;
    expect(r.color).toBe("#FFEE00");
    expect(r.tint.onTint).toBe("#111418");
    expect(r.tint.tintText).not.toBe("#FFEE00");
    const eltern = await login("eltern@dummy.test");
    expect((await eltern.get("/me").expect(200)).body.club.tint.tint).toBe("#FFEE00");
    // anderer Verein bleibt bei der Standardfarbe
    const fremd = await login("admin@fremd.test");
    expect((await fremd.get("/me").expect(200)).body.club.tint.tint).toBe("#0B5CAD");
    // Zurücksetzen
    expect((await send(admin, "put", "/club/appearance", { color: null }).expect(200)).body.tint.tint).toBe("#0B5CAD");
    const log = await db.select().from(s.auditLog).where(eq(s.auditLog.clubId, ids.clubId));
    expect(log.some((l: any) => JSON.stringify(l).includes("appearance"))).toBe(true);
  });
});

describe("M9 Zusage zurücknehmen (Rückgängig)", () => {
  it("Elternteil nimmt die erste Antwort zurück, das Kind steht wieder auf Offen; fremde Kinder und andere Rollen nicht", async () => {
    const [ev] = await db.insert(s.events).values({
      teamId: ids.u11, type: "training", startsAt: new Date(Date.now() + 5 * 86_400_000), endsAt: new Date(Date.now() + 5 * 86_400_000 + 5_400_000), location: "Undo-Halle",
    }).returning();
    const eltern = await login("eltern@dummy.test");
    const evs = (await eltern.get("/me/events").expect(200)).body as any[];
    const anna = evs.find((e) => e.id === ev!.id).players[0].playerId as string;
    await send(eltern, "put", `/events/${ev!.id}/rsvp?player=${anna}`, { status: "yes" }).expect(200);
    await send(eltern, "delete", `/events/${ev!.id}/rsvp?player=${anna}`).expect(200);
    const after = (await eltern.get("/me/events").expect(200)).body.find((e: any) => e.id === ev!.id);
    expect(after.players[0].status).toBe("open");
    // anderes Elternteil darf Annas Antwort nicht löschen
    await send(eltern, "put", `/events/${ev!.id}/rsvp?player=${anna}`, { status: "no" }).expect(200);
    const fremd = await login("eltern1@dummy.test");
    await send(fremd, "delete", `/events/${ev!.id}/rsvp?player=${anna}`).expect(403);
    const other = await login("admin@fremd.test");
    await send(other, "delete", `/events/${ev!.id}/rsvp?player=${anna}`).expect(404);
    const [row] = await db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev!.id));
    expect(row?.status).toBe("no");
    // abgesagter Termin: nichts mehr ändern
    await db.update(s.events).set({ status: "cancelled" }).where(eq(s.events.id, ev!.id));
    await send(eltern, "delete", `/events/${ev!.id}/rsvp?player=${anna}`).expect(409);
  });
});
