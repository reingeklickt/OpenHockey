"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FastForward, Pause, Play, Rewind } from "lucide-react";
import { api } from "../../../lib/api";
import { appLocale } from "../../../lib/locale";
import { Button, Loading, LoadError, Notice, Section, SelectField, Shell, Surface, WhoSees } from "../../../lib/ui";
import { SPEEDS, VideoPlayer, type PlayerHandle } from "../../../lib/video/VideoPlayer";
import s from "../../../lib/video/video.module.css";

interface Detail { id: string; teamId: string; title: string; status: string; full: boolean }
interface ListItem { id: string; title: string; status: string }

/**
 * #54 Video II: zwei Videos nebeneinander (am Handy untereinander), z. B. zwei Spiele oder zwei Stellen desselben Videos.
 * Jedes Video lässt sich einzeln stellen; die gemeinsame Leiste spielt, hält, springt und stellt das Tempo für beide.
 * Nur für Personen, die beide Videos ganz sehen dürfen (der Server prüft jeden Abspiel-Link).
 */
export default function Vergleich() {
  const t = useTranslations("video.vergleich");
  const [ids, setIds] = useState<{ a: string | null; b: string | null }>({ a: null, b: null });
  const [a, setA] = useState<Detail | null>(null);
  const [list, setList] = useState<ListItem[] | null>(null);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  // Was wirklich läuft, melden die Abspieler selbst (#385), auch wenn jemand nur einen davon bedient.
  const [runs, setRuns] = useState({ a: false, b: false });
  const [speed, setSpeed] = useState(1);
  const pa = useRef<PlayerHandle>(null);
  const pb = useRef<PlayerHandle>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setIds({ a: q.get("a"), b: q.get("b") });
  }, []);
  useEffect(() => {
    if (!ids.a) return;
    api<Detail>(`/videos/${ids.a}`).then(setA).catch((e) => setError(e.message));
  }, [ids.a]);
  const teamId = a?.teamId;
  const loadList = useCallback(() => {
    if (!teamId) return;
    setListError("");
    api<{ videos: ListItem[] }>(`/teams/${teamId}/videos`).then((r) => setList(r.videos.filter((v) => v.status === "ready"))).catch((e) => setListError(e.message));
  }, [teamId]);
  useEffect(() => { loadList(); }, [loadList]);

  const both = (fn: (p: PlayerHandle) => void) => { if (pa.current) fn(pa.current); if (pb.current) fn(pb.current); };
  const choose = (b: string) => {
    setIds((c) => ({ ...c, b: b || null }));
    setRuns((r) => ({ ...r, b: false }));
    const q = new URLSearchParams(window.location.search);
    if (b) q.set("b", b); else q.delete("b");
    window.history.replaceState(null, "", `?${q.toString()}`);
  };

  if (error) return <Shell title={t("titel")}><Notice tone="error">{error}</Notice></Shell>;
  if (!ids.a) return <Shell title={t("titel")}><Notice>{t("keinVideo")}</Notice></Shell>;
  if (!a) return <Shell title={t("titel")}><Loading lines={6} /></Shell>;
  const other = list?.find((v) => v.id === ids.b) ?? null;
  const missing = !!ids.b && !!list && !other;
  // Läuft auch nur eines, hält die gemeinsame Taste an. Stehen beide, startet sie beide.
  const playing = runs.a || runs.b;

  return (
    <Shell title={t("titel")} back={{ href: `/video/${a.id}`, label: t("zurueck", { name: a.title }) }}>
      {listError ? <LoadError onRetry={loadList}>{t("listeFehler", { grund: listError })}</LoadError> : !list ? <Loading lines={1} /> : list.length === 0 ? <Notice>{t("listeLeer")}</Notice> : (
        <SelectField label={t("zweitesVideo")} value={other?.id ?? ""} onChange={(e) => choose(e.target.value)}>
          <option value="">{t("bitteWaehlen")}</option>
          {list.map((v) => <option key={v.id} value={v.id}>{v.id === a.id ? t("gleichesVideo", { name: v.title }) : v.title}</option>)}
        </SelectField>
      )}
      {missing && !listError && <Notice>{t("nichtMehrDa")}</Notice>}
      {other && (
        <Section title={t("gemeinsam")}>
          <Surface>
            <div className={s.controls} role="group" aria-label={t("gemeinsam")}>
              <Button variant="secondary" onPress={() => both((p) => p.step(-5000))} aria-label={t("beideZurueck5")}><Rewind size={18} aria-hidden /></Button>
              <Button variant="primary" onPress={() => both((p) => (playing ? p.pause() : p.play()))} aria-label={playing ? t("beidePause") : t("beideAbspielen")}>
                {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
              </Button>
              <Button variant="secondary" onPress={() => both((p) => p.step(5000))} aria-label={t("beideVor5")}><FastForward size={18} aria-hidden /></Button>
              <Button variant="secondary" onPress={() => both((p) => p.frame(-1))} aria-label={t("beideBildZurueck")}><ChevronLeft size={18} aria-hidden /></Button>
              <Button variant="secondary" onPress={() => both((p) => p.frame(1))} aria-label={t("beideBildVor")}><ChevronRight size={18} aria-hidden /></Button>
              <label className={s.check}>
                {t("tempo")}
                <select className={s.speed} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                  {SPEEDS.map((x) => <option key={x} value={x}>{`${x.toLocaleString(appLocale())}×`}</option>)}
                </select>
              </label>
            </div>
            <p className={s.hint}>{t("hinweis")}</p>
          </Surface>
        </Section>
      )}
      <div className={s.compare}>
        <section>
          <h2 className={s.compareHead}>{a.title}</h2>
          <VideoPlayer ref={pa} videoId={a.id} compact rate={other ? speed : 1} onPlayingChange={(on) => setRuns((r) => ({ ...r, a: on }))} />
        </section>
        {other && (
          <section>
            <h2 className={s.compareHead}>{other.title}</h2>
            <VideoPlayer key={other.id} ref={pb} videoId={other.id} compact rate={speed} onPlayingChange={(on) => setRuns((r) => ({ ...r, b: on }))} />
          </section>
        )}
      </div>
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
