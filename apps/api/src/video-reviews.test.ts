import "reflect-metadata";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, TransactionRollbackError } from "drizzle-orm";
import { CONSENT_TEXT_VERSIONS } from "@openhockey/shared";
import { actionHolderIds, createDb, runMigrations, schema as s, seedDummy, teamPlayersAt } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { applyErasures } from "./erasures-apply";
import { buildMail } from "./notifications";
import { anonymizePlayer } from "./privacy.controller";
import { buildPush } from "./push";
import { setupApp } from "./setup";
import { openVideoReviews, reviewEndedConsents, type OpenedReviews } from "./video-reviews";

/** #49 (Entscheidung 26.12.): Widerruf für ein Kind, das beim Dreh unter 14 war. Der Trainerstab entscheidet je Video, mit Frist. */
const DB = "openhockey_video_reviews_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DIR = mkdtempSync(path.join(tmpdir(), "oh-reviews-"));
const DAY = 24 * 3600_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const iso = (d: Date) => d.toISOString().slice(0, 10);
type Agent = ReturnType<typeof request.agent>;
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let ids: Awaited<ReturnType<typeof seedDummy>>;
let coach: Agent, manager: Agent, parent: Agent;
let ben: string;
let parentId: string;

const send = (agent: Agent, method: "post" | "put" | "delete", url: string, body?: object) => {
  const r = agent[method](url).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const addVideo = async (title: string, over: Partial<typeof s.videos.$inferInsert> = {}) => {
  const id = crypto.randomUUID();
  await db.insert(s.videos).values({ id, clubId: ids.clubId, teamId: ids.u11, title, bytes: 10, storageKey: id, status: "ready", durationMs: 10_000, deleteAfter: iso(daysAgo(-100)), createdAt: daysAgo(5), ...over });
  return id;
};
const grant = () => send(parent, "put", `/me/video-consents/${ben}`, { textVersion: CONSENT_TEXT_VERSIONS.video }).expect(200);
const revoke = () => send(parent, "delete", `/me/video-consents/${ben}`).expect(200);
const expire = () => db.update(s.videoReviews).set({ dueAt: daysAgo(1) });
const row = async (agent: Agent, id: string) => (await agent.get(`/teams/${ids.u11}/videos`).expect(200)).body.videos.find((v: { id: string }) => v.id === id);

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", VIDEO_DIR: DIR }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "video", enabled: true }).onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled: true } });
  ben = (await db.select().from(s.players).where(and(eq(s.players.firstName, "Ben"), eq(s.players.clubId, ids.clubId))))[0]!.id;
  parentId = (await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test")))[0]!.id;
  // Außer Ben sind alle 15, damit nur seine Einwilligung zählt; Ben ist 11 und seit zwei Monaten im Team.
  const team = await teamPlayersAt(db, ids.u11, new Date());
  await db.update(s.players).set({ birthDate: iso(daysAgo(15.5 * 365)) }).where(inArray(s.players.id, team.map((p) => p.id)));
  await db.update(s.players).set({ birthDate: iso(daysAgo(11.5 * 365)) }).where(eq(s.players.id, ben));
  await db.update(s.teamMemberships).set({ validFrom: daysAgo(60) }).where(eq(s.teamMemberships.playerId, ben));
  [coach, manager, parent] = [await login("trainer@dummy.test"), await login("manager@dummy.test"), await login("eltern1@dummy.test")];
}, 60_000);
afterAll(async () => { await app?.close(); rmSync(DIR, { recursive: true, force: true }); });
beforeEach(async () => {
  await db.delete(s.videoShares); await db.delete(s.videos); await db.delete(s.notifications);
  await db.delete(s.consents).where(eq(s.consents.purpose, "video"));
  await grant();
});

describe("Widerruf unter 14: Trainerstab entscheidet je Video", () => {
  it("prüft nur Videos, in denen das Kind sein kann, und sagt es denen, die Videos verwalten", async () => {
    const mine = await addVideo("Heimspiel");
    await addVideo("Vor seiner Zeit", { createdAt: daysAgo(90) });
    await addVideo("Anderes Team", { teamId: ids.u13 });
    await addVideo("Frist abgelaufen", { deleteAfter: iso(daysAgo(2)) });
    await revoke();
    expect((await db.select().from(s.videoReviews)).map((r) => r.videoId)).toEqual([mine]);
    const seen = await row(coach, mine);
    expect(seen).toMatchObject({ locked: false, reviews: [{ playerId: ben, name: expect.stringContaining("Ben") }] });
    expect(Math.round((new Date(seen.reviews[0].dueAt).getTime() - Date.now()) / DAY)).toBe(14);
    // Der Teammanager sieht Videos, entscheidet aber nicht: kein Name.
    expect(await row(manager, mine)).toMatchObject({ locked: false });
    expect(await row(manager, mine)).not.toHaveProperty("reviews");
    expect((await manager.get(`/videos/${mine}`).expect(200)).body).not.toHaveProperty("reviews");
    // Hinweis: Mail mit Vorname und Frist, auf dem Sperrbildschirm kein Kindername.
    const notes = await db.select({ kind: s.notifications.kind, email: s.users.email, payload: s.notifications.payload }).from(s.notifications).innerJoin(s.users, eq(s.users.id, s.notifications.userId)).where(eq(s.notifications.kind, "video_review"));
    expect(notes.map((n) => n.email)).toContain("trainer@dummy.test");
    expect(notes.map((n) => n.email)).not.toContain("manager@dummy.test");
    const p = notes[0]!.payload as Parameters<typeof buildMail>[1];
    const mail = buildMail("video_review", p, { name: "T", email: "t@dummy.test" }, "https://verein.test", ids.clubId);
    expect(mail.text).toMatch(/für Ben liegt nicht mehr vor\. Bitte ein Video von U11 A prüfen/);
    expect(mail.text).toContain(`https://verein.test/video?team=${ids.u11}&club=${ids.clubId}`);
    expect(buildMail("video_review", p, { name: "T", email: "t@dummy.test", locale: "en" }, "https://verein.test").text).toContain("Please review one video of U11 A");
    const push = buildPush("video_review", p as Parameters<typeof buildPush>[1], ids.clubId);
    expect(JSON.stringify(push)).not.toContain("Ben");
    expect(push.url).toBe(`/video?team=${ids.u11}&club=${ids.clubId}`);
  });

  it("es zählt das Alter beim Dreh: mit 14 gefilmt gibt es nichts zu prüfen, mit 13 gefilmt schon", async () => {
    const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    const [g] = await db.insert(s.games).values({ clubId: ids.clubId, eventId: ev!.id, teamId: ids.u11, opponent: "Gegner", startsAt: daysAgo(30) }).returning();
    const birthday = new Date(); birthday.setUTCFullYear(birthday.getUTCFullYear() - 14); birthday.setUTCDate(birthday.getUTCDate() - 10);
    await db.update(s.players).set({ birthDate: iso(birthday) }).where(eq(s.players.id, ben));
    const at13 = await addVideo("Spiel vor dem Geburtstag", { gameId: g!.id });
    await addVideo("Nach dem Geburtstag");
    await revoke();
    expect((await db.select().from(s.videoReviews)).map((r) => r.videoId)).toEqual([at13]);
    await db.update(s.players).set({ birthDate: iso(daysAgo(11.5 * 365)) }).where(eq(s.players.id, ben));
    await db.delete(s.videos); await db.delete(s.games).where(eq(s.games.id, g!.id));
  });

  it("der Tag der Aufnahme bleibt, auch wenn das Spiel danach gelöscht wird", async () => {
    const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    const played = daysAgo(30);
    const [g] = await db.insert(s.games).values({ clubId: ids.clubId, eventId: ev!.id, teamId: ids.u11, opponent: "Gegner", startsAt: played }).returning();
    const { id } = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Heimspiel", bytes: 5, gameId: g!.id }).expect(201)).body;
    await db.delete(s.games).where(eq(s.games.id, g!.id));
    const birthday = new Date(); birthday.setUTCFullYear(birthday.getUTCFullYear() - 14); birthday.setUTCDate(birthday.getUTCDate() - 10);
    await db.update(s.players).set({ birthDate: iso(birthday) }).where(eq(s.players.id, ben));
    await revoke();
    expect((await db.select().from(s.videoReviews)).map((r) => r.videoId)).toEqual([id]);
    await db.update(s.players).set({ birthDate: iso(daysAgo(11.5 * 365)) }).where(eq(s.players.id, ben));
  });

  it("ohne Entscheidung gesperrt: niemand außer dem entscheidenden Trainerstab sieht Video, Clip und Freigaben", async () => {
    const id = await addVideo("Heimspiel");
    const [clip] = await db.insert(s.videoClips).values({ videoId: id, clubId: ids.clubId, title: "Tor", startMs: 0, endMs: 2000 }).returning();
    const [list] = await db.insert(s.videoPlaylists).values({ clubId: ids.clubId, teamId: ids.u11, title: "Tore" }).returning();
    await db.insert(s.videoPlaylistItems).values({ playlistId: list!.id, clipId: clip!.id, clubId: ids.clubId, sort: 0 });
    for (const x of [{ objectType: "video", objectId: id }, { objectType: "clip", objectId: clip!.id }, { objectType: "playlist", objectId: list!.id }]) await send(coach, "post", "/video-shares", { ...x, targetType: "team", targetId: ids.u11 }).expect(201);
    await revoke();
    // Bis zur Frist bleibt alles nutzbar.
    const linkOf = async (agent: Agent) => (await send(agent, "post", `/videos/${id}/play`, {}).expect(200)).body.src.replace(/^\/api/, "") as string;
    const dir = path.join(DIR, "hls", id);
    mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "master.m3u8"), "#EXTM3U\n");
    const [parentLink, coachLink] = [await linkOf(parent), await linkOf(coach)];
    await parent.get(parentLink).expect(200);
    expect((await parent.get("/me/videos").expect(200)).body).toMatchObject({ videos: [{ id }], clips: [{ id: clip!.id }] });
    await expire();
    // Ein vorher ausgestellter Link endet mit der Sperre, der des entscheidenden Trainerstabs nicht.
    await parent.get(parentLink).expect(404);
    await coach.get(coachLink).expect(200);
    for (const agent of [parent, manager]) {
      await agent.get(`/videos/${id}`).expect(404);
      await send(agent, "post", `/videos/${id}/play`, {}).expect(404);
      await send(agent, "post", `/videos/${id}/play`, { clipId: clip!.id }).expect(404);
      await agent.get(`/video-clips/${clip!.id}`).expect(404);
      expect((await agent.get(`/video-playlists/${list!.id}`).expect(200)).body.items).toEqual([]);
    }
    await manager.get(`/videos/${id}/analysis`).expect(404);
    expect((await parent.get("/me/videos").expect(200)).body).toMatchObject({ videos: [], clips: [] });
    expect(await row(manager, id)).toMatchObject({ locked: true });
    await send(coach, "post", "/video-shares", { objectType: "video", objectId: id, targetType: "player", targetId: ben }).expect(409);
    // Der Trainer sieht es weiter, sonst könnte er nicht entscheiden.
    expect((await coach.get(`/videos/${id}`).expect(200)).body).toMatchObject({ locked: true, reviews: [{ playerId: ben }] });
    await send(coach, "post", `/videos/${id}/play`, {}).expect(200);
    await send(manager, "put", `/videos/${id}/reviews/${ben}`).expect(404);
    await send(parent, "put", `/videos/${id}/reviews/${ben}`).expect(404);
    await send(coach, "put", `/videos/${id}/reviews/${ben}`).expect(200);
    await send(coach, "put", `/videos/${id}/reviews/${ben}`).expect(404); // schon entschieden
    await send(parent, "post", `/videos/${id}/play`, {}).expect(200);
    expect((await db.select().from(s.videoReviews))[0]).toMatchObject({ decidedAt: expect.any(Date), decidedBy: expect.any(String) });
    // Ein weiterer Widerruf stellt eine entschiedene Frage nicht neu.
    await grant(); await revoke();
    expect(await row(coach, id)).toMatchObject({ locked: false, reviews: [] });
  });

  it("neue Einwilligung hebt Prüfung und Sperre auf; wiederholter Widerruf ohne Einwilligung ändert die Frist nicht", async () => {
    const id = await addVideo("Heimspiel");
    await revoke();
    await expire();
    await revoke();
    expect(await row(coach, id)).toMatchObject({ locked: true });
    expect(await db.select().from(s.notifications).where(and(eq(s.notifications.kind, "video_review"), eq(s.notifications.channel, "email")))).toHaveLength(new Set((await db.select().from(s.notifications).where(eq(s.notifications.kind, "video_review"))).map((n) => n.userId)).size);
    await grant();
    expect(await row(coach, id)).toMatchObject({ locked: false, reviews: [] });
  });

  it("geschnittene Fassung: ohne die Einwilligung dieses Kindes, mit Spiel und Löschfrist des alten Videos", async () => {
    const deleteAfter = iso(daysAgo(-40));
    const id = await addVideo("Heimspiel", { deleteAfter });
    const cut = { title: "Heimspiel, geschnitten", bytes: 5, replaces: { videoId: id, cutOut: [ben] } };
    await send(coach, "post", `/teams/${ids.u11}/videos`, cut).expect(409); // nichts zu prüfen
    await revoke();
    await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Neues Spiel", bytes: 5 }).expect(400);
    await send(coach, "post", `/teams/${ids.u13}/videos`, cut).expect(404);
    // Kam ein weiterer Widerruf dazu, den die Person nicht gesehen hat, gilt ihre Bestätigung nicht für dieses Kind.
    const late = (await teamPlayersAt(db, ids.u11, new Date())).find((p) => p.id !== ben)!;
    await db.insert(s.videoReviews).values({ videoId: id, clubId: ids.clubId, playerId: late.id, dueAt: daysAgo(-14) });
    await send(coach, "post", `/teams/${ids.u11}/videos`, cut).expect(409);
    await db.delete(s.videoReviews).where(eq(s.videoReviews.playerId, late.id));
    // Fehlt sie bei einem weiteren Kind, um das es hier nicht ging, bleibt es beim Nein.
    const mia = (await teamPlayersAt(db, ids.u11, new Date())).find((p) => p.id !== ben)!;
    await db.update(s.players).set({ birthDate: iso(daysAgo(11 * 365)) }).where(eq(s.players.id, mia.id));
    expect((await send(coach, "post", `/teams/${ids.u11}/videos`, cut).expect(400)).body.details).toEqual([`${mia.firstName} ${mia.lastName}`]);
    await db.update(s.players).set({ birthDate: iso(daysAgo(15.5 * 365)) }).where(eq(s.players.id, mia.id));
    const made = (await send(coach, "post", `/teams/${ids.u11}/videos`, cut).expect(201)).body;
    expect(made.deleteAfter).toBe(deleteAfter);
    // Ein weiterer Widerruf trifft auch die geschnittene Fassung: Es zählt der Tag der ursprünglichen Aufnahme, nicht der ihres Hochladens.
    await db.update(s.players).set({ birthDate: iso(daysAgo(11 * 365)) }).where(eq(s.players.id, mia.id));
    await db.update(s.teamMemberships).set({ validFrom: daysAgo(60), validTo: daysAgo(2) }).where(eq(s.teamMemberships.playerId, mia.id));
    await db.transaction((tx) => openVideoReviews(tx, ids.clubId, mia.id, new Date()));
    expect((await db.select().from(s.videoReviews).where(eq(s.videoReviews.playerId, mia.id))).map((r) => r.videoId).sort()).toEqual([id, made.id].sort());
    await db.delete(s.videoReviews).where(eq(s.videoReviews.playerId, mia.id));
    await expire();
    expect(await row(coach, made.id)).toMatchObject({ locked: false, reviews: [] });
    expect(await row(coach, id)).toMatchObject({ locked: true });
  });

  it("stündlicher Lauf: beendete Verknüpfung und ältere Widerrufe öffnen dieselbe Prüfung, genau einmal", async () => {
    const id = await addVideo("Heimspiel");
    const run = () => reviewEndedConsents(db, new Date(), { pushEnabled: false });
    const mails = () => db.select().from(s.notifications).where(eq(s.notifications.kind, "video_review"));
    await run();
    expect(await db.select().from(s.videoReviews)).toHaveLength(0);
    const link = and(eq(s.parentPlayerLinks.playerId, ben), eq(s.parentPlayerLinks.parentUserId, parentId));
    await db.update(s.parentPlayerLinks).set({ validTo: daysAgo(1) }).where(link);
    await run();
    await db.update(s.parentPlayerLinks).set({ validTo: null }).where(link);
    expect((await db.select().from(s.videoReviews)).map((r) => r.videoId)).toEqual([id]);
    const n = (await mails()).length;
    expect(n).toBeGreaterThan(0);
    await db.delete(s.videoReviews);
    await db.update(s.consents).set({ revokedAt: daysAgo(3) }).where(eq(s.consents.purpose, "video")); // Widerruf vor dem Update
    await run(); await run();
    expect(await db.select().from(s.videoReviews)).toHaveLength(1);
    expect(await mails()).toHaveLength(2 * n);
  });

  it("stündlicher Lauf: die Zustimmung des Kindes ersetzt die der Eltern nicht; ein neues Konto allein öffnet nichts", async () => {
    await addVideo("Heimspiel");
    const childUser = (await db.select().from(s.users).where(eq(s.users.email, "manager@dummy.test")))[0]!.id;
    await db.update(s.players).set({ userId: childUser }).where(eq(s.players.id, ben));
    const run = () => reviewEndedConsents(db, new Date(), { pushEnabled: false });
    await run();
    expect(await db.select().from(s.videoReviews)).toHaveLength(0);
    await db.insert(s.consents).values({ playerId: ben, guardianUserId: childUser, purpose: "video", textVersion: 1, grantedAt: new Date() });
    await db.update(s.consents).set({ revokedAt: new Date() }).where(and(eq(s.consents.purpose, "video"), eq(s.consents.guardianUserId, parentId)));
    await run();
    expect(await db.select().from(s.videoReviews)).toHaveLength(1);
    await db.update(s.players).set({ userId: null }).where(eq(s.players.id, ben));
  });

  it("stündlicher Lauf: eine geschnittene Fassung betrifft nur, wer bei der Aufnahme im Team war", async () => {
    await addVideo("Geschnitten", { originalCreatedAt: daysAgo(70), createdAt: daysAgo(1) }); // Ben ist seit 60 Tagen im Team
    await revoke();
    await reviewEndedConsents(db, new Date(), { pushEnabled: false });
    expect(await db.select().from(s.videoReviews)).toHaveLength(0);
  });

  it("Video-Modul aus: keine Prüfung im stündlichen Lauf; beim Einschalten beginnt die Frist neu, mit Hinweis", async () => {
    const first = await addVideo("Heimspiel");
    const admin = await login("admin@dummy.test");
    const mails = async () => (await db.select().from(s.notifications).where(eq(s.notifications.kind, "video_review"))).length;
    const locked = await addVideo("Schon gesperrt");
    await revoke();
    await db.delete(s.notifications);
    await send(admin, "put", "/club/modules/video", { enabled: false }).expect(200);
    const second = await addVideo("Zweites Spiel");
    await reviewEndedConsents(db, new Date(), { pushEnabled: false });
    expect(await db.select().from(s.videoReviews).where(eq(s.videoReviews.videoId, second))).toHaveLength(0);
    expect(await mails()).toBe(0);
    // Während der Pause abgelaufen: Die Frist beginnt neu. Vorher schon gesperrt: Aus- und Einschalten hebt die Sperre nicht auf.
    await db.update(s.clubModules).set({ changedAt: daysAgo(20) }).where(and(eq(s.clubModules.clubId, ids.clubId), eq(s.clubModules.moduleId, "video")));
    await db.update(s.videoReviews).set({ dueAt: daysAgo(6) }).where(eq(s.videoReviews.videoId, first));
    await db.update(s.videoReviews).set({ dueAt: daysAgo(21) }).where(eq(s.videoReviews.videoId, locked));
    await send(admin, "put", "/club/modules/video", { enabled: false }).expect(200); // noch einmal aus: Der Beginn der Pause bleibt
    await send(admin, "put", "/club/modules/video", { enabled: true }).expect(200);
    const due = new Map((await db.select().from(s.videoReviews)).map((r) => [r.videoId, r.dueAt.getTime()]));
    expect(due.get(first)).toBeGreaterThan(Date.now() + 13 * DAY);
    expect(due.get(locked)).toBeLessThan(Date.now());
    const n = await mails();
    expect(n).toBeGreaterThan(0);
    await send(admin, "put", "/club/modules/video", { enabled: true }).expect(200); // schon an: kein zweiter Hinweis
    expect(await mails()).toBe(n);
  });

  it("gesammelt anonymisieren: ein Hinweis je Team, nicht je Kind", async () => {
    await addVideo("Heimspiel");
    const other = (await teamPlayersAt(db, ids.u11, new Date())).find((p) => p.id !== ben)!;
    await db.transaction(async (tx) => {
      await tx.update(s.players).set({ birthDate: iso(daysAgo(11 * 365)) }).where(eq(s.players.id, other.id));
      const all: OpenedReviews = new Map();
      for (const id of [ben, other.id]) await anonymizePlayer(tx, id, null, new Date(), all);
      expect(await tx.select().from(s.videoReviews)).toHaveLength(2);
      expect(await tx.select().from(s.notifications).where(eq(s.notifications.kind, "video_review"))).toHaveLength(0);
      expect([...all].map(([team, videos]) => [team, videos.size])).toEqual([[ids.u11, 1]]);
      tx.rollback();
    }).catch((e) => { if (!(e instanceof TransactionRollbackError)) throw e; });
  });

  it("Hinweis auch an eine Gruppe mit dem Recht; ohne jemanden, der Videos verwaltet, an die Admins", async () => {
    await addVideo("Heimspiel");
    const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Videogruppe" }).returning();
    const user = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
    await db.insert(s.groupGrants).values({ groupId: g!.id, action: "video:manage" });
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: await user("manager@dummy.test") });
    expect((await actionHolderIds(db, ids.clubId, ids.u11, "video:manage")).sort()).toEqual([await user("trainer@dummy.test"), await user("manager@dummy.test")].sort());
    await db.delete(s.groups).where(eq(s.groups.id, g!.id));
    const staff = await db.delete(s.staffAssignments).where(eq(s.staffAssignments.teamId, ids.u11)).returning();
    await revoke();
    await db.insert(s.staffAssignments).values(staff);
    const [n] = await db.select({ email: s.users.email, payload: s.notifications.payload }).from(s.notifications).innerJoin(s.users, eq(s.users.id, s.notifications.userId)).where(eq(s.notifications.kind, "video_review"));
    expect(n!.email).toBe("admin@dummy.test");
    expect(buildMail("video_review", n!.payload as Parameters<typeof buildMail>[1], { name: "A", email: n!.email }, "https://verein.test").text).toContain("Bitte dort einen Trainer eintragen");
  });

  it("Anonymisieren öffnet die Prüfung ebenfalls, ohne den Namen des Kindes", async () => {
    const id = await addVideo("Heimspiel");
    await db.transaction(async (tx) => {
      await anonymizePlayer(tx, ben, null);
      expect(await tx.select().from(s.videoReviews)).toMatchObject([{ videoId: id, playerId: ben, decidedAt: null }]);
      const notes = await tx.select().from(s.notifications).where(eq(s.notifications.kind, "video_review"));
      expect(notes.length).toBeGreaterThan(0);
      expect(JSON.stringify(notes)).not.toContain("Ben");
      tx.rollback();
    }).catch((e) => { if (!(e instanceof TransactionRollbackError)) throw e; });
  });

  it("nach dem Einspielen einer Sicherung läuft die Frist ab dem Widerruf", async () => {
    const id = await addVideo("Heimspiel");
    const [c] = await db.select().from(s.consents).where(and(eq(s.consents.purpose, "video"), eq(s.consents.guardianUserId, parentId)));
    const at = daysAgo(3);
    const lines = [{ type: "begin" }, { type: "consent", id: c!.id, at }, { type: "end" }].map((x) => JSON.stringify(x)).join("\n");
    await applyErasures(db, lines);
    const [r] = await db.select().from(s.videoReviews).where(eq(s.videoReviews.videoId, id));
    expect(r!.dueAt.getTime() - at.getTime()).toBe(14 * DAY);
  });
});
