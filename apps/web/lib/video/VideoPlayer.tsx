"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Pause, Play, Rewind, FastForward } from "lucide-react";
import { Button } from "../ui";
import { api } from "../api";
import { appLocale } from "../locale";
import { RENEW_AFTER_MS, withTokenOf } from "./play-link";
import s from "./video.module.css";

export interface PlayInfo { src: string; poster: string; offsetMs: number; startMs: number; endMs: number | null }
export interface PlayerHandle {
  seek: (ms: number) => void; currentMs: () => number; pause: () => void;
  /** #54: für den Vergleich zweier Videos (gemeinsame Steuerung). */
  play: () => void; paused: () => boolean; step: (deltaMs: number) => void; frame: (dir: 1 | -1) => void;
}

/** Zeit als m:ss bzw. h:mm:ss (Ziffern sind in allen Sprachen gleich). */
export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const requestPlay = (videoId: string, clipId?: string | null) => api<PlayInfo>(`/videos/${videoId}/play`, { method: "POST", body: clipId ? { clipId } : {} });

/** #54: Zeitlupe bis 0,1× (Bild für Bild geht über die Knöpfe bzw. Umschalt + Pfeil). */
export const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
/** Ein Bild bei 25 Bildern je Sekunde (Ausgabe der Umwandlung). */
export const FRAME_MS = 40;

/**
 * v0.9.0 Teil L: Abspieler für HLS (hls.js, Apache-2.0; das iPhone spielt HLS selbst). Holt einen kurzlebigen Abspiel-Link vom Server;
 * bei einem Clip liefert der Server nur dessen Abschnitte, der Player startet am Clipbeginn und hält am Clipende.
 * Zeiten nach außen immer in Video-Millisekunden (bei Clips umgerechnet). Tastenkürzel: Leertaste, Pfeile ±5 s, `,`/`.` Marker,
 * Umschalt + Pfeil ein Bild (#54). `overlay` liegt über dem Bild (Zeichnungen), `compact` ohne Tempo und Hinweis (Vergleich).
 */
export const VideoPlayer = forwardRef<PlayerHandle, {
  videoId: string; clipId?: string | null; markers?: number[]; onTime?: (ms: number) => void; onEnded?: () => void; autoPlay?: boolean;
  overlay?: ReactNode; onPlayingChange?: (playing: boolean) => void; compact?: boolean;
  /** Tempo von außen (Vergleich): gilt auch für ein Video, das später lädt. */
  rate?: number;
}>(function VideoPlayer({ videoId, clipId, markers = [], onTime, onEnded, autoPlay, overlay, onPlayingChange, compact, rate }, ref) {
  const t = useTranslations("video");
  const el = useRef<HTMLVideoElement>(null);
  const [info, setInfo] = useState<PlayInfo | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const [now, setNow] = useState(0);
  const [speed, setSpeed] = useState(1);
  // Videozeit = Abspielzeit - Versatz (erster Abschnitt) + Clipbeginn.
  const base = info ? info.startMs - info.offsetMs : 0;
  const toVideo = (sec: number) => Math.round(sec * 1000) + base;
  const toPlayer = (ms: number) => Math.max(0, (ms - base) / 1000);

  useEffect(() => {
    setInfo(null); setError(""); setStartFailed(false);
    requestPlay(videoId, clipId).then(setInfo).catch((e) => setError(e.message));
  }, [videoId, clipId]);

  useEffect(() => {
    const v = el.current;
    if (!v || !info) return;
    let hls: { destroy: () => void } | null = null;
    let cancelled = false;
    // Der Link gilt eine Stunde. Ist er fast abgelaufen, fragt der Player einmal nach einem neuen; ohne Recht gibt es keinen mehr.
    let src = info.src, issued = Date.now(), renewing: Promise<void> | null = null;
    const renew = () => (renewing ??= requestPlay(videoId, clipId).then((x) => { src = x.src; issued = Date.now(); }, () => {}).finally(() => { renewing = null; }));
    // Das iPhone lädt die Abschnitte selbst und scheitert nach dem Ablauf: dann mit neuem Link an derselben Stelle weiter.
    const resume = () => {
      if (Date.now() - issued < RENEW_AFTER_MS) return setError(t("abspielFehler"));
      const at = v.currentTime, wasPlaying = !v.paused, before = src;
      void renew().then(() => {
        if (cancelled) return;
        if (src === before) return setError(t("abspielFehler"));
        v.addEventListener("loadedmetadata", () => { v.currentTime = at; if (wasPlaying) start(v); }, { once: true });
        v.src = src;
      });
    };
    const begin = () => { v.currentTime = info.offsetMs / 1000; if (autoPlay) start(v); };
    // Chrome und Edge spielen HLS inzwischen auch selbst, können dabei aber den Link nicht ohne Unterbrechung wechseln. Deshalb überall hls.js,
    // wo der Browser es trägt, und nur auf dem iPhone der eingebaute Weg.
    if (!("MediaSource" in window) && v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = info.src;
      v.addEventListener("loadedmetadata", begin, { once: true });
      v.addEventListener("error", resume);
    } else {
      void import("hls.js").then(({ default: Hls }) => {
        if (cancelled || !Hls.isSupported()) { if (!cancelled) setError(t("nichtUnterstuetzt")); return; }
        const h = new Hls({ enableWorker: false, startPosition: info.offsetMs / 1000, xhrSetup: async (xhr, url) => {
          if (Date.now() - issued > RENEW_AFTER_MS) await renew();
          if (!cancelled) xhr.open("GET", withTokenOf(url, src), true);
        } });
        h.loadSource(info.src);
        h.attachMedia(v);
        h.on(Hls.Events.MANIFEST_PARSED, () => { if (autoPlay) start(v); });
        h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) setError(t("abspielFehler")); });
        hls = h;
      });
    }
    return () => { cancelled = true; v.removeEventListener("error", resume); hls?.destroy(); v.removeAttribute("src"); v.load(); };
  }, [info, autoPlay, t, videoId, clipId]);

  // Bei einem Fehler verschwindet das Video ohne Pause-Ereignis: Es läuft trotzdem nicht mehr.
  const report = useRef(onPlayingChange);
  useEffect(() => { report.current = onPlayingChange; });
  useEffect(() => { if (error) { setPlaying(false); report.current?.(false); } }, [error]);

  // Beim Laden setzt der Browser das Tempo auf defaultPlaybackRate zurück, deshalb beide setzen (#386).
  function applyRate(r: number) { const v = el.current; if (v) { v.defaultPlaybackRate = r; v.playbackRate = r; } setSpeed(r); }
  useEffect(() => { if (rate !== undefined) applyRate(rate); }, [rate]);

  useImperativeHandle(ref, () => ({
    seek: (ms) => { if (el.current) el.current.currentTime = toPlayer(ms); },
    currentMs: () => (el.current ? toVideo(el.current.currentTime) : 0),
    pause: () => el.current?.pause(),
    play: () => { if (el.current) start(el.current); },
    paused: () => el.current?.paused ?? true,
    step,
    frame,
  }));

  function onTimeUpdate() {
    const v = el.current;
    if (!v || !info) return;
    const ms = toVideo(v.currentTime);
    setNow(ms);
    onTime?.(ms);
    if (clipId && info.endMs !== null && ms >= info.endMs) { v.pause(); onEnded?.(); }
  }

  function toggle() { const v = el.current; if (!v) return; if (v.paused) start(v); else v.pause(); }
  /** Der Browser darf den Start ablehnen (z. B. ohne Antippen). Dann steht das Video, und die Person erfährt es. */
  function start(v: HTMLVideoElement) {
    v.play().catch((e: unknown) => {
      if (v !== el.current || (e instanceof DOMException && e.name === "AbortError")) return;
      v.pause();
      setStartFailed(true);
    });
  }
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
          onTimeUpdate={onTimeUpdate} onPlay={() => { setPlaying(true); setStartFailed(false); onPlayingChange?.(true); }} onPause={() => { setPlaying(false); onPlayingChange?.(false); }}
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
          <select className={s.speed} value={speed} onChange={(e) => { applyRate(Number(e.target.value)); }}>
            {SPEEDS.map((x) => <option key={x} value={x}>{`${x.toLocaleString(appLocale())}×`}</option>)}
          </select>
        </label>}
      </div>
      {startFailed && <p role="alert" className={s.startError}>{t("startFehler")}</p>}
      {!compact && <p className={s.hint}>{t("tastenHinweis")}</p>}
    </div>
  );
});
