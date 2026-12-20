"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { PLAYER_POSITIONS, SHOOTS, type PlayerPosition, type SelfEditField, type Shoots } from "@openhockey/shared";
import { api } from "./api";
import { appLocale } from "./locale";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, WhoSees } from "./ui";
import { deDay, type Profile } from "./views";
import s from "../app/verwaltung.module.css";
import { POSITION_L, SHOOTS_L } from "./labels";

/** Ganze Zahl oder null aus einem Formularfeld. */
const num = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === "" ? null : Number(v));

/**
 * M10 Teil A: sportliche Angaben im Spielerprofil. Ansehen für alle mit Profilrecht; Bearbeiten für Trainerstab, Admin und
 * Kader (alles inkl. Rückennummer) oder für Spieler/Eltern nur die vom Verein freigegebenen Felder (`edit.selfFields`).
 */
export function SportProfile({ p, onChange }: { p: Profile; onChange: () => void }) {
  const t = useTranslations("sportprofil");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const may = (f: SelfEditField) => p.edit.sport || p.edit.selfFields.includes(f);
  // M16: Größe und Gewicht pflegt der Verlauf darunter (BodyHistory); hier nur Position, Schusshand, Rückennummer.
  const canEdit = p.edit.sport || p.edit.selfFields.some((f) => f !== "body");
  const body = p.edit.bodyMetrics;
  const numbers = p.sport.numbers;

  if (!editing) {
    return (
      <>
      <GroupedList title={t("sportlicheAngaben")} footer={
        <WhoSees>{t("sehenAlleDieDieses")}{body ? " Größe und Gewicht erfasst der Verein freiwillig." : ""}
          {p.edit.selfFields.length > 0 && " Einige Angaben könnt ihr selbst pflegen."}
        </WhoSees>
      }>
        <Row value={p.sport.position ? POSITION_L[p.sport.position] : t("nichtAngegeben")}>{t("position")}</Row>
        <Row value={p.sport.shoots ? SHOOTS_L[p.sport.shoots] : t("nichtAngegeben")}>{p.sport.position === "goalie" ? t("fanghand") : t("schusshand")}</Row>
        {numbers.map((n) => <Row key={n.teamId} value={n.number === null ? "keine" : `#${n.number}`}>{t("rueckennummer")}{" "}{numbers.length > 1 ? n.teamName : ""}</Row>)}
        {body && <Row sub={p.sport.heightOn ? t("gemessenAm", { v1: deDay(p.sport.heightOn) }) : undefined} value={p.sport.heightCm ? t("cm", { v1: p.sport.heightCm.toLocaleString(appLocale()) }) : t("nichtAngegeben")}>{t("groesse")}</Row>}
        {body && <Row sub={p.sport.weightOn ? t("gemessenAm", { v1: deDay(p.sport.weightOn) }) : undefined} value={p.sport.weightKg ? t("kg", { v1: p.sport.weightKg.toLocaleString(appLocale()) }) : t("nichtAngegeben")}>{t("gewicht")}</Row>}
      </GroupedList>
      {canEdit && <Actions><Button onPress={() => { setError(""); setEditing(true); }}>{t("sportlicheAngabenBearbeiten")}</Button></Actions>}
      </>
    );
  }

  return (
    <Surface as="form" className={s.form} aria-label={t("sportlicheAngabenBearbeiten")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const patch: Record<string, unknown> = {};
      if (may("position")) patch.position = (f.get("position") as PlayerPosition | "") || null;
      if (may("shoots")) patch.shoots = (f.get("shoots") as Shoots | "") || null;
      setError("");
      try {
        await api(`/players/${p.id}/sport`, { method: "PATCH", body: patch });
        if (p.edit.sport) {
          for (const n of numbers) {
            const next = num(f.get(`number-${n.teamId}`));
            if (next !== n.number) await api(`/teams/${n.teamId}/numbers/${p.id}`, { method: "PUT", body: { number: next } });
          }
        }
        setEditing(false);
        onChange();
      } catch (err: any) { setError(err.message); }
    }}>
      <h2 className={s.label}>{t("sportlicheAngaben")}</h2>
      <div className={s.two}>
        {may("position") && (
          <SelectField label={t("position")} name="position" defaultValue={p.sport.position ?? ""}>
            <option value="">{t("nichtAngegeben")}</option>
            {PLAYER_POSITIONS.map((x) => <option key={x} value={x}>{POSITION_L[x]}</option>)}
          </SelectField>
        )}
        {may("shoots") && (
          <SelectField label={t("schusshandBeiTorhueternFanghand")} name="shoots" defaultValue={p.sport.shoots ?? ""}>
            <option value="">{t("nichtAngegeben")}</option>
            {SHOOTS.map((x) => <option key={x} value={x}>{SHOOTS_L[x]}</option>)}
          </SelectField>
        )}
        {p.edit.sport && numbers.map((n) => (
          <Field key={n.teamId} label={t("rueckennummer2", { teamName: n.teamName })} name={`number-${n.teamId}`} type="number" inputMode="numeric" min={0} max={99} defaultValue={n.number ?? ""} hint={t("n0Bis99Eindeutig")} />
        ))}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit">{t("speichern")}</Button>
        <Button onPress={() => setEditing(false)}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}
