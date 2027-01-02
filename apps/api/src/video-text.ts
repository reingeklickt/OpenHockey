import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { VideoShape } from "@openhockey/shared";
import { schema as s, type Tx } from "@openhockey/db";

/**
 * Namen im Freitext der Videos (Titel, Notizen, Kommentare, Zeichnungen, Knöpfe): für die Auskunft finden und die Namen anderer
 * Spieler schwärzen, beim Anonymisieren den eigenen Namen entfernen. Gesucht werden volle Namen (ohne Groß-/Kleinschreibung) und
 * einzelne Namensteile als ganzes Wort mit großem Anfang (auch „Bens“), damit „lang“ oder „stark“ stehen bleiben. An jeder Stelle
 * zählt der längste bekannte Name: „Ben-Luca“ ist nie „Ben“. Namen anderer in der Auskunft: strenger, siehe `redact`. Grenzen: docs/datenschutz/Loeschkonzept.md.
 */
export const NAME_REMOVED = "[entfernt]";

interface Name { firstName: string; lastName: string }
type Owner = "own" | "other" | "both";
interface Names { re: RegExp; owner: Map<string, { who: Owner; full: boolean }> }

const words = (v: string) => v.normalize("NFC").trim().split(/\s+/).filter(Boolean);
const key = (v: string) => v.toLocaleLowerCase("de").replace(/\s+/g, " ");
const PARTICLES = new Set(["von", "van", "vom", "der", "den", "dem", "des", "del", "della", "zum", "zur", "und"]);

/** Einzelne Namensteile: Vor- und Nachname ganz, jedes Wort und jede Hälfte eines Bindestrich-Namens, ohne „von“, „der“ und einzelne Buchstaben. */
function parts(n: Name): string[] {
  const f = words(n.firstName), l = words(n.lastName);
  return [...new Set([f.join(" "), l.join(" "), ...[...f, ...l].flatMap((w) => [w, ...w.split("-")])])]
    .filter((x) => x.length > 1 && !PARTICLES.has(key(x)));
}
function fullNames(n: Name): string[] {
  const f = words(n.firstName), last = words(n.lastName).join(" ");
  if (!f.length || !last) return [];
  return [...new Set([f.join(" "), ...f, ...f.flatMap((w) => w.split("-"))])].filter(Boolean).flatMap((x) => [`${x} ${last}`, `${last} ${x}`]);
}

/** Alle bekannten Namen des Vereins, je Name mit der Angabe, wem er gehört. */
export function clubNames(player: Name, others: Name[]): Names | null {
  const owner: Names["owner"] = new Map();
  const add = (list: string[], who: "own" | "other", full: boolean) => {
    for (const x of list) {
      const old = owner.get(key(x));
      owner.set(key(x), { who: !old || old.who === who ? who : "both", full: full || !!old?.full });
    }
  };
  add(fullNames(player), "own", true); add(parts(player), "own", false);
  for (const o of others) { add(fullNames(o), "other", true); add(parts(o), "other", false); }
  if (!owner.size) return null;
  const alt = [...owner.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return { owner, re: new RegExp(`(?<![\\p{L}\\p{N}])(${alt.join("|")})(?:['’]?s)?(?![\\p{L}\\p{N}])`, "giu") };
}

/** Ersetzt die Namen, die nur dem Spieler (`own`) bzw. nur anderen (`other`) gehören; was auf beide passt, bleibt stehen.
 * `own` (Anonymisieren, dauerhaft): einzelne Teile nur ab drei Buchstaben mit großem Anfang, ein falscher Treffer zerstört Text.
 * `other` (Auskunft, wird ohne Prüfung heruntergeladen): auch klein geschrieben und zwei Buchstaben, zu viel geschwärzt schadet nicht. */
export function redact(text: string, names: Names | null, who: "own" | "other"): string {
  if (!names) return text;
  return text.normalize("NFC").replace(names.re, (match, name: string) => {
    const hit = names.owner.get(key(name));
    if (hit?.who !== who) return match;
    if (who === "own" && !hit.full && (name.length < 3 || !/^\p{Lu}/u.test(name))) return match;
    return NAME_REMOVED;
  });
}
const mentions = (text: string, names: Names | null) => redact(text, names, "own") !== text.normalize("NFC");

const otherPlayers = (tx: Tx, clubId: string, playerId: string) => tx.select({ firstName: s.players.firstName, lastName: s.players.lastName })
  .from(s.players).where(and(eq(s.players.clubId, clubId), ne(s.players.id, playerId), isNull(s.players.anonymizedAt)));

/** Alle Freitexte der Videos eines Vereins (Videos leben höchstens 12 Monate, die Menge bleibt überschaubar). */
async function load(tx: Tx, clubId: string, lock = false) {
  // Beim Anonymisieren gesperrt: Eine gleichzeitige Änderung am Text ginge sonst beim Zurückschreiben verloren.
  const rows = <T>(q: PromiseLike<T> & { for(m: "update"): PromiseLike<T> }) => (lock ? q.for("update") : q);
  return {
    videos: await rows(tx.select({ id: s.videos.id, title: s.videos.title }).from(s.videos).where(eq(s.videos.clubId, clubId))),
    markers: await rows(tx.select({ id: s.videoMarkers.id, videoId: s.videoMarkers.videoId, atMs: s.videoMarkers.atMs, note: s.videoMarkers.note })
      .from(s.videoMarkers).where(and(eq(s.videoMarkers.clubId, clubId), ne(s.videoMarkers.note, "")))),
    drawings: await rows(tx.select({ id: s.videoDrawings.id, videoId: s.videoDrawings.videoId, atMs: s.videoDrawings.atMs, title: s.videoDrawings.title, shapes: s.videoDrawings.shapes })
      .from(s.videoDrawings).where(eq(s.videoDrawings.clubId, clubId))),
    clips: await rows(tx.select({ id: s.videoClips.id, videoId: s.videoClips.videoId, title: s.videoClips.title, startMs: s.videoClips.startMs, markerId: s.videoClips.markerId })
      .from(s.videoClips).where(eq(s.videoClips.clubId, clubId))),
    playlists: await rows(tx.select({ id: s.videoPlaylists.id, title: s.videoPlaylists.title }).from(s.videoPlaylists).where(eq(s.videoPlaylists.clubId, clubId))),
    comments: await rows(tx.select({ id: s.videoComments.id, clipId: s.videoComments.clipId, atMs: s.videoComments.atMs, body: s.videoComments.body })
      .from(s.videoComments).where(eq(s.videoComments.clubId, clubId))),
    buttons: await rows(tx.select({ id: s.videoButtons.id, label: s.videoButtons.label }).from(s.videoButtons).where(eq(s.videoButtons.clubId, clubId))),
  };
}

export interface VideoTextEntry { kind: "video" | "clip" | "playlist" | "marker" | "drawing" | "comment" | "button"; video: string | null; atMs: number | null; text: string }

/**
 * Auskunft: Texte, die den Spieler nennen, dazu Kommentare zu Ausschnitten seiner Markierungen. Namen anderer Spieler sind geschwärzt
 * (Art. 15 Abs. 4 DSGVO). Notizen zu den eigenen Markierungen stehen schon bei den Markierungen, `redactOthers` schwärzt sie dort.
 */
export async function videoTextsOfPlayer(tx: Tx, p: Name & { id: string; clubId: string }) {
  const names = clubNames(p, await otherPlayers(tx, p.clubId, p.id));
  const t = await load(tx, p.clubId);
  const marked = new Set((await tx.select({ id: s.videoMarkerPlayers.markerId }).from(s.videoMarkerPlayers).where(eq(s.videoMarkerPlayers.playerId, p.id))).map((m) => m.id));
  const title = new Map(t.videos.map((v) => [v.id, redact(v.title, names, "other")]));
  const clip = new Map(t.clips.map((c) => [c.id, c]));
  const entries: VideoTextEntry[] = [];
  const add = (kind: VideoTextEntry["kind"], videoId: string | null, atMs: number | null, text: string) =>
    entries.push({ kind, video: videoId ? title.get(videoId) ?? null : null, atMs, text: redact(text, names, "other") });
  for (const v of t.videos) if (mentions(v.title, names)) add("video", v.id, null, v.title);
  for (const m of t.markers) if (!marked.has(m.id) && mentions(m.note, names)) add("marker", m.videoId, m.atMs, m.note);
  for (const d of t.drawings) {
    const text = [d.title, ...(d.shapes as VideoShape[]).flatMap((x) => (x.kind === "text" ? [x.text] : []))].filter(Boolean).join(" · ");
    if (mentions(text, names)) add("drawing", d.videoId, d.atMs, text);
  }
  for (const c of t.clips) if (mentions(c.title, names)) add("clip", c.videoId, c.startMs, c.title);
  for (const l of t.playlists) if (mentions(l.title, names)) add("playlist", null, null, l.title);
  for (const b of t.buttons) if (mentions(b.label, names)) add("button", null, null, b.label);
  for (const k of t.comments) {
    const c = clip.get(k.clipId);
    if ((c?.markerId && marked.has(c.markerId)) || mentions(k.body, names)) add("comment", c?.videoId ?? null, c ? c.startMs + (k.atMs ?? 0) : null, k.body);
  }
  return { entries, redactOthers: (text: string) => redact(text, names, "other") };
}

/** Anonymisieren: den Namen des Spielers aus allen Freitexten der Videos seines Vereins entfernen. Vor dem Überschreiben des Namens aufrufen. */
export async function removeNameFromVideoTexts(tx: Tx, p: Name & { id: string; clubId: string }) {
  const names = clubNames(p, await otherPlayers(tx, p.clubId, p.id));
  if (!names) return;
  const t = await load(tx, p.clubId, true);
  for (const v of t.videos) if (mentions(v.title, names)) await tx.update(s.videos).set({ title: redact(v.title, names, "own") }).where(eq(s.videos.id, v.id));
  for (const m of t.markers) if (mentions(m.note, names)) await tx.update(s.videoMarkers).set({ note: redact(m.note, names, "own") }).where(eq(s.videoMarkers.id, m.id));
  for (const c of t.clips) if (mentions(c.title, names)) await tx.update(s.videoClips).set({ title: redact(c.title, names, "own") }).where(eq(s.videoClips.id, c.id));
  for (const l of t.playlists) if (mentions(l.title, names)) await tx.update(s.videoPlaylists).set({ title: redact(l.title, names, "own") }).where(eq(s.videoPlaylists.id, l.id));
  for (const b of t.buttons) if (mentions(b.label, names)) await tx.update(s.videoButtons).set({ label: redact(b.label, names, "own") }).where(eq(s.videoButtons.id, b.id));
  // Bis v0.9.1 stand die Beschriftung neuer Knöpfe auch im Protokoll (12 Monate Frist).
  const isButton = and(eq(s.auditLog.clubId, p.clubId), eq(s.auditLog.action, "video:manage"), sql`${s.auditLog.subject}->>'op' = 'button'`, sql`${s.auditLog.subject} ? 'label'`);
  for (const a of await tx.select({ id: s.auditLog.id, label: sql<string>`${s.auditLog.subject}->>'label'` }).from(s.auditLog).where(isButton)) {
    if (mentions(a.label, names)) await tx.update(s.auditLog).set({ subject: sql`${s.auditLog.subject} - 'label'` }).where(eq(s.auditLog.id, a.id));
  }
  for (const k of t.comments) if (mentions(k.body, names)) await tx.update(s.videoComments).set({ body: redact(k.body, names, "own") }).where(eq(s.videoComments.id, k.id));
  for (const d of t.drawings) {
    const shapes = d.shapes as VideoShape[];
    if (!mentions(d.title, names) && !shapes.some((x) => x.kind === "text" && mentions(x.text, names))) continue;
    await tx.update(s.videoDrawings).set({ title: redact(d.title, names, "own"), shapes: shapes.map((x) => (x.kind === "text" ? { ...x, text: redact(x.text, names, "own") } : x)) })
      .where(eq(s.videoDrawings.id, d.id));
  }
}

/**
 * Anonymisieren: den Namen aus Einschätzungen anderer Spieler, aus Spielvorbereitungen und aus den Gründen berichtigter Testbewertungen (#321) entfernen. Die Einschätzungen des Spielers
 * selbst sind dann schon gelöscht. `revision` zählt weiter, damit ein noch offenes Formular den Namen nicht zurückschreibt (409).
 */
export async function removeNameFromStaffTexts(tx: Tx, p: Name & { id: string; clubId: string }) {
  const names = clubNames(p, await otherPlayers(tx, p.clubId, p.id));
  if (!names) return;
  const clean = (text: string) => redact(text, names, "own");
  const { assessments: x, gamePreps: g } = s;
  for (const r of await tx.select({ id: x.id, strengths: x.strengths, goals: x.goals, staffNote: x.staffNote }).from(x).where(eq(x.clubId, p.clubId)).for("update")) {
    if (![r.strengths, r.goals, r.staffNote].some((v) => mentions(v, names))) continue;
    await tx.update(x).set({ strengths: clean(r.strengths), goals: clean(r.goals), staffNote: clean(r.staffNote), revision: sql`${x.revision} + 1` }).where(eq(x.id, r.id));
  }
  for (const r of await tx.select({ id: g.gameId, opponentNotes: g.opponentNotes, plan: g.plan, teamNote: g.teamNote }).from(g).where(eq(g.clubId, p.clubId)).for("update")) {
    if (![r.opponentNotes, r.plan, r.teamNote].some((v) => mentions(v, names))) continue;
    await tx.update(g).set({ opponentNotes: clean(r.opponentNotes), plan: clean(r.plan), teamNote: clean(r.teamNote), revision: sql`${g.revision} + 1` }).where(eq(g.gameId, r.id));
  }
  // Ein Grund steht bei jedem Athleten, für den er galt, also auch bei den anderen.
  const q = s.testRatings;
  for (const { reason } of await tx.selectDistinct({ reason: q.reason }).from(q).where(and(eq(q.clubId, p.clubId), isNotNull(q.reason)))) {
    if (reason && mentions(reason, names)) await tx.update(q).set({ reason: clean(reason) }).where(and(eq(q.clubId, p.clubId), eq(q.reason, reason)));
  }
}
