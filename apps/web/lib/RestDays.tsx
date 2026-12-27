"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "./api";
import { appLocale } from "./locale";
import { Actions, Button, Notice, useToast } from "./ui";
import u from "../app/umfragen/umfragen.module.css";

export interface RestDay { day: string; rest: boolean; session: boolean }

/**
 * #280: Tage ohne Einheit als Ruhetag bestätigen, damit sie sich von vergessenen Antworten unterscheiden. Tage mit Training oder Spiel
 * sind gekennzeichnet und bleiben bei „Alle ohne Training und Spiel“ frei.
 */
export function RestDays({ playerId, name, days, onSaved }: { playerId: string; name?: string; days: RestDay[]; onSaved: () => Promise<unknown> }) {
  const t = useTranslations("belastung.ruhetage");
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC", weekday: "short", day: "numeric", month: "numeric" });
  const title = name ? t("titelVon", { name }) : t("titel");
  if (!picked) return <Actions><Button aria-label={`${t("eintragen")}: ${title}`} onPress={() => { setError(""); setPicked(new Set(days.filter((d) => d.rest).map((d) => d.day))); }}>{t("eintragen")}</Button></Actions>;

  async function save(now: Set<string>) {
    setBusy(true); setError("");
    try {
      await api(`/players/${playerId}/load/rest-days`, { method: "PUT", body: { rest: days.filter((d) => !d.rest && now.has(d.day)).map((d) => d.day), open: days.filter((d) => d.rest && !now.has(d.day)).map((d) => d.day) } });
      toast.show(t("gespeichert"));
      setPicked(null);
      await onSaved();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const toggle = (day: string, on: boolean) => { const next = new Set(picked); if (on) next.add(day); else next.delete(day); setPicked(next); };
  return (
    <fieldset className={u.fieldset}>
      <legend className={u.legend}>{title}</legend>
      <p className={u.hint}>{t("text")}</p>
      <div className={u.gapTop}><Actions><Button isDisabled={busy} onPress={() => setPicked(new Set([...picked, ...days.filter((d) => !d.session).map((d) => d.day)]))}>{t("alleOhne")}</Button></Actions></div>
      <div className={u.days}>
        {days.map((d) => (
          <label key={d.day} className={u.check}>
            <input type="checkbox" checked={picked.has(d.day)} disabled={busy} onChange={(e) => toggle(d.day, e.target.checked)} />
            {d.session ? t("mitEinheit", { tag: label(d.day) }) : label(d.day)}
          </label>
        ))}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" isDisabled={busy} onPress={() => save(picked)}>{t("speichern")}</Button>
        <Button isDisabled={busy} onPress={() => setPicked(null)}>{t("abbrechen")}</Button>
      </Actions>
    </fieldset>
  );
}
