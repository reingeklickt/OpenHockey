"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Plus } from "lucide-react";

import { api } from "./api";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, useConfirm, WhoSees } from "./ui";
import { numericDay, type Profile } from "./views";
import s from "../app/verwaltung.module.css";
import { LOAN_L } from "./labels";
import { tx } from "./locale";

/** M10 Teil C: Leihen eines Spielers (laufend und künftig). Eintragen und Entfernen nur für Kaderverantwortliche und Admins. */
export function Loans({ p, onChange }: { p: Profile; onChange: () => void }) {
  const t = useTranslations("leihgaben");
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  if (p.loans.length === 0 && !p.canManage) return null;
  return (
    <>
      <GroupedList title={t("leihe")} footer={<WhoSees>{t("sehenAlleDieDieses")}</WhoSees>}>
        {p.loans.length === 0 ? <Row>{t("keineLaufendeOderGeplante")}</Row> : p.loans.map((l) => (
          <Row key={l.id} sub={`${tx()("allgemein.vonBis", { from: numericDay(l.startsOn), to: numericDay(l.endsOn) })}${l.note ? `. ${l.note}` : ""}`}
            value={p.canManage ? <Button variant="plain" aria-label={t("leiheEntfernen", { otherClub: l.otherClub })} onPress={async () => {
              if (!(await confirm({ title: t("leiheEntfernen2"), message: t("bis", { v1: LOAN_L[l.direction], otherClub: l.otherClub, v3: numericDay(l.startsOn), v4: numericDay(l.endsOn) }), confirm: t("entfernen"), danger: true }))) return;
              setError("");
              try { await api(`/players/${p.id}/loans/${l.id}`, { method: "DELETE" }); onChange(); } catch (e: any) { setError(e.message); }
            }}>{t("entfernen")}</Button> : undefined}>
            {LOAN_L[l.direction]} {l.otherClub}
          </Row>
        ))}
      </GroupedList>
      {error && !adding && <Notice tone="error">{error}</Notice>}
      {p.canManage && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />{t("leiheEintragen")}</Button></Actions>}
      {p.canManage && adding && (
        <Surface as="form" className={s.form} aria-label={t("leiheEintragen")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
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
            <SelectField label={t("richtung")} name="direction" defaultValue="in">
              <option value="in">{t("spieltBeiUnsAusgeliehen")}</option>
              <option value="out">{t("spieltWoandersVerliehenAn")}</option>
            </SelectField>
            <Field label={t("andererVerein")} name="otherClub" required maxLength={100} />
            <Field label={t("von")} name="startsOn" type="date" required />
            <Field label={t("bis2")} name="endsOn" type="date" required />
          </div>
          <Field label={t("notizOptional")} name="note" maxLength={300} />
          {error && <Notice tone="error">{error}</Notice>}
          <Actions><Button variant="primary" type="submit">{t("eintragen")}</Button><Button onPress={() => { setError(""); setAdding(false); }}>{t("abbrechen")}</Button></Actions>
        </Surface>
      )}
    </>
  );
}
