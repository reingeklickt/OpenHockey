import { spawn } from "node:child_process";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, eq, lt, sql } from "drizzle-orm";
import { VIDEO_RENDITIONS, VIDEO_SEGMENT_SEC } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import type { VideoStorage } from "./video-storage";

export interface VideoTools { ffmpeg: string; ffprobe: string }

/** Erlaubte Containerformate (Kennung aus ffprobe). Alles andere, z. B. Wiedergabelisten, wird nicht angefasst. */
const FORMATS = ["mov", "mp4", "m4a", "3gp", "3g2", "mj2", "matroska", "webm", "mpegts", "avi"];
/** Versuche je Video, danach `failed`. Ein hängender Lauf (Dienst abgestürzt) gilt nach 6 Stunden als abgebrochen. */
export const VIDEO_MAX_ATTEMPTS = 2;
const STALE_MS = 6 * 60 * 60_000;

function run(cmd: string, args: string[], cwd?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => { if (out.length < 1_000_000) out += d; });
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    p.on("error", (e) => resolve({ code: -1, out, err: String(e) }));
    p.on("close", (code) => resolve({ code: code ?? -1, out, err }));
  });
}

export async function probe(tools: VideoTools, file: string) {
  const r = await run(tools.ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=format_name,duration:stream=codec_type,height", "-of", "json", file]);
  if (r.code !== 0) return null;
  try {
    const j = JSON.parse(r.out) as { format?: { format_name?: string; duration?: string }; streams?: { codec_type?: string; height?: number }[] };
    const names = (j.format?.format_name ?? "").split(",");
    const video = j.streams?.find((x) => x.codec_type === "video");
    if (!video || !names.some((n) => FORMATS.includes(n))) return null;
    return { durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000), height: video.height ?? 720, audio: !!j.streams?.some((x) => x.codec_type === "audio") };
  } catch { return null; }
}

/** HLS in zwei Qualitäten mit festen Abschnitten (gleiche Grenzen in beiden), dazu ein Vorschaubild. */
export async function transcode(tools: VideoTools, input: string, outDir: string, info: { durationMs: number; audio: boolean }) {
  await rm(outDir, { recursive: true, force: true });
  for (const r of VIDEO_RENDITIONS) await mkdir(path.join(outDir, r.name), { recursive: true });
  const split = VIDEO_RENDITIONS.map((_, i) => `[v${i}]`).join("");
  const scales = VIDEO_RENDITIONS.map((r, i) => `[v${i}]scale=-2:'trunc(min(${r.height},ih)/2)*2'[o${i}]`).join(";");
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i", input,
    "-filter_complex", `[0:v]split=${VIDEO_RENDITIONS.length}${split};${scales}`];
  VIDEO_RENDITIONS.forEach((r, i) => {
    args.push("-map", `[o${i}]`);
    if (info.audio) args.push("-map", "0:a:0");
    args.push(`-b:v:${i}`, `${r.videoKbps}k`, `-maxrate:v:${i}`, `${Math.round(r.videoKbps * 1.2)}k`, `-bufsize:v:${i}`, `${r.videoKbps * 2}k`);
    if (info.audio) args.push(`-b:a:${i}`, `${r.audioKbps}k`);
  });
  args.push("-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p", "-sc_threshold", "0",
    "-force_key_frames", `expr:gte(t,n_forced*${VIDEO_SEGMENT_SEC})`, "-map_metadata", "-1");
  if (info.audio) args.push("-c:a", "aac", "-ac", "2");
  args.push("-f", "hls", "-hls_time", String(VIDEO_SEGMENT_SEC), "-hls_playlist_type", "vod", "-hls_flags", "independent_segments",
    "-hls_segment_filename", "%v/seg_%05d.ts", "-master_pl_name", "master.m3u8",
    "-var_stream_map", VIDEO_RENDITIONS.map((r, i) => (info.audio ? `v:${i},a:${i},name:${r.name}` : `v:${i},name:${r.name}`)).join(" "), "%v/index.m3u8");
  const r = await run(tools.ffmpeg, args, outDir);
  if (r.code !== 0) throw new Error(`Umwandlung fehlgeschlagen: ${r.err.split("\n").filter(Boolean).slice(-2).join(" ").replaceAll(input, "<Datei>").slice(0, 300)}`);
  const at = Math.max(0, Math.min(5, info.durationMs / 2000));
  await run(tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-ss", String(at), "-i", input, "-frames:v", "1", "-vf", "scale=-2:360", "-q:v", "4", path.join(outDir, "poster.jpg")]);
}

/** Hängende Läufe zurücksetzen (Dienst wurde während der Umwandlung beendet). */
async function resetStale(db: Db, now: Date) {
  await db.update(s.videos).set({ status: sql`case when ${s.videos.attempts} >= ${VIDEO_MAX_ATTEMPTS} then 'failed' else 'queued' end`, error: sql`case when ${s.videos.attempts} >= ${VIDEO_MAX_ATTEMPTS} then 'Umwandlung abgebrochen' else null end` })
    .where(and(eq(s.videos.status, "processing"), lt(s.videos.processedAt, new Date(now.getTime() - STALE_MS))));
}

/**
 * v0.9.0 Teil K: nächstes hochgeladenes Video umwandeln (`FOR UPDATE SKIP LOCKED`, mehrere Dienste stören sich nicht).
 * Erfolg: `ready`, Original gelöscht. Fehler: neuer Versuch, nach dem letzten `failed` mit kurzer Meldung (ohne Pfade), Original gelöscht.
 * Gibt die Id des bearbeiteten Videos zurück oder null, wenn nichts ansteht.
 */
export async function processNextVideo(db: Db, storage: VideoStorage, tools: VideoTools, now = new Date()): Promise<string | null> {
  await resetStale(db, now);
  const claimed = await db.execute<{ id: string; attempts: number }>(sql`
    update videos set status = 'processing', attempts = attempts + 1, processed_at = ${now.toISOString()}
    where id = (select id from videos where status = 'queued' order by created_at for update skip locked limit 1)
    returning id, attempts`);
  const row = (claimed as any).rows?.[0] ?? (claimed as any)[0];
  if (!row) return null;
  const id = row.id as string;
  const input = storage.uploadPath(id);
  try {
    await stat(input);
    const info = await probe(tools, input);
    if (!info) throw new Error("Kein unterstütztes Videoformat");
    await transcode(tools, input, storage.hlsDir(id), info);
    await storage.publish(id);
    await db.update(s.videos).set({ status: "ready", durationMs: info.durationMs, error: null, processedAt: new Date() }).where(eq(s.videos.id, id));
    await storage.removeUpload(id);
  } catch (e) {
    const last = Number(row.attempts) >= VIDEO_MAX_ATTEMPTS || (e instanceof Error && e.message === "Kein unterstütztes Videoformat");
    const msg = e instanceof Error ? e.message.slice(0, 300) : "Umwandlung fehlgeschlagen";
    await db.update(s.videos).set({ status: last ? "failed" : "queued", error: msg }).where(eq(s.videos.id, id));
    if (last) { await storage.removeUpload(id); await rm(storage.hlsDir(id), { recursive: true, force: true }); }
  }
  return id;
}
