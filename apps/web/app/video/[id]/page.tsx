"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { Button, Field, Loading, Notice, Section, Shell, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { Timeline } from "../../../lib/video/Timeline";
import { VideoPlayer, type PlayerHandle } from "../../../lib/video/VideoPlayer";
import { AddToPlaylist, ClipComments, ClipList, FromGame, MarkButtons, MarkerList, NewClip, SharePanel, type Audience, type ClipRow, type Marker, type Share, type VideoButton } from "../../../lib/video/VideoTools";
import { AnalysisOverlay, VideoAnalysis, type Found } from "../../../lib/video/VideoAnalysis";
import { DrawingOverlay, DrawingPanel, drawingAt, useDrawingEditor, type Drawing } from "../../../lib/video/VideoDrawings";
import { VideoReview, type Review } from "../../../lib/video/VideoReview";
import s from "../../../lib/video/video.module.css";

interface Detail {
  id: string; teamId: string; title: string; status: string; durationMs: number | null; gameId: string | null; full: boolean; canManage: boolean; canAnnotate: boolean;
  locked: boolean; reviews?: Review[];
  clips: ClipRow[]; drawings?: Drawing[];
  markers?: Marker[]; buttons?: VideoButton[]; shares?: Share[];
  players?: { id: string; name: string; consent: boolean }[]; groups?: { id: string; name: string }[];
}

/**
 * v0.9.0 Teil L–M: ein Video. Alle mit Zugriff spielen ab (Clips aus `?clip=`); der Trainerstab mit `video:annotate` setzt Marker
 * über die Knopfleiste, übernimmt Marker aus dem Spielbericht, schneidet Clips und teilt sie. Kommentare zu Clips für alle mit Zugriff.
 */
export default function VideoDetail() {
  const t = useTranslations("video");
  const tn = useTranslations("nav");
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const confirm = useConfirm();
  const player = useRef<PlayerHandle>(null);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [clipId, setClipId] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [title, setTitle] = useState("");
  const [paused, setPaused] = useState(true);
  const [drawing, setDrawing] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const editor = useDrawingEditor();
  const load = useCallback(() => api<Detail>(`/videos/${id}`).then((d) => { setData(d); setTitle(d.title); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setClipId(new URLSearchParams(window.location.search).get("clip")); }, []);

  if (error) return <Shell title={t("titel")}><Notice tone="error">{error}</Notice></Shell>;
  if (!data) return <Shell title={t("titel")}><Loading lines={6} /></Shell>;
  // Wer nur Clips geteilt bekommen hat, sieht immer einen Clip (den ersten, wenn keiner gewählt ist).
  const activeClip = clipId && data.clips.some((c) => c.id === clipId) ? clipId : data.full ? null : (data.clips[0]?.id ?? null);
  const staff = !!data.markers;
  const audience: Audience = { teamId: data.teamId, players: data.players ?? [], groups: data.groups ?? [] };
  const buttons = data.buttons ?? [];
  const current = () => player.current?.currentMs() ?? 0;

  async function mark(b: VideoButton) {
    try { await api(`/videos/${id}/markers`, { method: "POST", body: { atMs: current(), buttonId: b.id } }); toast.show(t("markerGesetzt", { label: b.label })); load(); }
    catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  async function rename() {
    try { await api(`/videos/${id}`, { method: "PATCH", body: { title: title.trim() } }); toast.show(t("gespeichert")); load(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  async function remove() {
    if (!(await confirm({ title: t("loeschenTitel"), message: t("loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/videos/${id}`, { method: "DELETE" }); window.location.href = "/video"; } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  async function deleteClip(cid: string) {
    if (!(await confirm({ title: t("clipLoeschenTitel"), message: t("clipLoeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/video-clips/${cid}`, { method: "DELETE" }); window.location.search = ""; } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }

  const clip = data.clips.find((c) => c.id === activeClip) ?? null;
  const drawings = data.drawings ?? [];
  const shown = drawing ? null : drawingAt(drawings, now, paused);
  const seekAndHold = (ms: number) => { player.current?.pause(); player.current?.seek(ms); };
  return (
    <Shell title={clip ? clip.title : data.title} back={{ href: `/video?team=${data.teamId}`, label: tn("eintrag.video") }}>
      {!!data.reviews?.length && <VideoReview video={data} teamId={data.teamId} reviews={data.reviews} locked={data.locked} onChanged={load} />}
      {data.status !== "ready" ? <Notice>{t("nochNichtFertig")}</Notice> : (
        <VideoPlayer ref={player} videoId={id} clipId={activeClip} markers={(data.markers ?? []).map((m) => m.atMs)} onTime={setNow}
          onPlayingChange={(p) => { setPaused(!p); if (p) setDrawing(false); }}
          overlay={<>{paused && <AnalysisOverlay found={found} />}<DrawingOverlay shapes={shown?.shapes ?? []} editor={drawing ? editor.state : null} /></>} />
      )}
      {staff && data.canAnnotate && !activeClip && <MarkButtons buttons={buttons} onMark={mark} />}
      {staff && !activeClip && data.durationMs && (
        <Timeline durationMs={data.durationMs} nowMs={now} onSeek={(ms) => player.current?.seek(ms)}
          lanes={buttons.map((b) => ({ id: b.id, label: b.label, color: b.color, marks: (data.markers ?? []).filter((m) => m.buttonId === b.id).map((m) => ({ id: m.id, atMs: m.atMs, title: b.label })) }))} />
      )}
      {data.status === "ready" && (
        <DrawingPanel videoId={id} drawings={drawings} canAnnotate={data.canAnnotate} editing={drawing} editor={editor}
          onStart={() => { player.current?.pause(); setDrawing(true); }} onDone={() => setDrawing(false)} onSeek={seekAndHold} onChanged={load} atMs={current} />
      )}
      {staff && !activeClip && data.status === "ready" && <VideoAnalysis videoId={id} nowMs={now} onSeek={seekAndHold} onFound={setFound} />}
      {data.full && data.status === "ready" && <p><a className={s.link} href={`/video/vergleich?a=${id}`}>{t("vergleichen")}</a></p>}
      <ClipList clips={data.clips} selected={activeClip} full={!!data.full} />
      {clip && <ClipComments clipId={clip.id} />}
      {clip && data.canAnnotate && (
        <Section title={t("clipTeilen")}>
          <Surface>
            <SharePanel objectType="clip" objectId={clip.id} shares={data.shares ?? []} audience={audience} onChanged={load} />
            <AddToPlaylist teamId={data.teamId} clipId={clip.id} />
            <div className={s.controls}><Button variant="danger" onPress={() => deleteClip(clip.id)}>{t("clipLoeschen")}</Button></div>
          </Surface>
        </Section>
      )}
      {staff && !activeClip && data.canAnnotate && (
        <>
          <MarkerList markers={data.markers ?? []} buttons={buttons} audience={audience} onSeek={(ms) => player.current?.seek(ms)} onChanged={load} />
          <NewClip videoId={id} currentMs={current} onChanged={load} />
          {data.gameId && <FromGame videoId={id} currentMs={current} onChanged={load} />}
          <Section title={t("videoTeilen")}>
            <Surface><SharePanel objectType="video" objectId={id} shares={data.shares ?? []} audience={audience} onChanged={load} /></Surface>
          </Section>
        </>
      )}
      {data.canManage && !activeClip && (
        <Section title={t("verwalten")}>
          <Surface>
            <Field label={t("titelFeld")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            <div className={s.controls}>
              <Button variant="secondary" onPress={rename} isDisabled={!title.trim() || title === data.title}>{t("speichern")}</Button>
              <Button variant="danger" onPress={remove}>{t("videoLoeschen")}</Button>
            </div>
            <WhoSees>{t("werSiehtTeam")}</WhoSees>
          </Surface>
        </Section>
      )}
    </Shell>
  );
}
