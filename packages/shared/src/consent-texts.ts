import { z } from "zod";
import { HEALTH_PURPOSE } from "./health";
import { VIDEO_PURPOSE } from "./video";
import type { SensitivePurpose } from "./wellness";

export type ConsentPurpose = SensitivePurpose | typeof HEALTH_PURPOSE | typeof VIDEO_PURPOSE;

/**
 * Aktuelle Fassung des Einwilligungstexts je Zweck. Sie steht mit in `consents.text_version`, damit später belegbar ist, welchem
 * Text jemand zugestimmt hat. Die Texte selbst stehen in den Sprachdateien; jede Fassung liegt zusätzlich unveränderlich unter
 * `packages/shared/consent-texts/<zweck>/v<n>.<sprache>.txt` (Doppelpunkt im Zweck als Unterstrich).
 *
 * Text ändern: Nummer hier erhöhen, neue Dateien `v<n+1>.de.txt` und `v<n+1>.en.txt` anlegen, alte nie ändern oder löschen.
 * `consent-texts.test.ts` schlägt sonst fehl. Bestehende Einwilligungen gelten weiter.
 */
export const CONSENT_TEXT_VERSIONS: Record<ConsentPurpose, number> = {
  wellness: 2,
  load: 2,
  "fitness:csv": 1,
  "fitness:polar": 1,
  vital: 1,
  [HEALTH_PURPOSE]: 1,
  [VIDEO_PURPOSE]: 2,
};

/** Wo Titel und Text eines Zwecks in den Sprachdateien stehen. */
export const CONSENT_TEXT_KEYS: Record<ConsentPurpose, { title: string; text: string }> = {
  wellness: { title: "wellness.zweck.wellness.titel", text: "wellness.zweck.wellness.text" },
  load: { title: "wellness.zweck.load.titel", text: "wellness.zweck.load.text" },
  "fitness:csv": { title: "wellness.zweck.fitness_csv.titel", text: "wellness.zweck.fitness_csv.text" },
  "fitness:polar": { title: "wellness.zweck.fitness_polar.titel", text: "wellness.zweck.fitness_polar.text" },
  vital: { title: "wellness.zweck.vital.titel", text: "wellness.zweck.vital.text" },
  [HEALTH_PURPOSE]: { title: "gesundheit.einwilligungTitel", text: "gesundheit.einwilligungText" },
  [VIDEO_PURPOSE]: { title: "video.einwilligungTitel", text: "video.einwilligungText" },
};

/** Die Oberfläche schickt mit, welche Fassung sie angezeigt hat. */
export const consentGrantSchema = z.object({ textVersion: z.number().int().positive() });
