import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy, teamPlayersAt } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { runRetention as retention } from "./retention";
import { fileVideoStorage } from "./video-storage";
import { processNextVideo } from "./video-worker";

const DB = "openhockey_v090k_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DIR = mkdtempSync(path.join(tmpdir(), "oh-video-"));
const TOOLS = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };
const storage = fileVideoStorage(DIR);
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let sample: Buffer;
let gameId: string;

const send = (agent: any, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
const meta = (id: string) => `videoId ${Buffer.from(id).toString("base64")},filename ${Buffer.from("spiel.mp4").toString("base64")}`;
const tus = (agent: any, method: "post" | "patch" | "head", url: string) => agent[method](url).set("Origin", ORIGIN).set("Tus-Resumable", "1.0.0");

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  // 14 Sekunden Testbild mit Ton (klein), wie es ein Handy liefert.
  const file = path.join(DIR, "sample.mp4");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=14", "-f", "lavfi", "-i", "sine=frequency=440:duration=14",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);
  sample = readFileSync(file);
  rmSync(file);
  // Spiel am Spieltag der U11 mit einem Tor (Ben trifft) im 2. Drittel nach 90 Sekunden.
  const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
  const [g] = await db.insert(s.games).values({ clubId: ids.clubId, eventId: ev!.id, teamId: ids.u11, opponent: "Gegner" }).returning();
  gameId = g!.id;
  const eid = crypto.randomUUID();
  await db.insert(s.gameEvents).values({ id: eid, clubId: ids.clubId, gameId, type: "goal", side: "for", period: 2, clockSec: 90, seq: 1, shotResult: "goal" });
  await db.insert(s.gameEventPlayers).values({ eventId: eid, clubId: ids.clubId, playerId: await playerId("Ben"), role: "scorer" });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", VIDEO_DIR: DIR } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
}, 60_000);
afterAll(async () => { await app?.close(); rmSync(DIR, { recursive: true, force: true }); });

describe("v0.9.0 Teil K: Video hochladen und umwandeln", () => {
  let videoId: string;
  let ben: string;

  it("Modul aus = 404; Kontingent wird beim Anlegen geprüft; nur video:manage legt an", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/videos`).expect(404);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/video", { enabled: true }).expect(200);
    // Rechtsprüfung 21.12.: Spieler unter 14 nur mit Einwilligung aller; die Meldung nennt, bei wem sie fehlt.
    const young = await teamPlayersAt(db, ids.u11, new Date());
    const refused = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Heimspiel", gameId, bytes: sample.length }).expect(400)).body;
    expect(refused.message).toContain("unter 14 Jahren");
    expect(refused.details).toEqual(expect.arrayContaining([expect.stringContaining("Ben")]));
    expect(await db.select().from(s.videos)).toHaveLength(0);
    // Rechtsprüfung 26.12.: Es zählt das Alter am Spieltag, auch wenn der Spieler beim Hochladen 14 ist oder das Team verlassen hat.
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600_000);
    const birthday = new Date(); birthday.setUTCFullYear(birthday.getUTCFullYear() - 14); birthday.setUTCDate(birthday.getUTCDate() - 3);
    const old = new Date(Date.UTC(new Date().getUTCFullYear() - 15, 0, 1));
    const benId = await playerId("Ben");
    await db.update(s.players).set({ birthDate: iso(old) }).where(inArray(s.players.id, young.map((p) => p.id)));
    await db.update(s.players).set({ birthDate: iso(birthday) }).where(eq(s.players.id, benId));
    await db.update(s.teamMemberships).set({ validFrom: daysAgo(60), validTo: daysAgo(1) }).where(and(eq(s.teamMemberships.playerId, benId), eq(s.teamMemberships.teamId, ids.u11)));
    await db.update(s.games).set({ startsAt: daysAgo(10) }).where(eq(s.games.id, gameId));
    const late = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Heimspiel", gameId, bytes: sample.length }).expect(400)).body;
    expect(late.details).toEqual([expect.stringContaining("Ben")]);
    await db.update(s.teamMemberships).set({ validTo: null }).where(and(eq(s.teamMemberships.playerId, benId), eq(s.teamMemberships.teamId, ids.u11)));
    await db.update(s.games).set({ startsAt: null }).where(eq(s.games.id, gameId));
    // Für die übrigen Fälle sind die Spieler der U11 hier 15 (Einwilligung nur für Markieren und persönliches Teilen).
    const fifteen = new Date(Date.UTC(new Date().getUTCFullYear() - 15, 0, 1)).toISOString().slice(0, 10);
    await db.update(s.players).set({ birthDate: fifteen }).where(inArray(s.players.id, young.map((p) => p.id)));
    await send(admin, "put", "/video-settings", { quotaGb: 1, retentionMonths: 12 }).expect(200);
    await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Zu groß", bytes: 2 * 1024 ** 3 }).expect(409);
    await send(admin, "put", "/video-settings", { quotaGb: 50, retentionMonths: 12 }).expect(200);
    await send(await login("manager@dummy.test"), "post", `/teams/${ids.u11}/videos`, { title: "x", bytes: 10 }).expect(404);
    await send(await login("eltern1@dummy.test"), "post", `/teams/${ids.u11}/videos`, { title: "x", bytes: 10 }).expect(404);
    await admin.get(`/teams/${ids.u11}/videos`).expect(404);
    const r = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Heimspiel", gameId, bytes: sample.length }).expect(201)).body;
    expect(r.uploadUrl).toBe("/api/video-uploads");
    videoId = r.id;
    const list = (await (await login("manager@dummy.test")).get(`/teams/${ids.u11}/videos`).expect(200)).body;
    expect(list.canManage).toBe(false);
    expect(list.videos[0]).toEqual(expect.objectContaining({ id: videoId, status: "uploading" }));
  });

  it("tus: fremde Personen und falsche Größe abgewiesen, Upload in zwei Teilen fortsetzbar", async () => {
    const parent = await login("eltern1@dummy.test");
    await tus(parent, "post", "/video-uploads").set("Upload-Length", String(sample.length)).set("Upload-Metadata", meta(videoId)).expect(404);
    const coach = await login("trainer@dummy.test");
    await tus(coach, "post", "/video-uploads").set("Upload-Length", String(sample.length + 1)).set("Upload-Metadata", meta(videoId)).expect(400);
    const created = await tus(coach, "post", "/video-uploads").set("Upload-Length", String(sample.length)).set("Upload-Metadata", meta(videoId)).expect(201);
    expect(created.headers.location).toBe(`/api/video-uploads/${videoId}`);
    const url = created.headers.location.replace(/^\/api/, "");
    const half = Math.floor(sample.length / 2);
    await tus(coach, "patch", url).set("Content-Type", "application/offset+octet-stream").set("Upload-Offset", "0").send(sample.subarray(0, half)).expect(204);
    await tus(parent, "head", url).expect(404);
    const head = await tus(coach, "head", url).expect(200);
    expect(head.headers["upload-offset"]).toBe(String(half));
    await tus(coach, "patch", url).set("Content-Type", "application/offset+octet-stream").set("Upload-Offset", String(half)).send(sample.subarray(half)).expect(204);
    const [v] = await db.select().from(s.videos).where(eq(s.videos.id, videoId));
    expect(v!.status).toBe("queued");
    await tus(coach, "post", "/video-uploads").set("Upload-Length", String(sample.length)).set("Upload-Metadata", meta(videoId)).expect(409);
    await request(app.getHttpServer()).delete(url).set("Tus-Resumable", "1.0.0").expect(405);
  });

  it("Video-Dienst wandelt in HLS (720p, 360p, Vorschaubild) und löscht das Original", async () => {
    expect(await processNextVideo(db, storage, TOOLS)).toBe(videoId);
    const [v] = await db.select().from(s.videos).where(eq(s.videos.id, videoId));
    expect(v!.status).toBe("ready");
    expect(Math.abs(v!.durationMs! - 14_000)).toBeLessThan(500);
    expect(existsSync(storage.uploadPath(videoId))).toBe(false);
    for (const f of ["master.m3u8", "poster.jpg", "720p/index.m3u8", "360p/index.m3u8", "720p/seg_00000.ts"]) expect(existsSync(path.join(storage.hlsDir(videoId), f)), f).toBe(true);
    expect(await processNextVideo(db, storage, TOOLS)).toBeNull();
  }, 120_000);

  it("kaputte Datei: nach den Versuchen „failed“ mit Meldung ohne Pfad", async () => {
    const coach = await login("trainer@dummy.test");
    const id = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Kaputt", bytes: 20 }).expect(201)).body.id;
    const c = await tus(coach, "post", "/video-uploads").set("Upload-Length", "20").set("Upload-Metadata", meta(id)).expect(201);
    await tus(coach, "patch", c.headers.location.replace(/^\/api/, "")).set("Content-Type", "application/offset+octet-stream").set("Upload-Offset", "0").send(Buffer.from("das ist kein video!!")).expect(204);
    await processNextVideo(db, storage, TOOLS);
    const [v] = await db.select().from(s.videos).where(eq(s.videos.id, id));
    expect(v!.status).toBe("failed");
    expect(v!.error).toBe("Kein unterstütztes Videoformat");
    await send(coach, "delete", `/videos/${id}`).expect(200);
  });

  it("Abspielen nur mit signiertem Link; feste Dateinamen, kein Pfad aus der Anfrage", async () => {
    const coach = await login("trainer@dummy.test");
    const p = (await send(coach, "post", `/videos/${videoId}/play`, {}).expect(200)).body;
    const base = p.src.replace(/^\/api/, "").replace(/master\.m3u8$/, "");
    const anon = request(app.getHttpServer());
    const master = await anon.get(`${base}master.m3u8`).expect(200);
    expect(master.headers["content-type"]).toContain("mpegurl");
    expect(master.text).toContain("720p/index.m3u8");
    await anon.get(`${base}720p/seg_00000.ts`).expect(200);
    await anon.get(`${base}poster.jpg`).expect(200);
    await anon.get(`${base}..%2F..%2Fuploads%2F${videoId}`).expect(404);
    await anon.get(`${base}720p/../../x`).expect(404);
    await anon.get(`${base.replace(/\.[^./]+\/$/, ".AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/")}master.m3u8`).expect(404);
    await send(await login("eltern1@dummy.test"), "post", `/videos/${videoId}/play`, {}).expect(404);
  });

  it("QA 21.12. ISSUE-007: Spielauswahl beim Hochladen nennt das Datum des Termins", async () => {
    const coach = await login("trainer@dummy.test");
    const list = (await coach.get(`/teams/${ids.u11}/videos`).expect(200)).body;
    const [ev] = await db.select({ startsAt: s.events.startsAt }).from(s.events).innerJoin(s.games, eq(s.games.eventId, s.events.id)).where(eq(s.games.id, gameId));
    expect(list.games.find((g: any) => g.id === gameId).startsAt).toBe(ev!.startsAt.toISOString());
  });

  it("Marker: Knopfleiste aus der Vorlage, Spieler nur mit Einwilligung, Marker aus dem Spielbericht", async () => {
    ben = await playerId("Ben");
    const coach = await login("trainer@dummy.test");
    const d = (await coach.get(`/videos/${videoId}`).expect(200)).body;
    expect(d.buttons.map((b: any) => b.label)).toEqual(["Tor", "Schuss", "Bully", "Strafe", "Überzahl"]);
    const goal = d.buttons[0].id;
    await send(coach, "post", `/videos/${videoId}/markers`, { atMs: 5000, buttonId: goal, playerIds: [ben] }).expect(403);
    const parent = await login("eltern1@dummy.test");
    expect((await parent.get("/me/video-consents").expect(200)).body.players).toEqual([expect.objectContaining({ playerId: ben, state: "needs_parent", canGrant: true })]);
    await send(parent, "put", `/me/video-consents/${ben}`, { textVersion: 1 }).expect(200);
    await send(coach, "post", `/videos/${videoId}/markers`, { atMs: 99_000, buttonId: goal }).expect(400);
    const m = (await send(coach, "post", `/videos/${videoId}/markers`, { atMs: 8000, buttonId: goal, note: "Konter", playerIds: [ben] }).expect(201)).body.id;
    await send(await login("manager@dummy.test"), "post", `/videos/${videoId}/markers`, { atMs: 1000, buttonId: goal }).expect(404);
    // Spielbericht: 2. Drittel beginnt bei 2 s im Video, Tor nach 90 s Spielzeit liegt hinter dem Ende (14 s) und wird übersprungen.
    expect((await send(coach, "post", `/videos/${videoId}/markers/from-game`, { periodStartsMs: [0, 2000] }).expect(200)).body).toEqual({ markers: 0, skipped: 1 });
    await db.update(s.gameEvents).set({ clockSec: 3 }).where(eq(s.gameEvents.gameId, gameId));
    expect((await send(coach, "post", `/videos/${videoId}/markers/from-game`, { periodStartsMs: [0, 2000] }).expect(200)).body).toEqual({ markers: 1, skipped: 0 });
    expect((await send(coach, "post", `/videos/${videoId}/markers/from-game`, { periodStartsMs: [0, 3000] }).expect(200)).body.markers).toBe(1);
    const d2 = (await coach.get(`/videos/${videoId}`).expect(200)).body;
    expect(d2.markers.map((x: any) => [x.atMs, x.fromGame, x.players.map((p: any) => p.name)])).toEqual([[6000, true, ["Ben Beispiel"]], [8000, false, ["Ben Beispiel"]]]);
    const clip = (await send(coach, "post", `/video-markers/${m}/clip`).expect(201)).body;
    expect([clip.startMs, clip.endMs]).toEqual([0, 13_000]);
    // „Clip daraus“ ein zweites Mal: derselbe Clip, kein zweiter gleicher.
    const again = (await send(coach, "post", `/video-markers/${m}/clip`).expect(201)).body;
    expect(again).toMatchObject({ id: clip.id, existing: true });
    expect((await db.select().from(s.videoClips).where(eq(s.videoClips.markerId, m))).length).toBe(1);
  });

  it("Clip persönlich geteilt: Eltern sehen nur diesen Clip und bekommen nur seine Abschnitte", async () => {
    const coach = await login("trainer@dummy.test");
    const clipId = (await send(coach, "post", `/videos/${videoId}/clips`, { title: "Abschluss", startMs: 7000, endMs: 11_000 }).expect(201)).body.id;
    const parent = await login("eltern1@dummy.test");
    await parent.get(`/video-clips/${clipId}`).expect(404);
    await send(coach, "post", "/video-shares", { objectType: "clip", objectId: clipId, targetType: "player", targetId: ben }).expect(201);
    const carla = await playerId("Carla");
    await send(coach, "post", "/video-shares", { objectType: "clip", objectId: clipId, targetType: "player", targetId: carla }).expect(403);
    const mine = (await parent.get("/me/videos").expect(200)).body;
    expect(mine.clips.map((c: any) => c.id)).toEqual([clipId]);
    // #54: Zeichnungen. Nur mit video:annotate anlegen; Eltern mit Clip sehen nur die im Clip (7–11 s).
    const arrow = { kind: "arrow", from: [0.1, 0.2], to: [0.5, 0.6], color: "#ffd60a" };
    const inClip = (await send(coach, "post", `/videos/${videoId}/drawings`, { title: "Laufweg", atMs: 8000, shapes: [arrow, { kind: "path", points: [[0.1, 0.1], [0.2, 0.3], [0.4, 0.2]], color: "#ffffff" }] }).expect(201)).body.id;
    await send(coach, "post", `/videos/${videoId}/drawings`, { atMs: 2000, shapes: [{ kind: "circle", center: [0.5, 0.5], edge: [0.6, 0.5], color: "#ff453a" }] }).expect(201);
    await send(coach, "post", `/videos/${videoId}/drawings`, { atMs: 2000, shapes: [] }).expect(400);
    await send(coach, "post", `/videos/${videoId}/drawings`, { atMs: 2000, shapes: [{ ...arrow, to: [1.5, 0] }] }).expect(400);
    await send(coach, "post", `/videos/${videoId}/drawings`, { atMs: 2000, shapes: [{ ...arrow, color: "red" }] }).expect(400);
    await send(coach, "post", `/videos/${videoId}/drawings`, { atMs: 99_000, shapes: [arrow] }).expect(400);
    await send(parent, "post", `/videos/${videoId}/drawings`, { atMs: 8000, shapes: [arrow] }).expect(404);
    expect((await coach.get(`/videos/${videoId}`).expect(200)).body.drawings.map((x: any) => x.atMs)).toEqual([2000, 8000]);
    const d = (await parent.get(`/videos/${videoId}`).expect(200)).body;
    expect(d.drawings.map((x: any) => x.id)).toEqual([inClip]);
    expect(d.drawings[0].shapes[0]).toEqual(arrow);
    await send(parent, "delete", `/video-drawings/${inClip}`).expect(404);
    expect(d.full).toBe(false);
    expect(d.markers).toBeUndefined();
    expect(d.clips.map((c: any) => c.id)).toEqual([clipId]);
    await send(parent, "post", `/videos/${videoId}/play`, {}).expect(404);
    const p = (await send(parent, "post", `/videos/${videoId}/play`, { clipId }).expect(200)).body;
    expect(p.offsetMs).toBe(1000);
    const base = p.src.replace(/^\/api/, "").replace(/master\.m3u8$/, "");
    const anon = request(app.getHttpServer());
    const pl = (await anon.get(`${base}720p/index.m3u8`).expect(200)).text;
    expect(pl).toContain("seg_00001.ts");
    expect(pl).not.toContain("seg_00000.ts");
    expect(pl).not.toContain("seg_00002.ts");
    await anon.get(`${base}720p/seg_00001.ts`).expect(200);
    await anon.get(`${base}720p/seg_00000.ts`).expect(404);
    await anon.get(`${base}360p/seg_00002.ts`).expect(404);
    // Kommentar von den Eltern, Trainer sieht ihn.
    await send(parent, "post", `/video-clips/${clipId}/comments`, { body: "Danke!", atMs: 1000 }).expect(201);
    expect((await coach.get(`/video-clips/${clipId}`).expect(200)).body.comments.map((c: any) => [c.body, c.author])).toEqual([["Danke!", "Elternteil 1"]]);
    // Auskunft: Markierungen und persönliche Freigaben.
    const data = JSON.parse((await (await login("admin@dummy.test")).get(`/players/${ben}/export`).expect(200)).text);
    expect(data.videoMarkers.map((x: any) => x.button)).toEqual(["Tor", "Tor"]);
    expect(data.videoShares).toEqual([expect.objectContaining({ objectType: "clip", revokedAt: null })]);
    // Widerruf: Markierungen weg, Freigabe zurückgenommen (bleibt im Protokoll).
    expect((await send(parent, "delete", `/me/video-consents/${ben}`).expect(200)).body).toEqual({ markers: 2, shares: 1 });
    expect((await parent.get("/me/videos").expect(200)).body.clips).toEqual([]);
    await parent.get(`/video-clips/${clipId}`).expect(404);
    const shares = (await coach.get(`/videos/${videoId}`).expect(200)).body.shares;
    expect(shares).toEqual([expect.objectContaining({ objectType: "clip", targetType: "player", targetName: "Ben Beispiel", revokedAt: expect.any(String) })]);
  });

  it("Playlist mit dem Team geteilt: alle im Team sehen sie, andere Teams nicht; zurücknehmen wirkt", async () => {
    const coach = await login("trainer@dummy.test");
    const d = (await coach.get(`/videos/${videoId}`).expect(200)).body;
    const plId = (await send(coach, "post", `/teams/${ids.u11}/video-playlists`, { title: "Abschlüsse", clipIds: d.clips.map((c: any) => c.id) }).expect(201)).body.id;
    await send(coach, "post", "/video-shares", { objectType: "playlist", objectId: plId, targetType: "team", targetId: ids.u13 }).expect(400);
    // Rechtsprüfung 21.12.: Gruppen nur mit Bezug zu diesem Team; Vereinsgruppen ohne Team und Gruppen anderer Teams nicht.
    const [clubGroup] = await db.insert(s.groups).values({ clubId: ids.clubId, name: "Vorstand Test" }).returning();
    const [otherGroup] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u13, name: "U13 Torhüter" }).returning();
    const [teamGroup] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "U11 Sturm" }).returning();
    await send(coach, "post", "/video-shares", { objectType: "playlist", objectId: plId, targetType: "group", targetId: clubGroup!.id }).expect(400);
    await send(coach, "post", "/video-shares", { objectType: "playlist", objectId: plId, targetType: "group", targetId: otherGroup!.id }).expect(400);
    const gs = (await send(coach, "post", "/video-shares", { objectType: "playlist", objectId: plId, targetType: "group", targetId: teamGroup!.id }).expect(201)).body.id;
    await send(coach, "delete", `/video-shares/${gs}`).expect(200);
    expect((await coach.get(`/videos/${videoId}`).expect(200)).body.groups.map((g: any) => g.id)).toEqual([teamGroup!.id]);
    const share = (await send(coach, "post", "/video-shares", { objectType: "playlist", objectId: plId, targetType: "team", targetId: ids.u11 }).expect(201)).body.id;
    const p2 = await login("eltern2@dummy.test");
    expect((await p2.get("/me/videos").expect(200)).body.playlists.map((x: any) => x.id)).toEqual([plId]);
    const pl = (await p2.get(`/video-playlists/${plId}`).expect(200)).body;
    expect(pl.items).toHaveLength(2);
    expect(pl.shares).toBeUndefined();
    await send(p2, "post", `/videos/${videoId}/play`, { clipId: pl.items[0].id }).expect(200);
    // Petra hat Kinder in U11 und U13, Kind aus U13 allein reicht nicht: eltern9 ist nur U11 → sieht es; fremder Verein nie.
    await (await login("admin@fremd.test")).get(`/video-playlists/${plId}`).expect(404);
    await send(coach, "delete", `/video-shares/${share}`).expect(200);
    await p2.get(`/video-playlists/${plId}`).expect(404);
  });

  it("Freitexte: Auskunft nennt Kommentare und Zeichnungen ohne Namen anderer, Anonymisieren entfernt den Namen", async () => {
    const coach = await login("trainer@dummy.test"), admin = await login("admin@dummy.test");
    const carla = await playerId("Carla");
    const d = (await coach.get(`/videos/${videoId}`).expect(200)).body;
    const clipId = d.clips[0].id;
    await send(coach, "post", `/video-clips/${clipId}/comments`, { body: "Carla steht gut, David schläft" }).expect(201);
    await send(coach, "post", `/video-clips/${clipId}/comments`, { body: "David allein" }).expect(201);
    await send(coach, "post", `/videos/${videoId}/drawings`, { title: "Freitext-Test", atMs: 2000, shapes: [
      { kind: "text", at: [0.1, 0.1], text: "Carlas Weg", color: "#ffffff" }, { kind: "line", from: [0, 0], to: [1, 1], color: "#ffffff" }] }).expect(201);
    const [m] = await db.insert(s.videoMarkers).values({ videoId, clubId: ids.clubId, buttonId: d.buttons[0].id, atMs: 3000, note: "David verliert gegen Carla" }).returning();
    await db.insert(s.videoMarkerPlayers).values({ markerId: m!.id, playerId: carla, clubId: ids.clubId });
    await db.insert(s.videoPlaylists).values({ clubId: ids.clubId, teamId: ids.u11, title: "Fehler von Carla Test" });
    await send(coach, "post", "/video-buttons", { label: "Fehler Carla", color: "#ffffff", leadMs: 5000, lagMs: 5000 }).expect(201);
    // Protokollzeile, wie sie bis v0.9.1 mit Beschriftung geschrieben wurde.
    await db.insert(s.auditLog).values({ clubId: ids.clubId, actorId: null, action: "video:manage", subject: { op: "button", label: "Fehler Carla" } });
    expect((await db.select().from(s.auditLog)).filter((x) => JSON.stringify(x.subject).includes("Fehler Carla")).length).toBe(1);

    const data = JSON.parse((await admin.get(`/players/${carla}/export`).expect(200)).text);
    expect(data.videoMarkers.map((x: any) => x.note)).toEqual(["[entfernt] verliert gegen Carla"]);
    expect(data.videoTexts.map((x: any) => [x.kind, x.text]).sort()).toEqual([
      ["button", "Fehler Carla"], ["comment", "Carla steht gut, [entfernt] schläft"], ["drawing", "Freitext-Test · Carlas Weg"], ["playlist", "Fehler von Carla Test"]]);
    expect(JSON.stringify([data.videoMarkers, data.videoTexts])).not.toContain("David");

    await send(admin, "post", `/players/${carla}/anonymize`).expect(201);
    const texts = JSON.stringify([await db.select().from(s.videos), await db.select().from(s.videoMarkers), await db.select().from(s.videoClips),
      await db.select().from(s.videoPlaylists), await db.select().from(s.videoComments), await db.select().from(s.videoDrawings), await db.select().from(s.videoButtons),
      await db.select().from(s.auditLog)]);
    expect(texts).not.toMatch(/Carla/i);
    expect(texts).toContain("[entfernt] steht gut, David schläft");
    // Die übrigen Formen der Zeichnung bleiben unverändert.
    const [drawing] = await db.select().from(s.videoDrawings).where(eq(s.videoDrawings.title, "Freitext-Test"));
    expect(drawing!.shapes).toEqual([{ kind: "text", at: [0.1, 0.1], text: "[entfernt] Weg", color: "#ffffff" }, { kind: "line", from: [0, 0], to: [1, 1], dashed: false, color: "#ffffff" }]);
  });

  it("Löschen und Löschfrist entfernen Zeilen und Dateien", async () => {
    const coach = await login("trainer@dummy.test");
    const id2 = (await send(coach, "post", `/teams/${ids.u11}/videos`, { title: "Abgebrochen", bytes: 100 }).expect(201)).body.id;
    const later = new Date(Date.now() + 3 * 86400_000);
    const r1 = await retention(db, later, storage);
    expect(r1.videos).toBe(1);
    expect((await db.select().from(s.videos).where(eq(s.videos.id, id2))).length).toBe(0);
    expect(existsSync(storage.hlsDir(videoId))).toBe(true);
    const [v] = await db.select().from(s.videos).where(eq(s.videos.id, videoId));
    const after = new Date(Date.parse(`${v!.deleteAfter}T12:00:00Z`) + 86400_000);
    // Speicher nicht erreichbar: Das Video bleibt stehen und der nächste Lauf holt das Löschen nach (/review PR 224).
    const broken = { ...storage, remove: async () => { throw new Error("Speicher nicht erreichbar"); } };
    expect((await retention(db, after, broken)).videos).toBe(0);
    expect((await db.select().from(s.videos).where(eq(s.videos.id, videoId))).length).toBe(1);
    // Nach der Frist sieht es trotzdem niemand mehr, auch der Trainerstab nicht; löschen von Hand geht weiter.
    await send(coach, "post", `/videos/${videoId}/play`, {}).expect(200);
    await db.update(s.videos).set({ deleteAfter: "2020-01-01" }).where(eq(s.videos.id, videoId));
    await send(coach, "post", `/videos/${videoId}/play`, {}).expect(404);
    await coach.get(`/videos/${videoId}`).expect(404);
    expect((await coach.get(`/teams/${ids.u11}/videos`).expect(200)).body.videos.find((x: any) => x.id === videoId).expired).toBe(true);
    expect((await retention(db, after, storage)).videos).toBe(1);
    expect(existsSync(storage.hlsDir(videoId))).toBe(false);
    expect((await db.select().from(s.videoClips)).length).toBe(0);
    // Freigaben von Video und Clips sind weg; die Playlist gehört dem Team und bleibt (jetzt leer) mit ihrem Protokoll.
    expect((await db.select().from(s.videoShares)).map((x) => x.objectType)).toEqual(["playlist", "playlist"]); // Team und Teilgruppe, beide zurückgenommen
    expect((await db.select().from(s.videoPlaylistItems)).length).toBe(0);
  });
});
