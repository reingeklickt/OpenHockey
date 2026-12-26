"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { Upload } from "lucide-react";
import { api, fmt, getClub } from "../api";
import { Button, Field, Notice, SelectField } from "../ui";
import { serverText } from "../locale";
import s from "./video.module.css";

/** Teilgröße beim Hochladen: klein genug für langsame Leitungen und den Proxy der Web-App. */
const CHUNK = 4 * 1024 * 1024;

/**
 * v0.9.0 Teil K: Video hochladen. Erst beim Server anmelden (Größe gegen das Kontingent geprüft), dann per tus in Teilen
 * hochladen (tus-js-client, MIT). Bricht die Verbindung ab, geht es beim nächsten Versuch mit derselben Datei an der
 * gleichen Stelle weiter (`resumeFor`: Video, das noch auf seine Datei wartet). `onActive` meldet +1/−1, solange etwas läuft:
 * Die Seite darf das Feld dann nicht ausblenden, sonst liefe das Hochladen ohne Fortschritt, „Anhalten“ und Fehlermeldung weiter.
 */
export function VideoUpload({ teamId, games, resumeFor, replaces, onDone, onActive, tz = "Europe/Berlin" }: {
  tz?: string; teamId: string; games: { id: string; opponent: string; startsAt: string | null }[]; resumeFor?: { id: string; title: string } | null;
  /** Geschnittene Fassung dieses Videos (Einwilligung fehlt): Spiel und Löschfrist übernimmt der Server. */
  replaces?: { id: string; title: string; cutOut: string[] }; onDone: () => void; onActive: (by: 1 | -1) => void;
}) {
  const t = useTranslations("video");
  const [title, setTitle] = useState(resumeFor?.title ?? replaces?.title ?? "");
  const [gameId, setGameId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** Vom Klick bis zum ersten Teil: Ein zweiter Klick lüde sonst dieselbe Datei zweimal in dasselbe Video. */
  const [preparing, setPreparing] = useState(false);
  const active = preparing || pct !== null;
  useEffect(() => {
    if (!active) return;
    onActive(1);
    return () => onActive(-1);
  }, [active, onActive]);
  const running = useRef<{ abort: (b?: boolean) => Promise<void> } | null>(null);

  async function start() {
    if (!file || active) return;
    setMsg(null); setPreparing(true);
    try {
      const id = resumeFor?.id ?? (await api<{ id: string }>(`/teams/${teamId}/videos`, { method: "POST", body: { title: title.trim() || file.name, bytes: file.size, gameId: gameId || null, replaces: replaces && { videoId: replaces.id, cutOut: replaces.cutOut } } })).id;
      const { Upload } = await import("tus-js-client");
      const club = getClub();
      const up = new Upload(file, {
        endpoint: "/api/video-uploads",
        chunkSize: CHUNK,
        retryDelays: [0, 2000, 5000, 10000, 20000],
        metadata: { videoId: id, filename: file.name },
        headers: club ? { "x-club-id": club } : {},
        // Gleiches Video und gleiche Datei = Fortsetzen; der Server kennt die Id aus der Anmeldung.
        fingerprint: async (f) => `oh-video-${id}-${(f as File).size}-${(f as File).lastModified}`,
        removeFingerprintOnSuccess: true,
        onProgress: (sent, total) => setPct(Math.floor((sent / total) * 100)),
        onError: (e) => { setPct(null); setMsg({ ok: false, text: uploadError(e) || t("uploadFehler") }); },
        onSuccess: () => { setPct(null); setFile(null); setMsg({ ok: true, text: t("uploadFertig") }); onDone(); },
      });
      running.current = up;
      const previous = await up.findPreviousUploads();
      if (previous[0]) up.resumeFromPreviousUpload(previous[0]);
      setPct(0);
      up.start();
    } catch (e: any) {
      setPct(null);
      setMsg({ ok: false, text: e?.message ?? t("uploadFehler") });
    } finally { setPreparing(false); }
  }

  return (
    <div className={s.upload}>
      {!resumeFor && <Field label={t("titelFeld")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />}
      {!resumeFor && games.length > 0 && (
        <SelectField label={t("spielFeld")} hint={t("spielHinweis")} value={gameId} onChange={(e) => setGameId(e.target.value)}>
          <option value="">{t("keinSpiel")}</option>
          {/* QA 21.12.: mit Datum, sonst sind Hin- und Rückspiel gegen denselben Gegner nicht zu unterscheiden. */}
          {games.map((g) => <option key={g.id} value={g.id}>{g.startsAt ? `${g.opponent}, ${fmt(g.startsAt, tz)}` : g.opponent}</option>)}
        </SelectField>
      )}
      <div className={s.field}>
        <span className={s.label} id={`file-label-${resumeFor?.id ?? teamId}`}>{resumeFor ? t("dateiFortsetzen", { title: resumeFor.title }) : t("dateiFeld")}</span>
        <label className={s.fileLabel} data-disabled={active || undefined}>
          <Upload size={18} aria-hidden />{file ? file.name : t("dateiWaehlen")}
          <input className={s.file} type="file" accept="video/*" aria-labelledby={`file-label-${resumeFor?.id ?? teamId}`}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={active} />
        </label>
      </div>
      {pct !== null && (
        <>
          <div className={s.progress} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("fortschritt")}>
            <div className={s.progressBar} style={{ "--pct": `${pct}%` } as CSSProperties} />
          </div>
          <p className={s.hint}>{t("hochladenProzent", { pct })}</p>
        </>
      )}
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      <div className={s.controls}>
        <Button variant="primary" onPress={start} isDisabled={!file || active}>{resumeFor ? t("fortsetzen") : t("hochladen")}</Button>
        {pct !== null && <Button variant="secondary" onPress={() => { void running.current?.abort(); setPct(null); setMsg({ ok: true, text: t("pausiert") }); }}>{t("anhalten")}</Button>}
      </div>
    </div>
  );
}

/** Meldung des Upload-Servers (deutsch aus der API, z. B. falsche Dateigröße) in der App-Sprache; leer = allgemeine Meldung. */
function uploadError(e: unknown): string {
  const body = (e as any)?.originalResponse?.getBody?.();
  return typeof body === "string" && body.trim() ? serverText(body.trim()) : "";
}
