import sharp from "sharp";
import { invalidInput } from "./http";

/** Längste Kante nach dem Verkleinern. */
export const IMAGE_MAX_EDGE = 1600;
/** Höchstens so viele Bildpunkte im Original (gegen „Dekompressionsbomben“). */
const MAX_INPUT_PIXELS = 40_000_000;
const ALLOWED = new Set(["jpeg", "png", "webp"]);

/**
 * M13 (D1, Nico 16.12.): Bild einer Übung umwandeln. Der Typ wird an den Bytes erkannt, nicht am Header;
 * erlaubt sind JPG, PNG und WebP (kein SVG: könnte Skripte enthalten). Ausgabe immer WebP, ausgerichtet nach EXIF,
 * höchstens 1600 px, ohne Metadaten (sharp übernimmt EXIF/GPS nur mit `withMetadata`, das hier bewusst fehlt).
 * Eine Stelle, damit M16 die Ablage später an einen Dateispeicher hängen kann.
 */
export async function toExerciseImage(input: Buffer): Promise<{ bytes: Buffer; width: number; height: number; mime: "image/webp" }> {
  if (!input?.length) throw invalidInput("Kein Bild erhalten");
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()).format;
  } catch {
    throw invalidInput("Kein Bild erkannt (JPG, PNG oder WebP)");
  }
  if (!format || !ALLOWED.has(format)) throw invalidInput("Kein Bild erkannt (JPG, PNG oder WebP)");
  try {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
      .rotate()
      .resize({ width: IMAGE_MAX_EDGE, height: IMAGE_MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: data, width: info.width, height: info.height, mime: "image/webp" };
  } catch {
    throw invalidInput("Bild konnte nicht gelesen werden");
  }
}
