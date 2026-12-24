import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config";
import { s3VideoStorage, videoStorageFrom, type S3Like } from "./video-storage";

/** #172: S3-Speicher gegen einen Ersatz im Speicher (gleiche Befehle wie ein echter Bucket). */
function memoryS3() {
  const objects = new Map<string, { body: Buffer; type?: string }>();
  const calls: string[] = [];
  const client: S3Like = {
    async send(cmd: any) {
      const name = cmd.constructor.name as string;
      const i = cmd.input;
      calls.push(`${name} ${i.Key ?? i.Prefix ?? ""}`);
      if (i.Bucket !== "videos") throw Object.assign(new Error("NoSuchBucket"), { name: "NoSuchBucket" });
      if (name === "PutObjectCommand") {
        const chunks: Buffer[] = [];
        for await (const c of i.Body as Readable) chunks.push(Buffer.from(c));
        objects.set(i.Key, { body: Buffer.concat(chunks), type: i.ContentType });
        return {};
      }
      if (name === "GetObjectCommand") {
        const o = objects.get(i.Key);
        if (!o) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
        return { ContentLength: o.body.length, Body: Object.assign(Readable.from([o.body]), { transformToString: async () => o.body.toString("utf8") }) };
      }
      if (name === "ListObjectsV2Command") {
        const all = [...objects.keys()].filter((k) => k.startsWith(i.Prefix)).sort();
        const start = i.ContinuationToken ? Number(i.ContinuationToken) : 0;
        const page = all.slice(start, start + 2); // kleine Seiten, damit das Weiterblättern geprüft wird
        const more = start + 2 < all.length;
        return { Contents: page.map((Key) => ({ Key })), IsTruncated: more, NextContinuationToken: more ? String(start + 2) : undefined };
      }
      if (name === "DeleteObjectsCommand") { for (const o of i.Delete.Objects) objects.delete(o.Key); return {}; }
      throw new Error(`unerwartet: ${name}`);
    },
  };
  return { client, objects, calls };
}

const V = "6f0c1e3a-1b2c-4d5e-8f90-123456789abc";
const W = "7a0c1e3a-1b2c-4d5e-8f90-123456789abc";
let root: string;
beforeAll(async () => { root = await mkdtemp(path.join(tmpdir(), "oh-s3-")); });
afterAll(() => rm(root, { recursive: true, force: true }));

async function fakeHls(dir: string) {
  await mkdir(path.join(dir, "720p"), { recursive: true });
  await writeFile(path.join(dir, "master.m3u8"), "#EXTM3U\n720p/index.m3u8\n");
  await writeFile(path.join(dir, "poster.jpg"), Buffer.from([0xff, 0xd8]));
  await writeFile(path.join(dir, "720p", "index.m3u8"), "#EXTM3U\nseg_00000.ts\n");
  await writeFile(path.join(dir, "720p", "seg_00000.ts"), Buffer.alloc(1000, 1));
  await writeFile(path.join(dir, "fremd.sh"), "rm -rf /"); // nicht erlaubt, darf nicht in den Bucket
}

describe("#172 S3-kompatibler Video-Speicher", () => {
  it("legt die umgewandelten Dateien in den Bucket (Listen zuletzt), liest sie und räumt den Ordner auf", async () => {
    const m = memoryS3();
    const st = s3VideoStorage(root, { bucket: "videos", prefix: "oh/" }, m.client);
    await fakeHls(st.hlsDir(V));
    await st.publish(V);
    expect([...m.objects.keys()].sort()).toEqual([`oh/hls/${V}/720p/index.m3u8`, `oh/hls/${V}/720p/seg_00000.ts`, `oh/hls/${V}/master.m3u8`, `oh/hls/${V}/poster.jpg`]);
    const puts = m.calls.filter((c) => c.startsWith("Put"));
    expect(puts.slice(-2).every((c) => c.endsWith(".m3u8"))).toBe(true);
    expect(m.objects.get(`oh/hls/${V}/720p/seg_00000.ts`)!.type).toBe("video/mp2t");
    await expect(readdir(path.join(root, "hls"))).resolves.toEqual([]);
    expect(await st.readText(V, "master.m3u8")).toContain("720p/index.m3u8");
    const f = await st.open(V, "720p/seg_00000.ts");
    expect(f!.size).toBe(1000);
    expect(await st.open(V, "720p/seg_00001.ts")).toBeNull();
    expect(await st.readText(V, "../../etc/passwd")).toBeNull();
    expect(() => st.hlsDir("../x")).toThrow();
  });

  it("Löschen entfernt alle Schlüssel des Videos (über mehrere Seiten), andere bleiben", async () => {
    const m = memoryS3();
    const st = s3VideoStorage(root, { bucket: "videos", prefix: "" }, m.client);
    await fakeHls(st.hlsDir(V)); await st.publish(V);
    await fakeHls(st.hlsDir(W)); await st.publish(W);
    await st.remove(V);
    expect([...m.objects.keys()].every((k) => k.startsWith(`hls/${W}/`))).toBe(true);
    expect(m.objects.size).toBe(4);
  });

  it("Löschen meldet einen Fehler, wenn S3 einzelne Schlüssel ablehnt (Antwort 200 mit Errors)", async () => {
    const m = memoryS3();
    const client: S3Like = { send: async (cmd) => cmd.constructor.name === "DeleteObjectsCommand" ? { Errors: [{ Key: "x", Code: "AccessDenied" }] } : m.client.send(cmd) };
    const st = s3VideoStorage(root, { bucket: "videos", prefix: "" }, client);
    await fakeHls(st.hlsDir(V)); await st.publish(V);
    await expect(st.remove(V)).rejects.toThrow(/AccessDenied/);
  });

  it("Konfiguration: s3 braucht Bucket, Schlüssel nur paarweise, Endpunkt mit https", () => {
    const base = { DATABASE_URL: "postgres://x/y", APP_SECRET: "test-secret-1234567890" };
    expect(() => loadConfig({ ...base, VIDEO_STORAGE: "s3" } as any)).toThrow(/S3_BUCKET/);
    expect(() => loadConfig({ ...base, VIDEO_STORAGE: "s3", S3_BUCKET: "v", S3_ACCESS_KEY_ID: "a" } as any)).toThrow(/nur zusammen/);
    expect(() => loadConfig({ ...base, VIDEO_STORAGE: "s3", S3_BUCKET: "v", S3_ENDPOINT: "http://speicher.example.org" } as any)).toThrow(/https/);
    expect(() => loadConfig({ ...base, VIDEO_STORAGE: "s3", S3_BUCKET: "v", S3_PREFIX: "../" } as any)).toThrow(/S3_PREFIX/);
    const c = loadConfig({ ...base, VIDEO_STORAGE: "s3", S3_BUCKET: "v", S3_ENDPOINT: "http://speicher:9000", S3_FORCE_PATH_STYLE: "1", S3_PREFIX: "openhockey/" } as any);
    expect(c).toMatchObject({ VIDEO_STORAGE: "s3", S3_FORCE_PATH_STYLE: true, S3_PREFIX: "openhockey/" });
    expect(typeof videoStorageFrom(c).publish).toBe("function");
    expect(loadConfig(base as any).VIDEO_STORAGE).toBe("file");
  });
});
