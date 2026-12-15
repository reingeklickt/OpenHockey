"use client";
import { useState } from "react";
import { HEIGHT_RANGE, PLAYER_POSITIONS, POSITION_DE, SHOOTS, SHOOTS_DE, WEIGHT_RANGE, type PlayerPosition, type SelfEditField, type Shoots } from "@openhockey/shared";
import { api } from "./api";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, WhoSees } from "./ui";
import type { Profile } from "./views";
import s from "../app/verwaltung.module.css";

/** Ganze Zahl oder null aus einem Formularfeld. */
const num = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === "" ? null : Number(v));

/**
 * M10 Teil A: sportliche Angaben im Spielerprofil. Ansehen für alle mit Profilrecht; Bearbeiten für Trainerstab, Admin und
 * Kader (alles inkl. Rückennummer) oder für Spieler/Eltern nur die vom Verein freigegebenen Felder (`edit.selfFields`).
 */
export function SportProfile({ p, onChange }: { p: Profile; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const may = (f: SelfEditField) => p.edit.sport || p.edit.selfFields.includes(f);
  const canEdit = p.edit.sport || p.edit.selfFields.length > 0;
  const body = p.edit.bodyMetrics;
  const numbers = p.sport.numbers;

  if (!editing) {
    return (
      <>
      <GroupedList title="Sportliche Angaben" footer={
        <WhoSees>
          Sehen alle, die dieses Profil sehen dürfen.{body ? " Größe und Gewicht erfasst der Verein freiwillig." : ""}
          {p.edit.selfFields.length > 0 && " Einige Angaben könnt ihr selbst pflegen."}
        </WhoSees>
      }>
        <Row value={p.sport.position ? POSITION_DE[p.sport.position] : "nicht angegeben"}>Position</Row>
        <Row value={p.sport.shoots ? SHOOTS_DE[p.sport.shoots] : "nicht angegeben"}>{p.sport.position === "goalie" ? "Fanghand" : "Schusshand"}</Row>
        {numbers.map((n) => <Row key={n.teamId} value={n.number === null ? "keine" : `#${n.number}`}>Rückennummer {numbers.length > 1 ? n.teamName : ""}</Row>)}
        {body && <Row value={p.sport.heightCm ? `${p.sport.heightCm} cm` : "nicht angegeben"}>Größe</Row>}
        {body && <Row value={p.sport.weightKg ? `${p.sport.weightKg} kg` : "nicht angegeben"}>Gewicht</Row>}
      </GroupedList>
      {canEdit && <Actions><Button onPress={() => { setError(""); setEditing(true); }}>Sportliche Angaben bearbeiten</Button></Actions>}
      </>
    );
  }

  return (
    <Surface as="form" className={s.form} aria-label="Sportliche Angaben bearbeiten" onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const patch: Record<string, unknown> = {};
      if (may("position")) patch.position = (f.get("position") as PlayerPosition | "") || null;
      if (may("shoots")) patch.shoots = (f.get("shoots") as Shoots | "") || null;
      if (body && may("body")) { patch.heightCm = num(f.get("heightCm")); patch.weightKg = num(f.get("weightKg")); }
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
      <h2 className={s.label}>Sportliche Angaben</h2>
      <div className={s.two}>
        {may("position") && (
          <SelectField label="Position" name="position" defaultValue={p.sport.position ?? ""}>
            <option value="">nicht angegeben</option>
            {PLAYER_POSITIONS.map((x) => <option key={x} value={x}>{POSITION_DE[x]}</option>)}
          </SelectField>
        )}
        {may("shoots") && (
          <SelectField label="Schusshand (bei Torhütern Fanghand)" name="shoots" defaultValue={p.sport.shoots ?? ""}>
            <option value="">nicht angegeben</option>
            {SHOOTS.map((x) => <option key={x} value={x}>{SHOOTS_DE[x]}</option>)}
          </SelectField>
        )}
        {p.edit.sport && numbers.map((n) => (
          <Field key={n.teamId} label={`Rückennummer ${n.teamName}`} name={`number-${n.teamId}`} type="number" inputMode="numeric" min={0} max={99} defaultValue={n.number ?? ""} hint="0 bis 99, eindeutig im Team" />
        ))}
        {body && may("body") && <Field label="Größe in cm" name="heightCm" type="number" inputMode="numeric" min={HEIGHT_RANGE.min} max={HEIGHT_RANGE.max} defaultValue={p.sport.heightCm ?? ""} />}
        {body && may("body") && <Field label="Gewicht in kg" name="weightKg" type="number" inputMode="numeric" min={WEIGHT_RANGE.min} max={WEIGHT_RANGE.max} defaultValue={p.sport.weightKg ?? ""} />}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit">Speichern</Button>
        <Button onPress={() => setEditing(false)}>Abbrechen</Button>
      </Actions>
    </Surface>
  );
}
