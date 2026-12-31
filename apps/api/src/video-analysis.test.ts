import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { httpVideoAnalyzer, type Detection, type VideoAnalyzer } from "./adapters/video-analysis";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { processNextAnalysis, splitPpm, videoFrames } from "./video-analysis";
import { fileVideoStorage } from "./video-storage";
import { probe, transcode } from "./video-worker";

const DB = "openhockey_video_analysis_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DIR = mkdtempSync(path.join(tmpdir(), "oh-analysis-"));
const storage = fileVideoStorage(DIR);
const SECRET = "s".repeat(40);
type Agent = ReturnType<typeof request.agent>;
let app: INestApplication, ids: Awaited<ReturnType<typeof seedDummy>>, db: ReturnType<typeof createDb>["db"], videoId: string;

const send = (agent: Agent, method: "post" | "put" | "delete", p: string, body?: object) => { const r = agent[method](p).set("Origin", ORIGIN); return body ? r.send(body) : r; };
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
/** Findet je Bild so viele Personen, wie das Bild hell ist: das Testvideo wird jede Sekunde um 20 Stufen heller. */
const brightness: VideoAnalyzer = {
  model: async () => ({ api: 1, name: "Test", width: 416, height: 416, labels: ["person", "puck"] }),
  detect: async (image) => {
    const n = Math.round((image[image.length - 1]! - 10) / 20);
    const people: Detection[] = Array.from({ length: n }, (_, i) => ({ label: "person", score: 0.5 + i / 100, box: [i / 10, 0.1, 0.05, 0.2] }));
    return [...people, { label: "puck", score: 0.9, box: [0.5, 0.5, 0.01, 0.01] }];
  },
};
const settings = async (analysis: boolean) => send(await login("admin@dummy.test"), "put", "/video-settings", { quotaGb: 50, retentionMonths: 12, analysis }).expect(200);
const rows = () => db.select().from(s.videoAnalyses);

beforeAll(async () => {
  const admin = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", VIDEO_DIR: DIR, VIDEO_ANALYSIS_URL: "http://127.0.0.1:9", VIDEO_ANALYSIS_SECRET: SECRET }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  await send(await login("admin@dummy.test"), "put", "/club/modules/video", { enabled: true }).expect(200);
  // 14 Sekunden über mehrere HLS-Abschnitte: Sekunde n hat die Helligkeit 10 + 20 * n (bis 10), im Format 4:3.
  const file = path.join(DIR, "in.mp4"), tools = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=black:size=320x240:rate=25:duration=14", "-vf", "format=rgb24,geq=r='10+20*min(floor(T),10)':g='10+20*min(floor(T),10)':b='10+20*min(floor(T),10)'", "-pix_fmt", "yuv420p", "-c:v", "libx264", file]);
  const [v] = await db.insert(s.videos).values({ clubId: ids.clubId, teamId: ids.u11, title: "Test", status: "ready", bytes: 1, durationMs: 14_000, storageKey: "x", deleteAfter: "2099-01-01" }).returning();
  videoId = v!.id;
  await transcode(tools, file, storage.hlsDir(videoId), (await probe(tools, file))!);
}, 60_000);
afterAll(async () => { await app?.close(); rmSync(DIR, { recursive: true, force: true }); });
beforeEach(async () => { await db.delete(s.videoAnalyses); await settings(true); });

describe("#55 Bilder aus dem Video", () => {
  it("je Sekunde das Bild, das dort zu sehen ist, im Seitenverhältnis des Videos", async () => {
    const seen: number[] = [];
    for await (const f of videoFrames(storage, videoId, "ffmpeg", { width: 640, height: 640 })) {
      expect([f.width, f.height]).toEqual([640, 480]);
      seen.push(Math.round(Math.max(0, f.image.at(-1)! - 10) / 20));
    }
    expect(seen.slice(0, 14)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10]);
    expect(seen.length).toBeLessThanOrEqual(15);
  });
  it("vorzeitig beendet: der offene Abschnitt wird geschlossen", async () => {
    const opened: Readable[] = [];
    // Der Abschnitt endet nie: ohne Aufräumen bliebe er für immer offen.
    const endless = { ...storage, open: async () => { const stream = new Readable({ read() { /* wartet */ } }); stream.push(readFileSync(path.join(storage.hlsDir(videoId), "720p/seg_00000.ts"))); opened.push(stream); return { stream, size: 1 }; } };
    for await (const _ of videoFrames(endless, videoId, "ffmpeg", { width: 64, height: 64 })) break;
    await vi.waitFor(() => expect(opened.map((x) => x.destroyed)).toEqual([true]));
  });
  it("Bilder kommen auch aus beliebig geteilten Stücken heil an", async () => {
    const one = Buffer.concat([Buffer.from("P6\n2 1\n255\n"), Buffer.from([10, 10, 32, 80, 54, 10])]);
    const all = Buffer.concat([one, one, one]);
    for (const size of [1, 3, 17, 100]) {
      const got: Buffer[] = [];
      for await (const f of splitPpm((async function* () { for (let i = 0; i < all.length; i += size) yield all.subarray(i, i + size); })())) got.push(Buffer.from(f.image));
      expect(got).toEqual([one, one, one]);
    }
  });
});

describe("#55 Rechte und Ablauf", () => {
  it("aus, solange der Verein es nicht erlaubt; nur mit video:annotate; Ergebnis nur für den Trainerstab", async () => {
    await settings(false);
    const coach = await login("trainer@dummy.test"), parent = await login("eltern1@dummy.test"), manager = await login("manager@dummy.test");
    expect((await coach.get(`/videos/${videoId}/analysis`).expect(200)).body).toEqual({ enabled: false, canStart: false, analysis: null });
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(404);
    await settings(true);
    await send(parent, "post", `/videos/${videoId}/analysis`).expect(404);
    await send(manager, "post", `/videos/${videoId}/analysis`).expect(404);
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(409);
    await db.insert(s.videoShares).values({ clubId: ids.clubId, objectType: "video", objectId: videoId, videoId, targetType: "team", targetId: ids.u11 });
    await parent.get(`/videos/${videoId}`).expect(200);
    await parent.get(`/videos/${videoId}/analysis`).expect(404);
    expect((await manager.get(`/videos/${videoId}/analysis`).expect(200)).body).toMatchObject({ canStart: false, analysis: { status: "queued", total: 14, frames: null } });
  });

  it("erkennt, speichert nur Boxen und lässt sich neu starten und löschen", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
    expect(await processNextAnalysis(db, storage, "ffmpeg", brightness)).toBe(videoId);
    const { analysis } = (await coach.get(`/videos/${videoId}/analysis`).expect(200)).body;
    expect(analysis).toMatchObject({ status: "ready", model: "Test", labels: ["person", "puck"], stepMs: 1000, width: 416, height: 312 });
    expect(analysis.frames.slice(0, 4).map((f: number[][]) => f.length)).toEqual([1, 2, 3, 4]);
    expect(analysis.frames[2]).toEqual([[1, 90, 500, 500, 10, 10], [0, 51, 100, 100, 50, 200], [0, 50, 0, 100, 50, 200]]);
    expect(await processNextAnalysis(db, storage, "ffmpeg", brightness)).toBeNull();
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
    expect((await rows())[0]).toMatchObject({ status: "queued", frames: null });
    await send(coach, "delete", `/videos/${videoId}/analysis`).expect(200);
    expect(await rows()).toEqual([]);
  });

  it("Ausschalten löscht alles, auch mitten im Lauf kommt danach nichts mehr an", async () => {
    await send(await login("trainer@dummy.test"), "post", `/videos/${videoId}/analysis`).expect(200);
    let off = false;
    await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, detect: async (i) => { if (!off) { off = true; await settings(false); } return brightness.detect(i); } });
    expect(off).toBe(true);
    expect(await rows()).toEqual([]);
  });

  it("gelöscht und neu angefordert: der alte Lauf schreibt nichts in den neuen Auftrag", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
    let again = false;
    await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, detect: async (i) => {
      if (!again) {
        again = true;
        await send(coach, "delete", `/videos/${videoId}/analysis`).expect(200);
        await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
        await db.update(s.videoAnalyses).set({ status: "processing", attempts: 1 }); // ein zweiter Dienst hat ihn schon
      }
      return brightness.detect(i);
    } });
    expect((await rows())[0]).toMatchObject({ status: "processing", attempts: 1, frames: null });
  });

  it("läuft die Löschfrist während des Laufs ab, kommt kein Ergebnis an", async () => {
    await send(await login("trainer@dummy.test"), "post", `/videos/${videoId}/analysis`).expect(200);
    const now = new Date("2026-06-01T23:59:59.900Z");
    await db.update(s.videos).set({ deleteAfter: "2026-06-01" }).where(eq(s.videos.id, videoId));
    await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, detect: async (i) => { await new Promise((r) => setTimeout(r, 20)); return brightness.detect(i); } }, now);
    await db.update(s.videos).set({ deleteAfter: "2099-01-01" }).where(eq(s.videos.id, videoId));
    expect((await rows())[0]).toMatchObject({ status: "processing", frames: null });
  });

  it("Bereich „Video“ aus: nichts wird geholt, ein laufender Auftrag endet ohne Ergebnis und wartet", async () => {
    await settings(true);
    await send(await login("trainer@dummy.test"), "post", `/videos/${videoId}/analysis`).expect(200);
    const video = async (enabled: boolean) => send(await login("admin@dummy.test"), "put", "/club/modules/video", { enabled }).expect(200);
    let off = false;
    await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, detect: async (i) => { if (!off) { off = true; await video(false); } return brightness.detect(i); } });
    expect((await rows())[0]).toMatchObject({ status: "queued", attempts: 0, frames: null });
    expect(await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, model: async () => { throw new Error("darf nicht gefragt werden"); } })).toBeNull();
    await video(true);
    await settings(false);
  });

  it("Dienst weg: Auftrag wartet; Fehler im Lauf: zweiter Versuch, dann fehlgeschlagen; hängender Lauf wird neu versucht; nach der Löschfrist nichts mehr", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/videos/${videoId}/analysis`).expect(200);
    // Dienst nicht erreichbar oder lädt noch: Der Auftrag wartet und verbraucht keinen Versuch.
    for (let i = 0; i < 3; i++) expect(await processNextAnalysis(db, storage, "ffmpeg", { ...brightness, model: async () => { throw new Error("weg"); } })).toBeNull();
    expect((await rows())[0]).toMatchObject({ status: "queued", attempts: 0 });
    const broken = { ...brightness, detect: async () => { throw new Error("kaputt"); } };
    await processNextAnalysis(db, storage, "ffmpeg", broken);
    expect((await rows())[0]!.status).toBe("queued");
    await processNextAnalysis(db, storage, "ffmpeg", broken);
    expect((await coach.get(`/videos/${videoId}/analysis`).expect(200)).body.analysis.status).toBe("failed");
    log.mockRestore();
    await db.update(s.videoAnalyses).set({ status: "processing", attempts: 1, updatedAt: new Date(Date.now() - 11 * 60_000) });
    await db.update(s.videos).set({ deleteAfter: "2020-01-01" }).where(eq(s.videos.id, videoId));
    expect(await processNextAnalysis(db, storage, "ffmpeg", brightness)).toBeNull();
    await db.update(s.videos).set({ deleteAfter: "2099-01-01" }).where(eq(s.videos.id, videoId));
    expect(await processNextAnalysis(db, storage, "ffmpeg", brightness)).toBe(videoId);
    expect((await rows())[0]!.status).toBe("ready");
  });
});

describe("#55 Adapter und Dienst", () => {
  let server: Server, url: string, answer: unknown;
  const got: { auth?: string; body: Buffer }[] = [];
  beforeAll(async () => {
    server = createServer(async (req, res) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); got.push({ auth: req.headers.authorization, body: Buffer.concat(parts) }); res.end(JSON.stringify(answer)); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); });
  it("schickt nur Bild und Geheimnis und nimmt nur gültige Antworten an", async () => {
    const a = httpVideoAnalyzer(url, SECRET);
    answer = { detections: [{ label: "person", score: 0.8, box: [0, 0, 0.5, 1] }] };
    expect(await a.detect(Buffer.from("bild"))).toEqual([{ label: "person", score: 0.8, box: [0, 0, 0.5, 1] }]);
    expect(got.at(-1)).toEqual({ auth: `Bearer ${SECRET}`, body: Buffer.from("bild") });
    answer = { detections: [{ label: "Ben Bauer", score: 0.8, box: [0, 0, 0.5, 1] }] };
    await expect(a.detect(Buffer.from("bild"))).rejects.toThrow();
    answer = { api: 2, name: "x", width: 640, height: 640, labels: ["person"] };
    await expect(a.model()).rejects.toThrow();
  });
  it("Konfiguration: Adresse nur verschlüsselt oder intern, Geheimnis Pflicht", () => {
    const load = (over: object) => () => loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", ...over });
    expect(load({ VIDEO_ANALYSIS_URL: "http://analyse.example", VIDEO_ANALYSIS_SECRET: SECRET })).toThrow(/VIDEO_ANALYSIS_URL/);
    expect(load({ VIDEO_ANALYSIS_URL: "http://video-analysis:8095" })).toThrow(/VIDEO_ANALYSIS_SECRET/);
    expect(load({ VIDEO_ANALYSIS_URL: "http://video-analysis:8095/", VIDEO_ANALYSIS_SECRET: SECRET })().VIDEO_ANALYSIS_URL).toBe("http://video-analysis:8095");
  });
  it("Rechnen im Dienst: Bild lesen, einpassen, Ausgabe lesen", async () => {
    // Reines JavaScript ohne Typen, läuft im Dienst ohne Übersetzung.
    const file = new URL("../../../services/video-analysis/detect.mjs", import.meta.url).href;
    const d = await import(/* @vite-ignore */ file);
    const img = d.readPpm(Buffer.concat([Buffer.from("P6\n2 1\n255\n"), Buffer.from([1, 2, 3, 4, 5, 6])]));
    expect([...d.toInput(img, 2, 2)]).toEqual([3, 6, 114, 114, 2, 5, 114, 114, 1, 4, 114, 114]); // BGR
    expect(d.readPpm(Buffer.from("P6\n2 1\n255\nzu kurz!"))).toBeNull();
    // 32 x 32 Punkte: 16 + 4 + 1 Zellen, 2 Klassen. Zelle (1,1) bei Schritt 8, daneben fast dieselbe Box und eine verworfene Klasse.
    const out = new Float32Array(21 * 7);
    out.set([0.5, 0.5, Math.log(2), Math.log(1), 0.9, 1, 0], 5 * 7);
    out.set([-0.4, 0.5, Math.log(2), Math.log(1), 0.8, 1, 0], 6 * 7);
    out.set([0, 0, 0, 0, 1, 0, 1], 0);
    const r = d.readOutput(out, { classes: 2, inputWidth: 32, inputHeight: 32, width: 32, height: 16, labels: ["person"] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ label: "person" });
    [4 / 32, 0.5, 0.5, 0.5].forEach((v, i) => expect(r[0].box[i]).toBeCloseTo(v));
    expect(r[0].score).toBeCloseTo(0.9);
  });
});
