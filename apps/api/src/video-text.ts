import { and, eq, isNull, ne } from "drizzle-orm";
import type { VideoShape } from "@openhockey/shared";
import { schema as s, type Tx } from "@openhockey/db";

/**
 * Namen im Freitext der Videos (Titel, Notizen, Kommentare, Zeichnungen): für die Auskunft finden und die Namen anderer Spieler
 * schwärzen, beim Anonymisieren den eigenen Namen entfernen. Gesucht wird nach Vor- und Nachnamen als ganzes Wort (auch „Bens“),
 * ohne Groß-/Kleinschreibung. Spitznamen und Umschreibungen („die 17“) erkennt das nicht (docs/datenschutz/Loeschkonzept.md).
 */
export const NAME_REMOVED = "[entfernt]";

interface Name { firstName: string; lastName: string }

const words = (v: string) => v.normalize("NFC").trim().split(/\s+/).filter(Boolean);
const lower = (v: string) => v.toLocaleLowerCase("de");

/** Einzelne Namensteile: Vorname ganz und erstes Wort, Nachname ganz und letztes Wort („von der Heide“ → „Heide“, nie „der“). */
function parts(n: Name): string[] {
  const f = words(n.firstName), l = words(n.lastName);
  return [...new Set([f.join(" "), f[0], l.join(" "), l.at(-1)].filter((x): x is string => !!x && x.length > 1))];
}
function fullNames(n: Name): string[] {
  const f = words(n.firstName), l = words(n.lastName);
  if (!f.length || !l.length) return [];
  const firsts = [...new Set([f.join(" "), f[0]!])], last = l.join(" ");
  return firsts.flatMap((x) => [`${x} ${last}`, `${last} ${x}`, `${last}, ${x}`]);
}
function pattern(names: string[]): RegExp | null {
  if (!names.length) return null;
  const alt = [...new Set(names)].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt.join("|")})(?:['’]?s)?(?![\\p{L}\\p{N}])`, "giu");
}

/** Name eines Spielers. Einen Teil, den auch ein anderer Spieler des Vereins trägt, nur zusammen mit dem Rest: sonst träfe es den Falschen. */
export function ownName(player: Name, others: Name[]): RegExp | null {
  const shared = new Set(others.flatMap(parts).map(lower));
  return pattern([...fullNames(player), ...parts(player).filter((x) => !shared.has(lower(x)))]);
}
/** Namen aller anderen Spieler; Teile, die der Spieler selbst trägt, bleiben stehen. */
export function otherNames(player: Name, others: Name[]): RegExp | null {
  const own = new Set([...parts(player), ...fullNames(player)].map(lower));
  return pattern(others.flatMap((o) => [...fullNames(o), ...parts(o)]).filter((x) => !own.has(lower(x))));
}
export const redact = (text: string, names: RegExp | null) => (names ? text.normalize("NFC").replace(names, NAME_REMOVED) : text);
const mentions = (text: string, names: RegExp | null) => !!names && text.normalize("NFC").search(names) >= 0;

const otherPlayers = (tx: Tx, clubId: string, playerId: string) => tx.select({ firstName: s.players.firstName, lastName: s.players.lastName })
  .from(s.players).where(and(eq(s.players.clubId, clubId), ne(s.players.id, playerId), isNull(s.players.anonymizedAt)));

/** Alle Freitexte der Videos eines Vereins (Videos leben höchstens 12 Monate, die Menge bleibt überschaubar). */
async function load(tx: Tx, clubId: string) {
  return {
    videos: await tx.select({ id: s.videos.id, title: s.videos.title }).from(s.videos).where(eq(s.videos.clubId, clubId)),
    markers: await tx.select({ id: s.videoMarkers.id, videoId: s.videoMarkers.videoId, atMs: s.videoMarkers.atMs, note: s.videoMarkers.note })
      .from(s.videoMarkers).where(and(eq(s.videoMarkers.clubId, clubId), ne(s.videoMarkers.note, ""))),
    drawings: await tx.select({ id: s.videoDrawings.id, videoId: s.videoDrawings.videoId, atMs: s.videoDrawings.atMs, title: s.videoDrawings.title, shapes: s.videoDrawings.shapes })
      .from(s.videoDrawings).where(eq(s.videoDrawings.clubId, clubId)),
    clips: await tx.select({ id: s.videoClips.id, videoId: s.videoClips.videoId, title: s.videoClips.title, startMs: s.videoClips.startMs, markerId: s.videoClips.markerId })
      .from(s.videoClips).where(eq(s.videoClips.clubId, clubId)),
    playlists: await tx.select({ id: s.videoPlaylists.id, title: s.videoPlaylists.title }).from(s.videoPlaylists).where(eq(s.videoPlaylists.clubId, clubId)),
    comments: await tx.select({ id: s.videoComments.id, clipId: s.videoComments.clipId, atMs: s.videoComments.atMs, body: s.videoComments.body })
      .from(s.videoComments).where(eq(s.videoComments.clubId, clubId)),
  };
}

export interface VideoTextEntry { kind: "video" | "clip" | "playlist" | "marker" | "drawing" | "comment"; video: string | null; atMs: number | null; text: string }

/**
 * Auskunft: Texte, die den Spieler nennen, dazu Kommentare zu Ausschnitten seiner Markierungen. Namen anderer Spieler sind geschwärzt
 * (Art. 15 Abs. 4 DSGVO). Notizen zu den eigenen Markierungen stehen schon bei den Markierungen, `redactOthers` schwärzt sie dort.
 */
export async function videoTextsOfPlayer(tx: Tx, p: Name & { id: string; clubId: string }) {
  const others = await otherPlayers(tx, p.clubId, p.id);
  const own = ownName(p, others), foreign = otherNames(p, others);
  const t = await load(tx, p.clubId);
  const marked = new Set((await tx.select({ id: s.videoMarkerPlayers.markerId }).from(s.videoMarkerPlayers).where(eq(s.videoMarkerPlayers.playerId, p.id))).map((m) => m.id));
  const title = new Map(t.videos.map((v) => [v.id, redact(v.title, foreign)]));
  const clip = new Map(t.clips.map((c) => [c.id, c]));
  const entries: VideoTextEntry[] = [];
  const add = (kind: VideoTextEntry["kind"], videoId: string | null, atMs: number | null, text: string) =>
    entries.push({ kind, video: videoId ? title.get(videoId) ?? null : null, atMs, text: redact(text, foreign) });
  for (const v of t.videos) if (mentions(v.title, own)) add("video", v.id, null, v.title);
  for (const m of t.markers) if (!marked.has(m.id) && mentions(m.note, own)) add("marker", m.videoId, m.atMs, m.note);
  for (const d of t.drawings) {
    const text = [d.title, ...(d.shapes as VideoShape[]).flatMap((x) => (x.kind === "text" ? [x.text] : []))].filter(Boolean).join(" · ");
    if (mentions(text, own)) add("drawing", d.videoId, d.atMs, text);
  }
  for (const c of t.clips) if (mentions(c.title, own)) add("clip", c.videoId, c.startMs, c.title);
  for (const l of t.playlists) if (mentions(l.title, own)) add("playlist", null, null, l.title);
  for (const k of t.comments) {
    const c = clip.get(k.clipId);
    if ((c?.markerId && marked.has(c.markerId)) || mentions(k.body, own)) add("comment", c?.videoId ?? null, c ? c.startMs + (k.atMs ?? 0) : null, k.body);
  }
  return { entries, redactOthers: (text: string) => redact(text, foreign) };
}

/** Anonymisieren: den Namen des Spielers aus allen Freitexten der Videos seines Vereins entfernen. Vor dem Überschreiben des Namens aufrufen. */
export async function removeNameFromVideoTexts(tx: Tx, p: Name & { id: string; clubId: string }) {
  const own = ownName(p, await otherPlayers(tx, p.clubId, p.id));
  if (!own) return;
  const t = await load(tx, p.clubId);
  for (const v of t.videos) if (mentions(v.title, own)) await tx.update(s.videos).set({ title: redact(v.title, own) }).where(eq(s.videos.id, v.id));
  for (const m of t.markers) if (mentions(m.note, own)) await tx.update(s.videoMarkers).set({ note: redact(m.note, own) }).where(eq(s.videoMarkers.id, m.id));
  for (const c of t.clips) if (mentions(c.title, own)) await tx.update(s.videoClips).set({ title: redact(c.title, own) }).where(eq(s.videoClips.id, c.id));
  for (const l of t.playlists) if (mentions(l.title, own)) await tx.update(s.videoPlaylists).set({ title: redact(l.title, own) }).where(eq(s.videoPlaylists.id, l.id));
  for (const k of t.comments) if (mentions(k.body, own)) await tx.update(s.videoComments).set({ body: redact(k.body, own) }).where(eq(s.videoComments.id, k.id));
  for (const d of t.drawings) {
    const shapes = d.shapes as VideoShape[];
    if (!mentions(d.title, own) && !shapes.some((x) => x.kind === "text" && mentions(x.text, own))) continue;
    await tx.update(s.videoDrawings).set({ title: redact(d.title, own), shapes: shapes.map((x) => (x.kind === "text" ? { ...x, text: redact(x.text, own) } : x)) })
      .where(eq(s.videoDrawings.id, d.id));
  }
}
