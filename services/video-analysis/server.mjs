// #55 Video III: Analyse-Dienst (docs/Video-Analyse.md). Bekommt einzelne Bilder, gibt Boxen zurück, speichert nichts und protokolliert
// keine Inhalte. Wer etwas anderes einsetzen will, baut nur die beiden Adressen /v1/model und /v1/detect nach.
import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import ort from "onnxruntime-node";
import { readOutput, readPpm, toInput } from "./detect.mjs";

const env = process.env;
const secret = env.VIDEO_ANALYSIS_SECRET ?? "";
if (secret.length < 32) { console.error("VIDEO_ANALYSIS_SECRET fehlt oder hat weniger als 32 Zeichen."); process.exit(1); }
const MAX_BYTES = 16 * 1024 * 1024;
const session = await ort.InferenceSession.create(env.MODEL_FILE ?? "model.onnx", {
  executionProviders: (env.PROVIDERS ?? "cpu").split(","), intraOpNumThreads: Number(env.THREADS ?? 0),
});
const [, , height, width] = session.inputMetadata[0].shape;
const classes = session.outputMetadata[0].shape[2] - 5;
// Standard: Klasse 0 der COCO-Klassen ist „person“, alle anderen (Hund, Auto, …) werden verworfen.
const labels = (env.MODEL_LABELS ?? "person").split(",").map((x) => x.trim() || null);
const model = { api: 1, name: env.MODEL_NAME ?? "YOLOX-s", license: env.MODEL_LICENSE ?? "Apache-2.0", width, height, labels: labels.filter(Boolean) };

const hash = (v) => createHash("sha256").update(v).digest();
const allowed = (req) => timingSafeEqual(hash(req.headers.authorization ?? ""), hash(`Bearer ${secret}`));
const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

async function body(req) {
  const parts = [];
  let n = 0;
  for await (const p of req) { n += p.length; if (n > MAX_BYTES) return null; parts.push(p); }
  return Buffer.concat(parts);
}

createServer(async (req, res) => {
  try {
    if (req.url === "/health") return json(res, 200, { ok: true });
    if (!allowed(req)) return json(res, 401, { error: "unauthorized" });
    if (req.method === "GET" && req.url === "/v1/model") return json(res, 200, model);
    if (req.method !== "POST" || req.url !== "/v1/detect") return json(res, 404, { error: "not found" });
    const raw = await body(req), image = raw && readPpm(raw);
    if (!image || image.width > width || image.height > height) return json(res, 400, { error: `PPM (P6), max. ${width}x${height}` });
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", toInput(image, width, height), [1, 3, height, width]) });
    json(res, 200, { detections: readOutput(out[session.outputNames[0]].data, { classes, inputWidth: width, inputHeight: height, width: image.width, height: image.height, labels, minScore: Number(env.MIN_SCORE ?? 0.35) }) });
  } catch (e) { console.error(String(e)); if (!res.headersSent) json(res, 500, { error: "failed" }); else res.destroy(); }
}).listen(Number(env.PORT ?? 8095), env.HOST ?? "127.0.0.1", () => console.log(`Analyse-Dienst läuft: ${model.name}, ${width}x${height}, ${model.labels.join(", ")}`));
