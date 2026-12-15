"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { LOAN_DE } from "@openhockey/shared";
import { api } from "./api";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, useConfirm, WhoSees } from "./ui";
import { deDay, type Profile } from "./views";
import s from "../app/verwaltung.module.css";

/** M10 Teil C: Leihen eines Spielers (laufend und künftig). Eintragen und Entfernen nur für Kaderverantwortliche und Admins. */
export function Loans({ p, onChange }: { p: Profile; onChange: () => void }) {
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  if (p.loans.length === 0 && !p.canManage) return null;
  return (
    <>
      <GroupedList title="Leihe" footer={<WhoSees>Sehen alle, die dieses Profil sehen dürfen. Pflegen Kaderverantwortliche und Admins.</WhoSees>}>
        {p.loans.length === 0 ? <Row>Keine laufende oder geplante Leihe.</Row> : p.loans.map((l) => (
          <Row key={l.id} sub={`${deDay(l.startsOn)} bis ${deDay(l.endsOn)}${l.note ? ` · ${l.note}` : ""}`}
            value={p.canManage ? <Button variant="plain" aria-label={`Leihe ${l.otherClub} entfernen`} onPress={async () => {
              if (!(await confirm({ title: "Leihe entfernen?", message: `${LOAN_DE[l.direction]} ${l.otherClub}, ${deDay(l.startsOn)} bis ${deDay(l.endsOn)}.`, confirm: "Entfernen", danger: true }))) return;
              try { await api(`/players/${p.id}/loans/${l.id}`, { method: "DELETE" }); onChange(); } catch (e: any) { setError(e.message); }
            }}>Entfernen</Button> : undefined}>
            {LOAN_DE[l.direction]} {l.otherClub}
          </Row>
        ))}
      </GroupedList>
      {error && <Notice tone="error">{error}</Notice>}
      {p.canManage && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />Leihe eintragen</Button></Actions>}
      {p.canManage && adding && (
        <Surface as="form" className={s.form} aria-label="Leihe eintragen" onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const note = String(f.get("note") ?? "").trim();
          setError("");
          try {
            await api(`/players/${p.id}/loans`, { method: "POST", body: { direction: f.get("direction"), otherClub: f.get("otherClub"), startsOn: f.get("startsOn"), endsOn: f.get("endsOn"), ...(note && { note }) } });
            setAdding(false); onChange();
          } catch (err: any) { setError(err.message); }
        }}>
          <div className={s.two}>
            <SelectField label="Richtung" name="direction" defaultValue="in">
              <option value="in">Spielt bei uns (ausgeliehen von)</option>
              <option value="out">Spielt woanders (verliehen an)</option>
            </SelectField>
            <Field label="Anderer Verein" name="otherClub" required maxLength={100} />
            <Field label="Von" name="startsOn" type="date" required />
            <Field label="Bis" name="endsOn" type="date" required />
          </div>
          <Field label="Notiz (optional)" name="note" maxLength={300} />
          <Actions><Button variant="primary" type="submit">Eintragen</Button><Button onPress={() => setAdding(false)}>Abbrechen</Button></Actions>
        </Surface>
      )}
    </>
  );
}
