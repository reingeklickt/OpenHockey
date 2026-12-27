import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { and, eq, exists, lt, sql } from "drizzle-orm";
import { VIDEO_ANALYSIS_MAX_FOUND, VIDEO_ANALYSIS_STEP_MS, type VideoAnalysisFrame } from "@openhockey/shared";
import { loadModules, schema as s, type Db } from "@openhockey/db";
import type { AnalysisModel, VideoAnalyzer } from "./adapters/video-analysis";
import type { VideoStorage } from "./video-storage";

const MAX_ATTEMPTS = 2;
/** Ohne Lebenszeichen so lange gilt ein Lauf als abgebrochen. */
const STALE_MS = 10 * 60_000;
const BEAT_MS = 5000;

export interface Frame { width: number; height: number; image: Buffer }

/** Einzelne Bilder aus einem Strom aneinandergehängter PPM-Bilder. */
export async function* splitPpm(input: AsyncIterable<Buffer>): AsyncGenerator<Frame> {
  let parts: Buffer[] = [], have = 0, need = 0, width = 0, height = 0;
  for await (const chunk of input) {
    parts.push(chunk); have += chunk.length;
    while (have >= (need || 1)) {
      const buf = parts.length > 1 ? Buffer.concat(parts) : parts[0]!;
      parts = [buf];
      if (!need) {
        const m = /^P6\s(\d+)\s(\d+)\s255\s/.exec(buf.subarray(0, 32).toString("latin1"));
        if (!m) { if (have >= 32) throw new Error("ffmpeg/ppm"); break; }
        width = Number(m[1]); height = Number(m[2]); need = m[0].length + width * height * 3;
        continue;
      }
      yield { width, height, image: buf.subarray(0, need) };
      parts = [buf.subarray(need)]; have -= need; need = 0;
    }
  }
}

/**
 * Bilder des umgewandelten Videos im Abstand `stepMs`, verkleinert auf höchstens `max`. Bild i ist das, das bei `i * stepMs` zu sehen ist.
 * Liest die Abschnitte über den Speicher-Adapter (Dateisystem oder S3); das Original gibt es nach der Umwandlung nicht mehr.
 */
export async function* videoFrames(storage: VideoStorage, videoId: string, ffmpeg: string, max: { width: number; height: number }, stepMs = VIDEO_ANALYSIS_STEP_MS): AsyncGenerator<Frame> {
  const list = await storage.readText(videoId, "720p/index.m3u8");
  const files = (list ?? "").split("\n").map((l) => l.trim()).filter((l) => /^seg_\d{5}\.ts$/.test(l));
  if (!files.length) throw new Error("720p/index.m3u8");
  const p = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-protocol_whitelist", "pipe", "-f", "mpegts", "-i", "pipe:0", "-map", "0:v:0",
    "-vf", `setpts=PTS-STARTPTS,fps=1000/${stepMs}:round=up,scale=${max.width}:${max.height}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    "-c:v", "ppm", "-f", "image2pipe", "pipe:1"], { stdio: ["pipe", "pipe", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => { err = (err + d).slice(-500); });
  const closed = new Promise<number>((r) => { p.on("error", (e) => { err = String(e); r(-1); }); p.on("close", (c) => r(c ?? -1)); });
  let feedError: unknown;
  p.stdin.on("error", () => { /* ffmpeg ist schon beendet, der Rückgabewert zählt */ });
  let segment: Readable | undefined;
  const feeder = Readable.from((async function* () {
    for (const f of files) {
      const part = await storage.open(videoId, `720p/${f}`);
      if (!part) throw new Error(`720p/${f}`);
      segment = part.stream;
      yield* segment;
    }
  })());
  feeder.on("error", (e) => { feedError = e; p.kill("SIGKILL"); }).pipe(p.stdin);
  try {
    yield* splitPpm(p.stdout);
    const code = await closed;
    if (feedError) throw feedError;
    if (code !== 0) throw new Error(err || "ffmpeg");
  } finally {
    // Auch der gerade offene Abschnitt: Der Einspeiser wartet womöglich noch auf dessen Daten und schließt ihn dann nicht selbst.
    p.kill("SIGKILL"); feeder.destroy(); segment?.destroy();
  }
}

/** Funde eines Bildes in der gespeicherten Form (VideoAnalysisFrame). */
function pack(found: Awaited<ReturnType<VideoAnalyzer["detect"]>>, labels: readonly string[]): VideoAnalysisFrame {
  return found.filter((d) => labels.includes(d.label)).sort((a, b) => b.score - a.score).slice(0, VIDEO_ANALYSIS_MAX_FOUND)
    .map((d) => [labels.indexOf(d.label), Math.round(d.score * 100), ...d.box.map((v) => Math.round(v * 1000))]);
}

/**
 * Nächste angeforderte Erkennung bearbeiten (im Video-Dienst, neben der Umwandlung). Löscht jemand den Auftrag oder das Video, schaltet
 * der Verein die Erkennung oder den Bereich aus oder läuft die Löschfrist ab, endet der Lauf beim nächsten Lebenszeichen ohne Ergebnis.
 * Gibt die Id des Videos zurück oder null, wenn nichts ansteht.
 */
export async function processNextAnalysis(db: Db, storage: VideoStorage, ffmpeg: string, analyzer: VideoAnalyzer, now = new Date()): Promise<string | null> {
  const a = s.videoAnalyses;
  await db.update(a).set({ status: sql`case when ${a.attempts} >= ${MAX_ATTEMPTS} then 'failed' else 'queued' end` })
    .where(and(eq(a.status, "processing"), lt(a.updatedAt, new Date(now.getTime() - STALE_MS))));
  // Nur Vereine, in denen der Bereich „Video“ gerade an ist.
  const clubs: string[] = [];
  for (const { clubId } of await db.selectDistinct({ clubId: a.clubId }).from(a).where(eq(a.status, "queued"))) {
    if ((await loadModules(db, clubId)).has("video")) clubs.push(clubId);
  }
  if (!clubs.length) return null;
  const claimed = await db.execute<{ video_id: string; club_id: string; attempts: number; created: string }>(sql`
    update video_analyses set status = 'processing', attempts = attempts + 1, done = 0, updated_at = now()
    where video_id = (select a.video_id from video_analyses a join videos v on v.id = a.video_id join club_settings c on c.club_id = a.club_id
      where a.status = 'queued' and v.status = 'ready' and v.delete_after >= ${now.toISOString().slice(0, 10)} and c.video_analysis
        and a.club_id in (${sql.join(clubs.map((c) => sql`${c}::uuid`), sql`, `)})
      order by a.created_at for update of a skip locked limit 1)
    returning video_id, club_id, attempts, created_at::text as created`);
  const row = claimed.rows[0];
  if (!row) return null;
  const id = row.video_id;
  // Das Datum läuft mit: Ein langer Lauf kann über die Löschfrist hinausgehen.
  const started = Date.now();
  const today = () => new Date(now.getTime() + Date.now() - started).toISOString().slice(0, 10);
  const allowed = () => db.select({ x: sql`1` }).from(s.videos).innerJoin(s.clubSettings, eq(s.clubSettings.clubId, s.videos.clubId))
    .where(and(eq(s.videos.id, id), eq(s.clubSettings.videoAnalysis, true), sql`${s.videos.deleteAfter} >= ${today()}`));
  /** Nur der Lauf, der den Auftrag gerade hält, darf schreiben: Ein zweiter Anlauf hat einen höheren Zähler, ein gelöschter und neu angeforderter Auftrag eine andere Anlagezeit. */
  const mine = () => and(eq(a.videoId, id), eq(a.status, "processing"), eq(a.attempts, row.attempts), sql`${a.createdAt} = ${row.created}::timestamptz`, exists(allowed()));
  const moduleOn = async () => (await loadModules(db, row.club_id)).has("video");
  const release = (status: "queued" | "failed", attempts = row.attempts) => db.update(a).set({ status, attempts, updatedAt: new Date() }).where(mine());
  let model: AnalysisModel;
  try { model = await analyzer.model(); }
  catch (e) {
    // Der Dienst ist weg oder lädt noch: Der Auftrag kann nichts dafür. Er wartet ohne verbrauchten Versuch, `null` lässt den Aufrufer pausieren.
    console.error("Analyse-Dienst nicht erreichbar:", e instanceof Error ? e.message : e);
    await release("queued", row.attempts - 1);
    return null;
  }
  try {
    const frames: VideoAnalysisFrame[] = [];
    let size = { width: 0, height: 0 }, beat = Date.now();
    for await (const f of videoFrames(storage, id, ffmpeg, model)) {
      frames.push(pack(await analyzer.detect(f.image), model.labels));
      size = { width: f.width, height: f.height };
      if (Date.now() - beat > BEAT_MS) {
        beat = Date.now();
        if (!(await db.update(a).set({ done: frames.length, updatedAt: new Date() }).where(mine()).returning({ id: a.videoId })).length) return id;
        if (!(await moduleOn())) break;
      }
    }
    if (!(await moduleOn())) { await release("queued", row.attempts - 1); return id; }
    if (!frames.length) throw new Error("ffmpeg/0");
    await db.update(a).set({ status: "ready", model: model.name, labels: model.labels, ...size, done: frames.length, frames, updatedAt: new Date() }).where(mine());
  } catch (e) {
    console.error(`Erkennung ${id}:`, e instanceof Error ? e.message : e);
    await release(row.attempts >= MAX_ATTEMPTS ? "failed" : "queued");
  }
  return id;
}
