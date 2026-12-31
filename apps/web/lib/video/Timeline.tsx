"use client";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { appLocale } from "../locale";
import { groupMarks, type Mark } from "./timeline-groups";
import { clock } from "./VideoPlayer";
import s from "./video.module.css";

interface Lane { id: string; label: string; color: string; marks: Mark[] }

/**
 * Zeitleiste: eine Spur je Knopf, Marker als Punkte (Farbe des Knopfs als Variable), Klick springt hin. Jedes Ziel ist 44 px groß
 * (#388): Liegen Marker enger beieinander, steht dort eine Taste mit ihrer Anzahl, die Zeitpunkte erscheinen darunter zur Auswahl.
 */
export function Timeline({ durationMs, nowMs, lanes, onSeek }: { durationMs: number; nowMs: number; lanes: Lane[]; onSeek: (ms: number) => void }) {
  const t = useTranslations("video");
  return (
    <div className={s.timeline} role="group" aria-label={t("zeitleiste")}>
      {lanes.filter((l) => l.marks.length).map((l) => <TimelineLane key={l.id} lane={l} durationMs={durationMs} nowMs={nowMs} onSeek={onSeek} />)}
    </div>
  );
}

function TimelineLane({ lane, durationMs, nowMs, onSeek }: { lane: Lane; durationMs: number; nowMs: number; onSeek: (ms: number) => void }) {
  const t = useTranslations("video");
  const id = useId();
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const groups = groupMarks(lane.marks, durationMs, width);
  // Offen bleibt die Gruppe mit diesem Marker, auch wenn sich die Gruppen beim Drehen des Handys ändern.
  const chosen = groups.find((g) => g.marks.length > 1 && g.marks.some((m) => m.id === open));
  const now = Math.min(1, Math.max(0, nowMs / Math.max(1, durationMs)));
  return (
    <div className={s.lane} style={{ "--marker": lane.color } as CSSProperties}>
      <span>{lane.label}</span>
      <div ref={track} className={s.track}>
        {groups.map((g) => {
          const first = g.marks[0]!, last = g.marks[g.marks.length - 1]!;
          const style = { "--at": `${g.center}px`, "--dot": `${g.dot}px` } as CSSProperties;
          return g.marks.length === 1
            ? <button key={first.id} type="button" className={s.tick} style={style} aria-label={`${first.title} ${clock(first.atMs)}`} onClick={() => onSeek(first.atMs)} />
            : <button key={first.id} type="button" className={s.tickGroup} style={style} aria-expanded={g === chosen} aria-controls={id}
                aria-label={t("markerGruppe", { n: g.marks.length, label: lane.label, von: clock(first.atMs), bis: clock(last.atMs) })}
                onClick={() => setOpen(g === chosen ? null : first.id)}><span>{g.marks.length}</span></button>;
        })}
        <span className={s.now} style={{ "--at": `${now * 100}%` } as CSSProperties} aria-hidden />
      </div>
      <div id={id} className={s.choices} hidden={!chosen}>
        {chosen?.marks.map((m) => {
          // Zwei Marker in derselben Sekunde unterscheidet erst die Zehntelsekunde.
          const same = chosen.marks.some((x) => x !== m && clock(x.atMs) === clock(m.atMs));
          const time = same ? `${clock(m.atMs)}${(Math.floor((m.atMs % 1000) / 100) / 10).toLocaleString(appLocale(), { minimumFractionDigits: 1 }).slice(1)}` : clock(m.atMs);
          return <button key={m.id} type="button" className={s.mark} aria-label={`${m.title} ${time}`} onClick={() => onSeek(m.atMs)}>{time}</button>;
        })}
      </div>
    </div>
  );
}
