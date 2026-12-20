import { createReadStream } from "node:fs";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { isUuid } from "./http";

/**
 * v0.9.0 Teil K: Video-Speicher. Eine Schnittstelle, damit später ein S3-kompatibler Speicher dazukommen kann (Adapter-Grundsatz);
 * mitgeliefert ist das Dateisystem (`VIDEO_DIR`). Aufbau:
 *   uploads/<videoId>        Original während Upload und Umwandlung (tus legt dazu <videoId>.json ab)
 *   hls/<videoId>/master.m3u8, poster.jpg, 720p/index.m3u8, 720p/seg_00000.ts, …
 * Pfade entstehen nur aus geprüften Ids und einer festen Liste erlaubter Dateinamen (kein Pfad aus der Anfrage).
 */
export interface VideoStorage {
  readonly uploadDir: string;
  uploadPath(videoId: string): string;
  hlsDir(videoId: string): string;
  readText(videoId: string, file: string): Promise<string | null>;
  open(videoId: string, file: string): Promise<{ stream: Readable; size: number } | null>;
  removeUpload(videoId: string): Promise<void>;
  remove(videoId: string): Promise<void>;
}

/** Erlaubte Dateien unter hls/<id>/ (sonst 404). */
export const HLS_FILE = /^(master\.m3u8|poster\.jpg|(720p|360p)\/(index\.m3u8|seg_\d{5}\.ts))$/;

export function fileVideoStorage(root: string): VideoStorage {
  const base = path.resolve(root);
  const uploadDir = path.join(base, "uploads");
  const id = (v: string) => { if (!isUuid(v)) throw new Error("Ungültige Video-Id"); return v.toLowerCase(); };
  const file = (v: string, f: string) => { if (!HLS_FILE.test(f)) return null; return path.join(base, "hls", id(v), f); };
  return {
    uploadDir,
    uploadPath: (v) => path.join(uploadDir, id(v)),
    hlsDir: (v) => path.join(base, "hls", id(v)),
    async readText(v, f) {
      const p = file(v, f);
      if (!p) return null;
      try { return await readFile(p, "utf8"); } catch { return null; }
    },
    async open(v, f) {
      const p = file(v, f);
      if (!p) return null;
      try {
        const st = await stat(p);
        if (!st.isFile()) return null;
        return { stream: createReadStream(p), size: st.size };
      } catch { return null; }
    },
    async removeUpload(v) {
      await rm(path.join(uploadDir, id(v)), { force: true });
      await rm(path.join(uploadDir, `${id(v)}.json`), { force: true });
    },
    async remove(v) {
      await this.removeUpload(v);
      await rm(path.join(base, "hls", id(v)), { recursive: true, force: true });
    },
  };
}

export async function ensureDirs(s: VideoStorage) {
  await mkdir(s.uploadDir, { recursive: true });
}
