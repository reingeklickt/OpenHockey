import { VIDEO_ANALYSIS_LABELS } from "@openhockey/shared";
import { z } from "zod";

/**
 * #55 Video III: Erkennung in einzelnen Bildern über einen austauschbaren Dienst (Adapter-Grundsatz). Der Dienst sieht nur das Bild:
 * keinen Verein, kein Team, keinen Namen und keine Stelle im Video. Eigene Umsetzung: services/video-analysis.
 */
export interface VideoAnalyzer {
  /** Modell, größtes Bild und was es erkennt. */
  model(): Promise<AnalysisModel>;
  /** Funde in einem Bild (PPM, P6). */
  detect(image: Buffer): Promise<Detection[]>;
}

const modelSchema = z.object({
  api: z.literal(1), name: z.string().min(1).max(100), width: z.number().int().min(32).max(4096), height: z.number().int().min(32).max(4096),
  labels: z.array(z.enum(VIDEO_ANALYSIS_LABELS)).min(1).max(VIDEO_ANALYSIS_LABELS.length),
});
export type AnalysisModel = z.infer<typeof modelSchema>;
const part = z.number().min(0).max(1);
const detectionSchema = z.object({ label: z.enum(VIDEO_ANALYSIS_LABELS), score: part, box: z.tuple([part, part, part, part]) });
export type Detection = z.infer<typeof detectionSchema>;
const foundSchema = z.object({ detections: z.array(detectionSchema).max(1000) });

const TIMEOUT_MS = 60_000;

export function httpVideoAnalyzer(url: string, secret: string): VideoAnalyzer {
  const call = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const res = await fetch(`${url}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...init.headers, authorization: `Bearer ${secret}` } });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  return {
    model: async () => modelSchema.parse(await call("/v1/model")),
    detect: async (image) => foundSchema.parse(await call("/v1/detect", { method: "POST", body: new Uint8Array(image), headers: { "content-type": "image/x-portable-pixmap" } })).detections,
  };
}
