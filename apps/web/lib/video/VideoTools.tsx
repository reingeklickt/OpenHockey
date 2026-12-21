"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { api } from "../api";
import { appLocale } from "../locale";
import { Button, Field, GroupedList, Notice, Row, Section, SelectField, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../ui";
import { clock } from "./VideoPlayer";
import s from "./video.module.css";

export interface VideoButton { id: string; key: string | null; label: string; color: string; leadMs: number; lagMs: number; archived: boolean }
export interface Marker { id: string; atMs: number; buttonId: string; note: string; fromGame: boolean; players: { id: string; name: string }[] }
export interface ClipRow { id: string; title: string; startMs: number; endMs: number; markerId: string | null }
export interface Share { id: string; objectType: "video" | "clip" | "playlist"; objectId: string; targetType: "team" | "group" | "player"; targetId: string; targetName: string | null; sharedBy: string | null; sharedAt: string; revokedAt: string | null }
export interface Audience { teamId: string; players: { id: string; name: string; consent: boolean }[]; groups: { id: string; name: string }[] }

/** Knopfleiste: ein Druck setzt einen Marker an der aktuellen Stelle (Farbe des Knopfs als Variable). */
export function MarkButtons({ buttons, onMark }: { buttons: VideoButton[]; onMark: (b: VideoButton) => void }) {
  const t = useTranslations("video");
  return (
    <div className={s.buttons} role="group" aria-label={t("knopfleiste")}>
      {buttons.filter((b) => !b.archived).map((b) => (
        <button key={b.id} type="button" className={s.mark} style={{ "--marker": b.color } as CSSProperties} onClick={() => onMark(b)}>
          <span className={s.dot} aria-hidden />{b.label}
        </button>
      ))}
    </div>
  );
}

/** Markerliste: Stelle anspringen, Spieler zuordnen (nur mit Einwilligung), Clip daraus machen, löschen. */
export function MarkerList({ markers, buttons, audience, onSeek, onChanged }: {
  markers: Marker[]; buttons: VideoButton[]; audience: Audience; onSeek: (ms: number) => void; onChanged: () => void;
}) {
  const t = useTranslations("video");
  const toast = useToast();
  const label = (id: string) => buttons.find((b) => b.id === id)?.label ?? "";
  async function act(fn: () => Promise<unknown>, ok: string | ((r: any) => string)) {
    try { const r = await fn(); toast.show(typeof ok === "function" ? ok(r) : ok); onChanged(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  if (!markers.length) return <p className={s.hint}>{t("keineMarker")}</p>;
  const withConsent = audience.players.filter((p) => p.consent);
  const without = audience.players.length - withConsent.length;
  return (
    <GroupedList title={t("marker")}>
      {markers.map((m) => {
        const btn = buttons.find((b) => b.id === m.buttonId);
        const choices = audience.players.filter((p) => p.consent || m.players.some((x) => x.id === p.id));
        return (
          <li key={m.id} className={s.marker}>
            <div className={s.markerHead}>
              <button type="button" className={s.markerSeek} onClick={() => onSeek(m.atMs)} aria-label={t("markerAnspringen", { zeit: clock(m.atMs), label: label(m.buttonId) })}>
                <span className={s.markerTime}>{clock(m.atMs)}</span>
                <span className={s.dot} style={{ "--marker": btn?.color ?? "var(--c-muted)" } as CSSProperties} aria-hidden />
                <span className={s.markerLabel}>{label(m.buttonId)}</span>
              </button>
              {m.fromGame && <StatusPill tone="info">{t("ausSpielbericht")}</StatusPill>}
            </div>
            {m.note && <p className={s.markerNote}>{m.note}</p>}
            <p className={s.markerPlayers}>{m.players.length ? m.players.map((x) => x.name).join(", ") : t("keinSpielerZugeordnet")}</p>
            <details className={s.assign}>
              <summary className={s.assignSummary}>{t("spielerZuordnen")}</summary>
              {choices.length ? (
                <fieldset className={s.players}>
                  <legend className={s.srOnly}>{t("spielerImMarker")}</legend>
                  {choices.map((p) => {
                    const on = m.players.some((x) => x.id === p.id);
                    return (
                      <label key={p.id} className={s.check}>
                        <input type="checkbox" checked={on}
                          onChange={() => act(() => api(`/video-markers/${m.id}`, { method: "PATCH", body: { playerIds: on ? m.players.filter((x) => x.id !== p.id).map((x) => x.id) : [...m.players.map((x) => x.id), p.id] } }), t("gespeichert"))} />
                        {p.name}
                      </label>
                    );
                  })}
                </fieldset>
              ) : <p className={s.hint}>{t("niemandMitEinwilligung")}</p>}
              {without > 0 && <p className={s.hint}>{t("ohneEinwilligungAnzahl", { count: without })}</p>}
            </details>
            <div className={s.controls}>
              <Button variant="secondary" onPress={() => act(() => api<{ existing?: boolean }>(`/video-markers/${m.id}/clip`, { method: "POST" }), (r) => (r?.existing ? t("clipGibtEsSchon") : t("clipAngelegt")))}>{t("clipAusMarker")}</Button>
              <Button variant="danger" onPress={() => act(() => api(`/video-markers/${m.id}`, { method: "DELETE" }), t("markerGeloescht"))}>{t("loeschen")}</Button>
            </div>
          </li>
        );
      })}
    </GroupedList>
  );
}

/** Marker aus dem Spielbericht: je Abschnitt die Stelle im Video, an der er beginnt (aktuelle Stelle übernehmen). */
export function FromGame({ videoId, currentMs, onChanged }: { videoId: string; currentMs: () => number; onChanged: () => void }) {
  const t = useTranslations("video");
  const [starts, setStarts] = useState<(number | null)[]>([null, null, null]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run() {
    setMsg(null);
    try {
      const r = await api<{ markers: number; skipped: number }>(`/videos/${videoId}/markers/from-game`, { method: "POST", body: { periodStartsMs: starts } });
      setMsg({ ok: true, text: t("ausSpielFertig", { markers: r.markers, skipped: r.skipped }) });
      onChanged();
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("fehler") }); }
  }
  return (
    <Section title={t("ausSpielTitel")}>
      <Surface>
        <p className={s.hint}>{t("ausSpielText")}</p>
        {starts.map((v, i) => (
          <div key={i} className={s.controls}>
            <span className={s.time}>{t("abschnitt", { n: i + 1 })}: {v === null ? t("nichtGesetzt") : clock(v)}</span>
            <Button variant="secondary" onPress={() => setStarts((x) => x.map((y, j) => (j === i ? currentMs() : y)))}>{t("stelleUebernehmen")}</Button>
          </div>
        ))}
        {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
        <div className={s.controls}><Button variant="primary" onPress={run} isDisabled={starts.every((x) => x === null)}>{t("ausSpielStarten")}</Button></div>
      </Surface>
    </Section>
  );
}

/** Freier Clip: Anfang und Ende an der aktuellen Stelle setzen. */
export function NewClip({ videoId, currentMs, onChanged }: { videoId: string; currentMs: () => number; onChanged: () => void }) {
  const t = useTranslations("video");
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [start, setStart] = useState<number | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  async function save() {
    try {
      await api(`/videos/${videoId}/clips`, { method: "POST", body: { title: title.trim(), startMs: start, endMs: end } });
      toast.show(t("clipAngelegt"));
      setTitle(""); setStart(null); setEnd(null);
      onChanged();
    } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  return (
    <Section title={t("neuerClip")}>
      <Surface>
        <Field label={t("titelFeld")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        <div className={s.controls}>
          <Button variant="secondary" onPress={() => setStart(currentMs())}>{t("anfangSetzen")}</Button>
          <span className={s.time}>{start === null ? "–" : clock(start)}</span>
          <Button variant="secondary" onPress={() => setEnd(currentMs())}>{t("endeSetzen")}</Button>
          <span className={s.time}>{end === null ? "–" : clock(end)}</span>
        </div>
        <div className={s.controls}><Button variant="primary" onPress={save} isDisabled={!title.trim() || start === null || end === null || end <= start}>{t("clipSpeichern")}</Button></div>
      </Surface>
    </Section>
  );
}

/** Teilen mit dem Team, einer Gruppe oder einem Spieler (nur mit Einwilligung); Protokoll mit Zurücknehmen. */
export function SharePanel({ objectType, objectId, shares, audience, onChanged }: {
  objectType: "video" | "clip" | "playlist"; objectId: string; shares: Share[]; audience: Audience; onChanged: () => void;
}) {
  const t = useTranslations("video");
  const confirm = useConfirm();
  const toast = useToast();
  const [target, setTarget] = useState(`team:${audience.teamId}`);
  const mine = shares.filter((x) => x.objectType === objectType && x.objectId === objectId);
  const date = (iso: string) => new Date(iso).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
  async function share() {
    const [targetType, targetId] = target.split(":");
    try { await api("/video-shares", { method: "POST", body: { objectType, objectId, targetType, targetId } }); toast.show(t("geteilt")); onChanged(); }
    catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  async function revoke(x: Share) {
    if (!(await confirm({ title: t("zuruecknehmenTitel"), message: t("zuruecknehmenText", { name: x.targetName ?? "" }), confirm: t("zuruecknehmen") }))) return;
    try { await api(`/video-shares/${x.id}`, { method: "DELETE" }); toast.show(t("zurueckgenommen")); onChanged(); }
    catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  return (
    <div className={s.form}>
      <div className={s.inline}>
        <SelectField label={t("teilenMit")} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value={`team:${audience.teamId}`}>{t("ganzesTeam")}</option>
          {audience.groups.map((g) => <option key={g.id} value={`group:${g.id}`}>{t("gruppe", { name: g.name })}</option>)}
          {audience.players.map((p) => <option key={p.id} value={`player:${p.id}`} disabled={!p.consent}>{p.consent ? p.name : t("ohneEinwilligung", { name: p.name })}</option>)}
        </SelectField>
        <Button variant="primary" onPress={share}>{t("teilen")}</Button>
      </div>
      {mine.length > 0 && (
        <ul className={s.comments} aria-label={t("freigaben")}>
          {mine.map((x) => (
            <li key={x.id} className={s.comment}>
              <span>{x.targetType === "team" ? t("ganzesTeam") : x.targetName}</span>
              <span className={s.commentMeta}>{t("geteiltVon", { by: x.sharedBy ?? "–", at: date(x.sharedAt) })}{x.revokedAt ? `, ${t("zurueckgenommenAm", { at: date(x.revokedAt) })}` : ""}</span>
              {!x.revokedAt && <div><Button variant="secondary" onPress={() => revoke(x)}>{t("zuruecknehmen")}</Button></div>}
            </li>
          ))}
        </ul>
      )}
      <WhoSees>{t("werSiehtTeilen")}</WhoSees>
    </div>
  );
}

interface ClipDetail { id: string; title: string; startMs: number; endMs: number; canAnnotate: boolean; comments: { id: string; body: string; atMs: number | null; createdAt: string; author: string | null; canDelete: boolean }[] }

/** Kommentare zu einem Clip (alle, die den Clip sehen dürfen). */
export function ClipComments({ clipId }: { clipId: string }) {
  const t = useTranslations("video");
  const toast = useToast();
  const [data, setData] = useState<ClipDetail | null>(null);
  const [body, setBody] = useState("");
  const load = () => api<ClipDetail>(`/video-clips/${clipId}`).then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, [clipId]);
  if (!data) return null;
  const date = (iso: string) => new Date(iso).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
  async function send() {
    try { await api(`/video-clips/${clipId}/comments`, { method: "POST", body: { body: body.trim() } }); setBody(""); await load(); }
    catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  async function remove(id: string) {
    try { await api(`/video-comments/${id}`, { method: "DELETE" }); await load(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  return (
    <Section title={t("kommentare")}>
      <Surface>
        {data.comments.length === 0 ? <p className={s.hint}>{t("keineKommentare")}</p> : (
          <ul className={s.comments}>
            {data.comments.map((c) => (
              <li key={c.id} className={s.comment}>
                <span className={s.commentMeta}>{`${c.author ?? "–"}, ${date(c.createdAt)}`}</span>
                <span>{c.body}</span>
                {c.canDelete && <div><Button variant="plain" onPress={() => remove(c.id)}>{t("loeschen")}</Button></div>}
              </li>
            ))}
          </ul>
        )}
        <div className={s.field}>
          <label className={s.label} htmlFor={`c-${clipId}`}>{t("kommentarFeld")}</label>
          <textarea id={`c-${clipId}`} className={s.textarea} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div className={s.controls}><Button variant="primary" onPress={send} isDisabled={!body.trim()}>{t("kommentieren")}</Button></div>
        <WhoSees>{t("werSiehtKommentare")}</WhoSees>
      </Surface>
    </Section>
  );
}

/** Clip zu einer Playlist des Teams hinzufügen (bestehende oder neue). */
export function AddToPlaylist({ teamId, clipId }: { teamId: string; clipId: string }) {
  const t = useTranslations("video");
  const toast = useToast();
  const [lists, setLists] = useState<{ id: string; title: string }[]>([]);
  const [choice, setChoice] = useState("");
  const [title, setTitle] = useState("");
  useEffect(() => { api<{ playlists: { id: string; title: string }[] }>(`/teams/${teamId}/video-playlists`).then((r) => setLists(r.playlists)).catch(() => {}); }, [teamId]);
  async function add() {
    try {
      if (choice) {
        const p = await api<{ title: string; items: { id: string }[] }>(`/video-playlists/${choice}`);
        await api(`/video-playlists/${choice}`, { method: "PUT", body: { title: p.title, clipIds: [...p.items.map((i) => i.id), clipId] } });
      } else {
        await api(`/teams/${teamId}/video-playlists`, { method: "POST", body: { title: title.trim(), clipIds: [clipId] } });
      }
      toast.show(t("zurPlaylistFertig"));
    } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  return (
    <div className={s.inline}>
      <SelectField label={t("playlist")} value={choice} onChange={(e) => setChoice(e.target.value)}>
        <option value="">{t("neuePlaylist")}</option>
        {lists.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
      </SelectField>
      {!choice && <Field label={t("titelFeld")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />}
      <Button variant="secondary" onPress={add} isDisabled={!choice && !title.trim()}>{t("zurPlaylist")}</Button>
    </div>
  );
}

/** `full`: darf das ganze Video sehen. Wer nur Clips geteilt bekam, bekommt keinen Link aufs ganze Video (QA 21.12.). */
export function ClipList({ clips, selected, full = true }: { clips: ClipRow[]; selected: string | null; full?: boolean }) {
  const t = useTranslations("video");
  if (!clips.length) return null;
  return (
    <GroupedList title={t("clips")}>
      {clips.map((c) => (
        <Row key={c.id} href={`?clip=${c.id}`} sub={`${clock(c.startMs)}–${clock(c.endMs)}`} value={selected === c.id ? <StatusPill tone="info">{t("laeuft")}</StatusPill> : undefined}>
          {c.title}
        </Row>
      ))}
      {selected && full && <Row href="?">{t("ganzesVideoZeigen")}</Row>}
    </GroupedList>
  );
}
