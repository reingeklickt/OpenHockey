"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { RATING_PARTS, type RatingPart } from "@openhockey/shared";
import { api } from "../../lib/api";
import { fmtResult } from "../../lib/tests/TestHistory";
import { fmtMoment, useBasisText, type Judgement, type RatingBasis } from "../../lib/tests/rating";
import { Actions, Button, LoadError, Notice, Section, Surface, TextArea, Toggle, useToast } from "../../lib/ui";
import st from "./tests.module.css";

interface Status {
  state: "open" | "empty" | "unknown" | "recorded"; recordedAt: string | null; canCorrect: boolean;
  corrections: { at: string; parts: RatingPart[]; reason: string; players: number }[];
}
type Side = RatingBasis & Pick<Judgement, "target">;
interface Preview { hash: string; players: { id: string; firstName: string; lastName: string; changes: { test: string; unit: string | null; decimals: number; before: Side; after: Side }[] }[] }

/**
 * #321 (docs/Richtwerte-Stand-Plan.md): nach welchem Maßstab der Testtag bewertet ist, und die Berichtigung einer falschen Angabe.
 * Erst die Vorschau, dann Auswahl und Grund; die erste Bewertung bleibt erhalten. Nur für den Trainerstab.
 */
export function DayRatings({ id, closed }: { id: string; closed: boolean }) {
  const t = useTranslations("leistungstests.bewertung");
  const toast = useToast();
  const basisText = useBasisText();
  const [status, setStatus] = useState<Status | null>(null);
  const [again, setAgain] = useState(0);
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState<RatingPart[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let stale = false;
    setLoadError("");
    // Den alten Stand nicht stehen lassen: Nach dem Abschließen oder einer Berichtigung wäre er falsch.
    api<Status>(`/test-days/${id}/ratings`).then((r) => { if (!stale) setStatus(r); }).catch((e: Error) => { if (!stale) { setStatus(null); setLoadError(e.message); } });
    return () => { stale = true; };
  }, [id, closed, again]);
  // Wieder geöffnet: Eine begonnene Berichtigung gilt nicht mehr.
  useEffect(() => { if (!closed) reset(); }, [closed]);

  function reset() { setEditing(false); setParts([]); setPreview(null); setChosen([]); setReason(""); setError(""); }
  const pick = (part: RatingPart, on: boolean) => { setParts(on ? [...parts, part] : parts.filter((p) => p !== part)); setPreview(null); setChosen([]); };

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const show = () => run(async () => {
    setPreview(null); setChosen([]);
    setPreview(await api<Preview>(`/test-days/${id}/ratings/preview`, { method: "POST", body: { parts } }));
  });
  const save = () => run(async () => {
    try { await api(`/test-days/${id}/ratings/corrections`, { method: "POST", body: { parts, playerIds: chosen, reason: reason.trim(), hash: preview!.hash } }); }
    catch (e) { if ((e as { status?: number }).status === 409) { setPreview(null); setChosen([]); } throw e; }
    toast.show(t("gespeichert"));
    reset();
    setAgain((n) => n + 1);
  });

  const side = (x: Side, decimals: number, unit: string | null) => {
    if (!x.target) return t("keiner");
    const num = (v: number) => `${fmtResult(v, decimals)}${unit ? ` ${unit}` : ""}`;
    return x.target.minValue === null ? t("zielKurz", { wert: num(x.target.value) }) : t("zielMindestKurz", { wert: num(x.target.value), mindest: num(x.target.minValue) });
  };
  if (!status) return loadError ? <Section title={t("titel")}><LoadError onRetry={() => setAgain((n) => n + 1)}>{loadError}</LoadError></Section> : null;
  return (
    <Section title={t("titel")}>
      <Surface>
        <p className={st.hint}>{status.state === "recorded" ? t("festgehalten", { datum: fmtMoment(status.recordedAt!) }) : status.state === "unknown" ? t("tagUnbekannt") : status.state === "empty" ? t("leer") : t("nachAbschluss")}</p>
        {status.corrections.length > 0 && (
          <>
            <h3 className={st.subTitle}>{t("korrekturen")}</h3>
            <ul className={st.ratingList}>
              {status.corrections.map((c, i) => (
                <li key={i}>{t("korrektur", { datum: fmtMoment(c.at), teile: c.parts.map((p) => t(`teil_${p}`)).join(", "), athleten: c.players })}<span className={st.hint}>{c.reason}</span></li>
              ))}
            </ul>
          </>
        )}
        {status.canCorrect && !editing && <Actions><Button variant="secondary" onPress={() => setEditing(true)}>{t("berichtigen")}</Button></Actions>}
        {status.canCorrect && editing && (
          <>
            <h3 className={st.subTitle}>{t("wasFalsch")}</h3>
            <p className={st.hint}>{t("wasHinweis")}</p>
            {RATING_PARTS.map((p) => <Toggle key={p} label={t(`teil_${p}`)} hint={t(`teil_${p}_hinweis`)} checked={parts.includes(p)} onChange={(on) => pick(p, on)} disabled={busy} />)}
            {preview && (preview.players.length === 0 ? <Notice tone="info">{t("nichtsZuAendern")}</Notice> : (
              <>
                <h3 className={st.subTitle}>{t("fuerWen")}</h3>
                {preview.players.map((p) => (
                  <Toggle key={p.id} label={`${p.firstName} ${p.lastName}`} checked={chosen.includes(p.id)} disabled={busy}
                    onChange={(on) => setChosen(on ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))}
                    hint={p.changes.map((c, i) => <span key={i} className={st.ratingChange}>{t("aenderung", {
                      test: c.test, vorher: side(c.before, c.decimals, c.unit), vorherGrund: basisText(c.before), nachher: side(c.after, c.decimals, c.unit), nachherGrund: basisText(c.after),
                    })}</span>)} />
                ))}
                <TextArea label={t("grund")} hint={t("grundHinweis")} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              </>
            ))}
            {error && <Notice tone="error">{error}</Notice>}
            <Actions>
              {preview?.players.length
                ? <Button onPress={save} isDisabled={busy || !chosen.length || reason.trim().length < 3}>{t("speichern")}</Button>
                : <Button onPress={show} isDisabled={busy || !parts.length}>{t("vorschau")}</Button>}
              <Button variant="plain" onPress={reset} isDisabled={busy}>{t("abbrechen")}</Button>
            </Actions>
          </>
        )}
      </Surface>
    </Section>
  );
}
