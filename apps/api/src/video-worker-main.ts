import { createDb } from "@openhockey/db";
import { loadConfig } from "./config";
import { videoStorageFrom, ensureDirs } from "./video-storage";
import { httpVideoAnalyzer } from "./adapters/video-analysis";
import { processNextAnalysis } from "./video-analysis";
import { processNextVideo } from "./video-worker";

/**
 * v0.9.0 Teil K: Video-Dienst (eigener Container `video-worker`, gleiches Image mit FFmpeg). Holt alle 10 Sekunden das nächste
 * hochgeladene Video und wandelt es um; mehrere Dienste dürfen parallel laufen. Beenden mit SIGTERM wartet den Lauf nicht ab:
 * ein abgebrochener Lauf wird nach 6 Stunden neu versucht. Mit `--once`: alle wartenden Videos umwandeln, dann beenden (Tests, Wartung).
 * #55: Ist ein Analyse-Dienst eingerichtet (VIDEO_ANALYSIS_URL), läuft daneben die automatische Erkennung; sie hält die Umwandlung nicht auf.
 */
const cfg = loadConfig();
const { db, pool } = createDb(cfg.DATABASE_URL);
const storage = videoStorageFrom(cfg);
await ensureDirs(storage);
const once = process.argv.includes("--once");
let stop = false;
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { stop = true; void pool.end().finally(() => process.exit(0)); });
console.log(`Video-Dienst läuft (Ordner ${cfg.VIDEO_DIR}${cfg.VIDEO_STORAGE === "s3" ? `, Speicher S3-Bucket ${cfg.S3_BUCKET}` : ""})`);

/** Arbeitet eine Warteschlange ab, bis der Dienst endet (mit `--once`: bis sie leer ist). */
async function loop(name: string, next: () => Promise<string | null>) {
  while (!stop) {
    try {
      const id = await next();
      if (id) { console.log(`${name} ${id} bearbeitet`); continue; }
      if (once) return;
    } catch (e) {
      console.error(`${name}:`, e);
      if (once) { process.exitCode = 1; return; }
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
}
const convert = () => loop("Video", () => processNextVideo(db, storage, { ffmpeg: cfg.FFMPEG_PATH, ffprobe: cfg.FFPROBE_PATH }));
const analyzer = cfg.VIDEO_ANALYSIS_URL ? httpVideoAnalyzer(cfg.VIDEO_ANALYSIS_URL, cfg.VIDEO_ANALYSIS_SECRET!) : null;
const analyze = async () => { if (analyzer) await loop("Erkennung", () => processNextAnalysis(db, storage, cfg.FFMPEG_PATH, analyzer)); };
if (once) { await convert(); await analyze(); } else await Promise.all([convert(), analyze()]);
await pool.end();
