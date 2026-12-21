import { createDb } from "@openhockey/db";
import { loadConfig } from "./config";
import { videoStorageFrom, ensureDirs } from "./video-storage";
import { processNextVideo } from "./video-worker";

/**
 * v0.9.0 Teil K: Video-Dienst (eigener Container `video-worker`, gleiches Image mit FFmpeg). Holt alle 10 Sekunden das nächste
 * hochgeladene Video und wandelt es um; mehrere Dienste dürfen parallel laufen. Beenden mit SIGTERM wartet den Lauf nicht ab:
 * ein abgebrochener Lauf wird nach 6 Stunden neu versucht. Mit `--once`: alle wartenden Videos umwandeln, dann beenden (Tests, Wartung).
 */
const cfg = loadConfig();
const { db, pool } = createDb(cfg.DATABASE_URL);
const storage = videoStorageFrom(cfg);
await ensureDirs(storage);
const once = process.argv.includes("--once");
let stop = false;
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { stop = true; void pool.end().finally(() => process.exit(0)); });
console.log(`Video-Dienst läuft (Ordner ${cfg.VIDEO_DIR}${cfg.VIDEO_STORAGE === "s3" ? `, Speicher S3-Bucket ${cfg.S3_BUCKET}` : ""})`);
while (!stop) {
  try {
    const id = await processNextVideo(db, storage, { ffmpeg: cfg.FFMPEG_PATH, ffprobe: cfg.FFPROBE_PATH });
    if (id) { console.log(`Video ${id} bearbeitet`); continue; }
    if (once) break;
  } catch (e) {
    console.error("Video-Dienst:", e);
    if (once) { process.exitCode = 1; break; }
  }
  await new Promise((r) => setTimeout(r, 10_000));
}
await pool.end();
