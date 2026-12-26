import { z } from "zod";

/**
 * Spielvorbereitung zu einem Spiel (Modul `games`): Notizen zum Gegner und eigener Plan nur für den Trainerstab, dazu Hinweise,
 * die das Team sieht, sobald sie freigegeben sind.
 */
export const GAME_PREP_MAX_TEXT = 4000;
/** So viele frühere Spiele gegen denselben Gegner zeigt die Vorbereitung. */
export const GAME_PREP_HISTORY = 10;

const text = z.string().trim().max(GAME_PREP_MAX_TEXT);
export const gamePrepSchema = z.object({
  opponentNotes: text,
  plan: text,
  teamNote: text,
  shared: z.boolean(),
  /** Stand, den die Seite geladen hat (0 = noch keine Vorbereitung). Hat inzwischen jemand anders gespeichert, kommt 409. */
  revision: z.number().int().min(0),
}).strict().superRefine((v, ctx) => {
  if (v.shared && !v.teamNote) ctx.addIssue({ code: "custom", path: ["teamNote"], message: "Ohne Hinweise gibt es nichts freizugeben" });
});
export type GamePrepInput = z.infer<typeof gamePrepSchema>;

/** Gegner gleich, auch wenn Groß- und Kleinschreibung oder Leerzeichen anders sind. */
export const opponentKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
