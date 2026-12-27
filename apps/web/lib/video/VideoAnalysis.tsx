"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { peopleIn, type VideoAnalysisFrame } from "@openhockey/shared";
import { api } from "../api";
import { appLocale } from "../locale";
import { SectionLoadError, useSectionLoad } from "../section-load";
import { Button, Notice, Section, Surface, Toggle, useConfirm, useToast, WhoSees } from "../ui";
import { clock } from "./VideoPlayer";
import s from "./video.module.css";

interface Analysis {
  status: "queued" | "processing" | "ready" | "failed"; model: string | null; labels: string[]; stepMs: number;
  width: number | null; height: number | null; done: number; total: number; frames: VideoAnalysisFrame[] | null;
}
interface Loaded { enabled: boolean; canStart: boolean; analysis: Analysis | null }
/** Funde an einer Stelle, bereit zum Einzeichnen. */
export interface Found { width: number; height: number; labels: string[]; frame: VideoAnalysisFrame }

/** #55: Funde über dem Bild. Gleiche Lage wie das Video (`object-fit: contain`), auch bei anderem Seitenverhältnis. */
export function AnalysisOverlay({ found }: { found: Found | null }) {
  const t = useTranslations("video.erkennung");
  if (!found) return null;
  const { width: w, height: h } = found;
  return (
    <svg className={s.found} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      {found.frame.map(([label, , x, y, bw, bh], i) => {
        const name = found.labels[label!];
        const box = { x: (x! * w) / 1000, y: (y! * h) / 1000, width: (bw! * w) / 1000, height: (bh! * h) / 1000 };
        return (
          <g key={i}>
            <rect {...box} className={s.foundBack} /><rect {...box} className={s.foundBox} data-label={name} />
            {name !== "person" && name !== "player" && <text x={box.x} y={box.y - 3} className={s.foundText}>{t(`art.${name as "puck"}`)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** Höchstwerte je Spalte, damit auch ein langes Spiel in die Breite passt. */
export function bins(values: number[], max: number): number[] {
  const size = Math.max(1, Math.ceil(values.length / max));
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => Math.max(...values.slice(i * size, (i + 1) * size)));
}

/**
 * #55 Video III: automatische Erkennung, nur für den Trainerstab und nur, wenn der Betreiber einen Analyse-Dienst eingerichtet und der
 * Verein ihn erlaubt hat. Zeigt, wie viele Personen wann im Bild sind, und zeichnet sie im Standbild ein. Keine Zuordnung zu Spielern.
 */
export function VideoAnalysis({ videoId, nowMs, onSeek, onFound }: { videoId: string; nowMs: number; onSeek: (ms: number) => void; onFound: (f: Found | null) => void }) {
  const t = useTranslations("video.erkennung");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Loaded | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const loading = useSectionLoad();
  const { fail, clear } = loading;
  const load = useCallback(() => api<Loaded>(`/videos/${videoId}/analysis`).then((d) => { clear(); setData(d); }).catch(fail), [videoId, fail, clear]); // ein Aussetzer beim Nachfragen heilt sich selbst
  useEffect(() => { void load(); }, [load]);
  const a = data?.analysis ?? null;
  const running = a?.status === "queued" || a?.status === "processing";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [running, load]);
  const frames = a?.status === "ready" ? a.frames : null;
  const people = useMemo(() => (frames ?? []).map((f) => peopleIn(f, a!.labels)), [frames, a]);
  const index = frames ? Math.min(frames.length - 1, Math.max(0, Math.round(nowMs / a!.stepMs))) : 0;
  const frame = frames?.[index];
  useEffect(() => {
    onFound(show && frame && a?.width && a.height ? { width: a.width, height: a.height, labels: a.labels, frame } : null);
    return () => onFound(null);
  }, [show, frame, a, onFound]);

  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!data?.enabled || (!a && !data.canStart)) return null;
  async function run(method: "POST" | "DELETE") {
    setBusy(true);
    try { await api(`/videos/${videoId}/analysis`, { method }); setShow(false); } catch (e) { toast.show((e as Error).message); }
    await load();
    setBusy(false);
  }
  async function remove() {
    if (await confirm({ title: t("loeschenTitel"), message: t("loeschenText"), confirm: t("loeschen"), danger: true })) await run("DELETE");
  }
  const go = (i: number) => { setShow(true); onSeek(i * a!.stepMs); };
  const top = Math.max(1, ...people), cols = bins(people, 240);
  const puck = !!a?.labels.includes("puck");
  const seen = frame && puck ? frame.some((f) => a!.labels[f[0]!] === "puck") : false;
  return (
    <Section title={t("titel")}>
      <Surface>
        {!a && <p className={s.quota}>{t("start")}</p>}
        {running && (
          <div role="status">
            <p className={s.quota}>{a.status === "queued" ? t("wartet") : t("laeuft", { fertig: a.done.toLocaleString(appLocale()), gesamt: a.total.toLocaleString(appLocale()) })}</p>
            {a.status === "processing" && <div className={s.progress}><div className={s.progressBar} style={{ "--pct": `${Math.min(100, (a.done / Math.max(1, a.total)) * 100)}%` } as React.CSSProperties} /></div>}
          </div>
        )}
        {a?.status === "failed" && <Notice tone="error">{t("fehlgeschlagen")}</Notice>}
        {frame && (
          <>
            <Toggle label={t("zeigen")} hint={t("zeigenHinweis")} checked={show} onChange={(on) => { setShow(on); if (on) onSeek(index * a!.stepMs); }} />
            <p className={s.quota}>{t("stelle", { zeit: clock(index * a!.stepMs), n: people[index]! })}{puck && ` ${seen ? t("puckJa") : t("puckNein")}`}</p>
            {/* Maus und Finger springen in der Kurve, mit der Tastatur geht es über die Knöpfe darunter. */}
            <svg className={s.strip} viewBox={`0 0 ${cols.length} ${top}`} preserveAspectRatio="none" role="img" aria-label={t("verlauf", { max: top })}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); go(Math.min(people.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * people.length)))); }}>
              {cols.map((n, i) => <rect key={i} x={i} y={top - n} width={1} height={n} className={s.stripBar} />)}
              <line x1={((index + 0.5) / people.length) * cols.length} x2={((index + 0.5) / people.length) * cols.length} y1={0} y2={top} className={s.stripNow} />
            </svg>
            <p className={s.hint}>{t("verlauf", { max: top })}</p>
            <div className={s.controls}>
              <Button variant="secondary" isDisabled={index === 0} onPress={() => go(index - 1)}>{t("vorheriges")}</Button>
              <Button variant="secondary" isDisabled={index >= frames.length - 1} onPress={() => go(index + 1)}>{t("naechstes")}</Button>
            </div>
            <p className={s.hint}>{t("grenzen", { modell: a!.model ?? "" })}{!puck && ` ${t("ohnePuck")}`}</p>
          </>
        )}
        {data.canStart && (
          <div className={s.controls}>
            {!running && <Button variant={a ? "secondary" : "primary"} isDisabled={busy} onPress={() => run("POST")}>{a ? t("neu") : t("starten")}</Button>}
            {a && <Button variant="danger" isDisabled={busy} onPress={running ? () => run("DELETE") : remove}>{running ? t("abbrechen") : t("ergebnisLoeschen")}</Button>}
          </div>
        )}
        <WhoSees>{t("werSieht")}</WhoSees>
      </Surface>
    </Section>
  );
}
