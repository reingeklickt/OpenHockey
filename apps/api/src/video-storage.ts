import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { isUuid } from "./http";

/**
 * v0.9.0 Teil K: Video-Speicher (Adapter-Grundsatz). Dateisystem (`VIDEO_DIR`, Standard) oder #172 S3-kompatibler Speicher
 * (`VIDEO_STORAGE=s3`, z. B. selbst gehostet). Uploads und die Umwandlung laufen immer in `VIDEO_DIR`; beim S3-Speicher legt
 * `publish` die fertigen Dateien danach in den Bucket und räumt den Ordner auf. Aufbau (Ordner bzw. Schlüssel):
 *   uploads/<videoId>        Original während Upload und Umwandlung (tus legt dazu <videoId>.json ab)
 *   hls/<videoId>/master.m3u8, poster.jpg, 720p/index.m3u8, 720p/seg_00000.ts, …
 * Pfade entstehen nur aus geprüften Ids und einer festen Liste erlaubter Dateinamen (kein Pfad aus der Anfrage).
 */
export interface VideoStorage {
  readonly uploadDir: string;
  uploadPath(videoId: string): string;
  /** Ordner, in den die Umwandlung schreibt (beim S3-Speicher nur vorübergehend). */
  hlsDir(videoId: string): string;
  /** Nach erfolgreicher Umwandlung: Dateien an ihren endgültigen Ort bringen (Dateisystem: nichts zu tun). */
  publish(videoId: string): Promise<void>;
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
    async publish() { /* liegt schon an seinem Platz */ },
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

/** Alle Dateien unter einem Ordner, relativ und mit „/“ (für die Schlüssel im Bucket). */
async function filesUnder(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

export interface S3VideoConfig { bucket: string; prefix: string }

/** Teil von `S3Client`, den der Speicher braucht (Tests geben einen Ersatz im Speicher). */
export interface S3Like { send(command: any): Promise<any> }

const CONTENT_TYPE = (f: string) => (f.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : f.endsWith(".ts") ? "video/mp2t" : "image/jpeg");

/**
 * #172: S3-kompatibler Speicher (selbst gehostet oder bei einem Anbieter) über `@aws-sdk/client-s3` (Apache-2.0).
 * Schlüssel `<prefix>hls/<videoId>/<datei>`; nur erlaubte Dateinamen (HLS_FILE). Zugangsdaten je Instanz aus der Umgebung.
 * Löschen entfernt alle Schlüssel unter `hls/<videoId>/` (Löschfristen wie beim Dateisystem, retention.ts).
 */
export function s3VideoStorage(root: string, cfg: S3VideoConfig, client: S3Like): VideoStorage {
  const local = fileVideoStorage(root);
  const id = (v: string) => { if (!isUuid(v)) throw new Error("Ungültige Video-Id"); return v.toLowerCase(); };
  const key = (v: string, f: string) => `${cfg.prefix}hls/${id(v)}/${f}`;
  const missing = (e: any) => e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404;
  async function get(v: string, f: string) {
    if (!HLS_FILE.test(f)) return null;
    try { return await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key(v, f) })); }
    catch (e) { if (missing(e)) return null; throw e; }
  }
  return {
    uploadDir: local.uploadDir,
    uploadPath: local.uploadPath,
    hlsDir: local.hlsDir,
    async publish(v) {
      const dir = local.hlsDir(v);
      const files = (await filesUnder(dir)).filter((f) => HLS_FILE.test(f));
      // Wiedergabelisten zuletzt: erst wenn alle Abschnitte liegen, verweist eine Liste auf sie.
      files.sort((a, b) => Number(a.endsWith(".m3u8")) - Number(b.endsWith(".m3u8")) || a.localeCompare(b));
      for (const f of files) {
        const p = path.join(dir, f);
        const st = await stat(p);
        await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key(v, f), Body: createReadStream(p), ContentLength: st.size, ContentType: CONTENT_TYPE(f) }));
      }
      await rm(dir, { recursive: true, force: true });
    },
    async readText(v, f) {
      const r = await get(v, f);
      return r?.Body ? await r.Body.transformToString("utf8") : null;
    },
    async open(v, f) {
      const r = await get(v, f);
      if (!r?.Body) return null;
      return { stream: r.Body as Readable, size: Number(r.ContentLength ?? 0) };
    },
    removeUpload: local.removeUpload,
    async remove(v) {
      await local.remove(v);
      const Prefix = `${cfg.prefix}hls/${id(v)}/`;
      // Erst alle Schlüssel sammeln, dann löschen (Löschen während des Blätterns verschiebt bei manchen Speichern die Seiten).
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix, ContinuationToken: token }));
        keys.push(...(page.Contents ?? []).map((o: any) => o.Key as string));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      for (let i = 0; i < keys.length; i += 1000) {
        const r = await client.send(new DeleteObjectsCommand({ Bucket: cfg.bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
        // S3 antwortet auch dann mit 200, wenn einzelne Schlüssel nicht gelöscht wurden (z. B. fehlendes Recht).
        if (r?.Errors?.length) throw new Error(`S3 DeleteObjects failed: ${r.Errors.length} keys (${r.Errors[0].Code ?? "unknown"})`);
      }
    },
  };
}

/** Speicher nach Konfiguration: `VIDEO_STORAGE=s3` mit den S3_*-Angaben, sonst das Dateisystem. */
export function videoStorageFrom(cfg: {
  VIDEO_DIR: string; VIDEO_STORAGE: "file" | "s3"; S3_ENDPOINT?: string; S3_REGION: string; S3_BUCKET?: string; S3_PREFIX: string;
  S3_ACCESS_KEY_ID?: string; S3_SECRET_ACCESS_KEY?: string; S3_FORCE_PATH_STYLE: boolean;
}): VideoStorage {
  if (cfg.VIDEO_STORAGE !== "s3") return fileVideoStorage(cfg.VIDEO_DIR);
  const client = new S3Client({
    region: cfg.S3_REGION, endpoint: cfg.S3_ENDPOINT, forcePathStyle: cfg.S3_FORCE_PATH_STYLE,
    credentials: cfg.S3_ACCESS_KEY_ID && cfg.S3_SECRET_ACCESS_KEY ? { accessKeyId: cfg.S3_ACCESS_KEY_ID, secretAccessKey: cfg.S3_SECRET_ACCESS_KEY } : undefined,
  });
  return s3VideoStorage(cfg.VIDEO_DIR, { bucket: cfg.S3_BUCKET!, prefix: cfg.S3_PREFIX }, client);
}
