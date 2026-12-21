"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Pause, Play, Rewind, FastForward } from "lucide-react";
import { Button } from "../ui";
import { api } from "../api";
import { appLocale } from "../locale";
import s from "./video.module.css";

export interface PlayInfo { src: string; poster: string; offsetMs: number; startMs: number; endMs: number | null }
export interface PlayerHandle {
  seek: (ms: number) => void; currentMs: () => number; pause: () => void;
  /** #54: für den Vergleich zweier Videos (gemeinsame Steuerung). */
  play: () => void; paused: () => boolean; step: (deltaMs: number) => void; frame: (dir: 1 | -1) => void; setRate: (r: number) => void;
}

/** Zeit als m:ss bzw. h:mm:ss (Ziffern sind in allen Sprachen gleich). */
export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** #54: Zeitlupe bis 0,1× (Bild für Bild geht über die Knöpfe bzw. Umschalt + Pfeil). */
export const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
/** Ein Bild bei 25 Bildern je Sekunde (Ausgabe der Umwandlung). */
export const FRAME_MS = 40;

/**
 * v0.9.0 Teil L: Abspieler für HLS (hls.js, Apache-2.0; Safari spielt HLS selbst). Holt einen kurzlebigen Abspiel-Link vom Server;
 * bei einem Clip liefert der Server nur dessen Abschnitte, der Player startet am Clipbeginn und hält am Clipende.
 * Zeiten nach außen immer in Video-Millisekunden (bei Clips umgerechnet). Tastenkürzel: Leertaste, Pfeile ±5 s, `,`/`.` Marker,
 * Umschalt + Pfeil ein Bild (#54). `overlay` liegt über dem Bild (Zeichnungen), `compact` ohne Tempo und Hinweis (Vergleich).
 */
export const VideoPlayer = forwardRef<PlayerHandle, {
  videoId: string; clipId?: string | null; markers?: number[]; onTime?: (ms: number) => void; onEnded?: () => void; autoPlay?: boolean;
  overlay?: ReactNode; onPlayingChange?: (playing: boolean) => void; compact?: boolean;
}>(function VideoPlayer({ videoId, clipId, markers = [], onTime, onEnded, autoPlay, overlay, onPlayingChange, compact }, ref) {
  const t = useTranslations("video");
  const el = useRef<HTMLVideoElement>(null);
  const [info, setInfo] = useState<PlayInfo | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [speed, setSpeed] = useState(1);
  // Videozeit = Abspielzeit - Versatz (erster Abschnitt) + Clipbeginn.
  const base = info ? info.startMs - info.offsetMs : 0;
  const toVideo = (sec: number) => Math.round(sec * 1000) + base;
  const toPlayer = (ms: number) => Math.max(0, (ms - base) / 1000);

  useEffect(() => {
    setInfo(null); setError("");
    api<PlayInfo>(`/videos/${videoId}/play`, { method: "POST", body: clipId ? { clipId } : {} }).then(setInfo).catch((e) => setError(e.message));
  }, [videoId, clipId]);

  useEffect(() => {
    const v = el.current;
    if (!v || !info) return;
    let hls: { destroy: () => void } | null = null;
    let cancelled = false;
    const start = () => { v.currentTime = info.offsetMs / 1000; if (autoPlay) void v.play().catch(() => {}); };
    if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = info.src;
      v.addEventListener("loadedmetadata", start, { once: true });
    } else {
      void import("hls.js").then(({ default: Hls }) => {
        if (cancelled || !Hls.isSupported()) { if (!cancelled) setError(t("nichtUnterstuetzt")); return; }
        const h = new Hls({ enableWorker: false, startPosition: info.offsetMs / 1000 });
        h.loadSource(info.src);
        h.attachMedia(v);
        h.on(Hls.Events.MANIFEST_PARSED, () => { if (autoPlay) void v.play().catch(() => {}); });
        h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) setError(t("abspielFehler")); });
        hls = h;
      });
    }
    return () => { cancelled = true; hls?.destroy(); v.removeAttribute("src"); v.load(); };
  }, [info, autoPlay, t]);

  useImperativeHandle(ref, () => ({
    seek: (ms) => { if (el.current) el.current.currentTime = toPlayer(ms); },
    currentMs: () => (el.current ? toVideo(el.current.currentTime) : 0),
    pause: () => el.current?.pause(),
    play: () => { void el.current?.play().catch(() => {}); },
    paused: () => el.current?.paused ?? true,
    step,
    frame,
    setRate: (r) => { if (el.current) el.current.playbackRate = r; setSpeed(r); },
  }));

  function onTimeUpdate() {
    const v = el.current;
    if (!v || !info) return;
    const ms = toVideo(v.currentTime);
    setNow(ms);
    onTime?.(ms);
    if (clipId && info.endMs !== null && ms >= info.endMs) { v.pause(); onEnded?.(); }
  }

  function toggle() { const v = el.current; if (!v) return; if (v.paused) void v.play().catch(() => {}); else v.pause(); }
  function step(deltaMs: number) { const v = el.current; if (v) v.currentTime = Math.max(0, v.currentTime + deltaMs / 1000); }
  /** Ein Bild vor oder zurück; hält dafür an. */
  function frame(dir: 1 | -1) { const v = el.current; if (!v) return; v.pause(); step(dir * FRAME_MS); }
  function jumpMarker(dir: 1 | -1) {
    const sorted = [...markers].sort((a, b) => a - b);
    const target = dir > 0 ? sorted.find((m) => m > now + 500) : [...sorted].reverse().find((m) => m < now - 1500);
    if (target !== undefined && el.current) el.current.currentTime = toPlayer(target);
  }

  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest("select, input, textarea")) return;
    if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); if (e.shiftKey) frame(-1); else step(-5000); }
    else if (e.key === "ArrowRight") { e.preventDefault(); if (e.shiftKey) frame(1); else step(5000); }
    else if (e.key === ",") jumpMarker(-1);
    else if (e.key === ".") jumpMarker(1);
  }

  if (error) return <p role="alert" className={s.hint}>{error}</p>;
  return (
    <div onKeyDown={onKey}>
      <div className={s.player}>
        <video ref={el} poster={info?.poster} playsInline controls aria-label={t("abspieler")}
          onTimeUpdate={onTimeUpdate} onPlay={() => { setPlaying(true); onPlayingChange?.(true); }} onPause={() => { setPlaying(false); onPlayingChange?.(false); }}
          onSeeked={onTimeUpdate} onEnded={() => onEnded?.()}
          onRateChange={() => setSpeed(el.current?.playbackRate ?? 1)} tabIndex={0} />
        {overlay}
      </div>
      <div className={s.controls}>
        <Button variant="secondary" onPress={() => step(-5000)} aria-label={t("zurueck5")}><Rewind size={18} aria-hidden /></Button>
        <Button variant="primary" onPress={toggle} aria-label={playing ? t("pause") : t("abspielen")}>{playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</Button>
        <Button variant="secondary" onPress={() => step(5000)} aria-label={t("vor5")}><FastForward size={18} aria-hidden /></Button>
        <Button variant="secondary" onPress={() => frame(-1)} aria-label={t("bildZurueck")}><ChevronLeft size={18} aria-hidden /></Button>
        <Button variant="secondary" onPress={() => frame(1)} aria-label={t("bildVor")}><ChevronRight size={18} aria-hidden /></Button>
        <span className={s.time} aria-live="off">{clock(now)}</span>
        {!compact && <label className={s.check}>
          {t("tempo")}
          <select className={s.speed} value={speed} onChange={(e) => { const r = Number(e.target.value); if (el.current) el.current.playbackRate = r; setSpeed(r); }}>
            {SPEEDS.map((x) => <option key={x} value={x}>{`${x.toLocaleString(appLocale())}×`}</option>)}
          </select>
        </label>}
      </div>
      {!compact && <p className={s.hint}>{t("tastenHinweis")}</p>}
    </div>
  );
});

/** Zeitleiste: eine Spur je Knopf, Marker als Punkte (Farbe des Knopfs als Variable), Klick springt hin. */
export function Timeline({ durationMs, nowMs, lanes, onSeek }: {
  durationMs: number; nowMs: number; lanes: { id: string; label: string; color: string; marks: { id: string; atMs: number; title: string }[] }[]; onSeek: (ms: number) => void;
}) {
  const t = useTranslations("video");
  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / Math.max(1, durationMs)) * 100))}%`;
  return (
    <div className={s.timeline} role="group" aria-label={t("zeitleiste")}>
      {lanes.filter((l) => l.marks.length).map((l) => (
        <div key={l.id} className={s.lane}>
          <span>{l.label}</span>
          <div className={s.track} style={{ "--marker": l.color } as CSSProperties}>
            {l.marks.map((m) => (
              <button key={m.id} type="button" className={s.tick} style={{ "--at": pct(m.atMs) } as CSSProperties} aria-label={`${m.title} ${clock(m.atMs)}`} onClick={() => onSeek(m.atMs)} />
            ))}
            <span className={s.now} style={{ "--at": pct(nowMs) } as CSSProperties} aria-hidden />
          </div>
        </div>
      ))}
    </div>
  );
}
