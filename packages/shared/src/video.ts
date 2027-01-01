import { z } from "zod";

/**
 * v0.9.0 Teil K–M Video I (Modul `video`, Standard aus, braucht `games`, Plan docs/v0.9.0-Plan.md). Videos liegen nie öffentlich:
 * hochladen per tus (fortsetzbar), umwandeln im eigenen Dienst `video-worker` (FFmpeg, HLS in 720p und 360p), abspielen nur mit
 * kurzlebigem, signiertem Link. Spieler und Eltern sehen nur, was mit ihnen, ihrem Team oder ihrer Gruppe geteilt ist.
 * Bild- und Videoaufnahmen sind personenbezogen (#49): Spieler an Marker hängen und persönlich teilen nur mit Einwilligung.
 */
export const VIDEO_PURPOSE = "video";
export const VIDEO_STATUSES = ["uploading", "queued", "processing", "ready", "failed"] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];
/** Größte einzelne Datei (ein Spiel in guter Qualität passt). */
export const VIDEO_MAX_BYTES = 16 * 1024 ** 3;
/** Standard-Kontingent je Verein in GB und Löschfrist in Monaten nach dem Hochladen (je Verein einstellbar). */
export const VIDEO_DEFAULT_QUOTA_GB = 50;
/** Rechtsprüfung 21.12.: kürzeste Frist als Standard (Speicherbegrenzung, Art. 5 Abs. 1 lit. e DSGVO), der Verein kann bis 12 verlängern. */
export const VIDEO_DEFAULT_RETENTION_MONTHS = 6;
export const VIDEO_MAX_RETENTION_MONTHS = 12;
/**
 * Rechtsprüfung 21.12.: Unter diesem Alter trägt das berechtigte Interesse die Aufnahme nicht. Ein Video für ein Team mit
 * jüngeren Spielern lässt sich nur anlegen, wenn für jeden von ihnen die Video-Einwilligung gilt.
 */
export const VIDEO_CONSENT_AGE = 14;
/** So viele Tage hat der Trainerstab nach einem Widerruf unter 14 je Video, danach ist es gesperrt. */
export const VIDEO_REVIEW_DAYS = 14;
/** Abspiel-Link gilt so lange. Ein längeres Video holt sich beim Abspielen einen neuen, der Server prüft dann die Rechte erneut (#483). */
export const VIDEO_TOKEN_TTL_MS = 60 * 60_000;
/** Länge eines HLS-Abschnitts in Sekunden (gleich in allen Qualitäten, damit Clips überall gleich geschnitten sind). */
export const VIDEO_SEGMENT_SEC = 6;
export const VIDEO_RENDITIONS = [
  { name: "720p", height: 720, videoKbps: 2800, audioKbps: 128 },
  { name: "360p", height: 360, videoKbps: 800, audioKbps: 96 },
] as const;
export const VIDEO_SHARE_OBJECTS = ["video", "clip", "playlist"] as const;
export type VideoShareObject = (typeof VIDEO_SHARE_OBJECTS)[number];
export const VIDEO_SHARE_TARGETS = ["team", "group", "player"] as const;
export type VideoShareTarget = (typeof VIDEO_SHARE_TARGETS)[number];

/**
 * Vorlage der Knopfleiste (beim ersten Aufruf je Verein angelegt, danach frei änderbar). `key` ist fest und sprachneutral,
 * die Beschriftung kommt beim Anlegen aus der Sprache der Person, die die Leiste zuerst öffnet.
 */
export const VIDEO_BUTTON_TEMPLATE = [
  { key: "goal", color: "#2e7d32", leadMs: 10_000, lagMs: 5_000 },
  { key: "shot", color: "#1565c0", leadMs: 6_000, lagMs: 4_000 },
  { key: "faceoff", color: "#6a1b9a", leadMs: 3_000, lagMs: 6_000 },
  { key: "penalty", color: "#c62828", leadMs: 8_000, lagMs: 4_000 },
  { key: "power_play", color: "#ef6c00", leadMs: 5_000, lagMs: 20_000 },
] as const;
export const VIDEO_BUTTON_LABELS: Record<"de" | "en", Record<(typeof VIDEO_BUTTON_TEMPLATE)[number]["key"], string>> = {
  de: { goal: "Tor", shot: "Schuss", faceoff: "Bully", penalty: "Strafe", power_play: "Überzahl" },
  en: { goal: "Goal", shot: "Shot", faceoff: "Faceoff", penalty: "Penalty", power_play: "Power play" },
};
/** Spielereignisse, die beim Übernehmen aus dem Spielbericht zu einem Knopf der Vorlage werden. */
export const GAME_EVENT_BUTTON: Record<string, string> = { goal: "goal", shot: "shot", faceoff: "faceoff", penalty: "penalty" };

const text = (max: number) => z.string().trim().max(max);
const ms = z.number().int().min(0).max(24 * 60 * 60_000);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Farbe als #RRGGBB");
const uuid = z.string().uuid();

export const videoCreateSchema = z.object({
  title: text(120).min(1, "Titel fehlt"),
  gameId: uuid.nullable().optional(),
  bytes: z.number().int().min(1).max(VIDEO_MAX_BYTES, "Die Datei ist zu groß"),
  /** Geschnittene Fassung von `videoId`: Die Kinder in `cutOut` (alle mit offener Prüfung) sind darin nicht mehr zu erkennen. */
  replaces: z.object({ videoId: uuid, cutOut: z.array(uuid).min(1).max(100) }).strict().optional(),
}).strict();
export const videoPatchSchema = z.object({ title: text(120).min(1, "Titel fehlt") }).strict();
export const videoButtonSchema = z.object({
  label: text(40).min(1, "Beschriftung fehlt"),
  color: hex,
  leadMs: z.number().int().min(0).max(60_000),
  lagMs: z.number().int().min(0).max(60_000),
}).strict();
export const videoButtonPatchSchema = videoButtonSchema.partial().extend({ archived: z.boolean().optional() }).strict();
export const videoMarkerSchema = z.object({
  atMs: ms,
  buttonId: uuid,
  note: text(200).default(""),
  playerIds: z.array(uuid).max(10).default([]),
}).strict();
export const videoMarkerPatchSchema = z.object({
  atMs: ms.optional(),
  note: text(200).optional(),
  playerIds: z.array(uuid).max(10).optional(),
}).strict();
export const videoClipSchema = z.object({
  title: text(120).min(1, "Titel fehlt"),
  startMs: ms,
  endMs: ms,
  markerId: uuid.nullable().optional(),
}).strict().refine((v) => v.endMs > v.startMs, { message: "Das Ende muss nach dem Anfang liegen", path: ["endMs"] })
  .refine((v) => v.endMs - v.startMs <= 10 * 60_000, { message: "Ein Clip ist höchstens 10 Minuten lang", path: ["endMs"] });
/**
 * #54 Video II: Zeichnung im Standbild. Koordinaten relativ zum Bild (0 bis 1), damit sie auf jedem Bildschirm und in jeder
 * Qualität passen. Formen: Pfeil und Linie (zwei Punkte), Kreis (Mitte und Rand), Laufweg (freie Linie, bis 200 Punkte), Text.
 */
export const VIDEO_DRAWING_COLORS = ["#ffffff", "#ffd60a", "#ff453a", "#30d158", "#0a84ff"] as const;
export const VIDEO_SHAPE_KINDS = ["arrow", "line", "circle", "path", "text"] as const;
const coord = z.number().min(0).max(1);
const point = z.tuple([coord, coord]);
const shapeBase = { color: z.enum(VIDEO_DRAWING_COLORS) };
export const videoShapeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("arrow"), from: point, to: point, ...shapeBase }).strict(),
  z.object({ kind: z.literal("line"), from: point, to: point, dashed: z.boolean().default(false), ...shapeBase }).strict(),
  z.object({ kind: z.literal("circle"), center: point, edge: point, ...shapeBase }).strict(),
  z.object({ kind: z.literal("path"), points: z.array(point).min(2).max(200), arrow: z.boolean().default(true), ...shapeBase }).strict(),
  z.object({ kind: z.literal("text"), at: point, text: text(60).min(1, "Text fehlt"), ...shapeBase }).strict(),
]);
export type VideoShape = z.infer<typeof videoShapeSchema>;
export const videoDrawingSchema = z.object({
  title: text(120).default(""),
  atMs: ms,
  shapes: z.array(videoShapeSchema).min(1, "Die Zeichnung ist leer").max(50),
}).strict();
export type VideoDrawingInput = z.infer<typeof videoDrawingSchema>;

/**
 * #55 Video III: automatische Erkennung (docs/Video-Analyse.md). Was der Analyse-Dienst melden darf; `person` ist jede Person im Bild,
 * auch Schiedsrichter und Zuschauer. Es gibt bewusst keine Rückennummern, Gesichter oder Namen.
 */
export const VIDEO_ANALYSIS_LABELS = ["person", "player", "goaltender", "referee", "puck"] as const;
export type VideoAnalysisLabel = (typeof VIDEO_ANALYSIS_LABELS)[number];
/** Abstand der untersuchten Bilder. */
export const VIDEO_ANALYSIS_STEP_MS = 1000;
/** Funde je Bild höchstens (die sichersten). */
export const VIDEO_ANALYSIS_MAX_FOUND = 60;
/** Ein Bild: je Fund [Nummer in `labels`, Sicherheit in Prozent, links, oben, Breite, Höhe], die Box in Tausendsteln des Bildes. */
export type VideoAnalysisFrame = number[][];
/** Personen im Bild (alles außer dem Puck). */
export const peopleIn = (frame: VideoAnalysisFrame, labels: readonly string[]) => frame.filter((f) => labels[f[0]!] !== "puck").length;

export const videoPlaylistSchema = z.object({ title: text(120).min(1, "Titel fehlt"), clipIds: z.array(uuid).max(100).default([]) }).strict();
export const videoCommentSchema = z.object({ body: text(2000).min(1, "Kommentar fehlt"), atMs: ms.nullable().optional() }).strict();
export const videoShareSchema = z.object({
  objectType: z.enum(VIDEO_SHARE_OBJECTS),
  objectId: uuid,
  targetType: z.enum(VIDEO_SHARE_TARGETS),
  targetId: uuid,
}).strict();
export const videoSettingsSchema = z.object({
  quotaGb: z.number().int().min(1).max(10_000),
  retentionMonths: z.number().int().min(1).max(VIDEO_MAX_RETENTION_MONTHS),
  /** #55: automatische Erkennung; fehlt die Angabe, bleibt sie, wie sie ist. */
  analysis: z.boolean().optional(),
}).strict();
/** Marker aus dem Spielbericht: Stelle im Video, an der jeder Abschnitt beginnt (Spieluhr läuft ab Abschnittsbeginn hoch). */
export const videoGameImportSchema = z.object({ periodStartsMs: z.array(ms.nullable()).min(1).max(5) }).strict();

/**
 * Stelle im Video für ein Spielereignis: Beginn des Abschnitts plus Spielzeit. Ohne Spielzeit oder ohne Abgleichpunkt
 * für den Abschnitt `null` (wird übersprungen). Unterbrechungen kennt die Spieluhr nicht, daher ist es eine Näherung.
 */
export function gameEventVideoMs(period: number, clockSec: number | null, periodStartsMs: readonly (number | null)[]): number | null {
  const start = periodStartsMs[period - 1];
  if (start === null || start === undefined || clockSec === null) return null;
  return start + clockSec * 1000;
}

/** Zeitfenster eines Clips aus einem Marker mit Vor- und Nachlauf des Knopfs, nie vor 0 und nie hinter dem Ende. */
export function clipWindow(atMs: number, leadMs: number, lagMs: number, durationMs: number | null): { startMs: number; endMs: number } {
  const startMs = Math.max(0, atMs - leadMs);
  const end = atMs + lagMs;
  return { startMs, endMs: Math.max(startMs + 1, durationMs ? Math.min(end, durationMs) : end) };
}

/**
 * Schneidet eine HLS-Wiedergabeliste (VOD) auf ein Zeitfenster zu: behalten werden alle Abschnitte, die das Fenster berühren.
 * Gibt die neue Liste, die erlaubten Abschnittsdateien und die Startzeit des ersten behaltenen Abschnitts zurück.
 * So bekommt ein geteilter Clip nur seine eigenen Abschnitte ausgeliefert, nie das ganze Video.
 */
export function cutHlsPlaylist(m3u8: string, startMs: number, endMs: number): { text: string; segments: Set<string>; firstStartMs: number } {
  const lines = m3u8.split(/\r?\n/);
  const head: string[] = [];
  const out: string[] = [];
  const segments = new Set<string>();
  let t = 0;
  let pending: { dur: number; tags: string[] } | null = null;
  let firstStartMs = -1;
  let firstIndex = 0;
  let index = 0;
  let inBody = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      inBody = true;
      pending = { dur: Number.parseFloat(line.slice(8)) * 1000, tags: [line] };
      continue;
    }
    if (line === "#EXT-X-ENDLIST") continue;
    if (line.startsWith("#")) {
      if (!inBody && !line.startsWith("#EXT-X-MEDIA-SEQUENCE")) head.push(line);
      else if (pending) pending.tags.push(line);
      continue;
    }
    if (!pending) continue;
    const t0 = t;
    const t1 = t + (Number.isFinite(pending.dur) ? pending.dur : 0);
    if (t1 > startMs && t0 < endMs) {
      if (firstStartMs < 0) { firstStartMs = t0; firstIndex = index; }
      out.push(...pending.tags, line);
      segments.add(line);
    }
    t = t1;
    index++;
    pending = null;
  }
  const text = [...head, `#EXT-X-MEDIA-SEQUENCE:${firstIndex}`, ...out, "#EXT-X-ENDLIST", ""].join("\n");
  return { text, segments, firstStartMs: Math.max(0, firstStartMs) };
}

/** Belegter Speicher in GB mit einer Nachkommastelle (Anzeige). */
export const bytesToGb = (b: number) => Math.round((b / 1024 ** 3) * 10) / 10;
