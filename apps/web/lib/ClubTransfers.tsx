"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Plus } from "lucide-react";
import { api } from "./api";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, useConfirm, WhoSees } from "./ui";
import { numericDay, type Profile } from "./views";
import s from "../app/verwaltung.module.css";

/** Vereinswechsel eines Spielers: Zugänge von und Abgänge zu anderen Vereinen. Pflegen nur Kaderverantwortliche und Admins. */
export function ClubTransfers({ p, onChange }: { p: Profile; onChange: () => void }) {
  const t = useTranslations("vereinswechsel");
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  if (p.clubTransfers.length === 0 && !p.canManage) return null;
  return (
    <>
      <GroupedList title={t("titel")} footer={<WhoSees>{t("sichtbar")}</WhoSees>}>
        {p.clubTransfers.length === 0 ? <Row>{t("keine")}</Row> : p.clubTransfers.map((x) => (
          <Row key={x.id} sub={x.note ? `${numericDay(x.transferredOn)}. ${x.note}` : numericDay(x.transferredOn)}
            value={p.canManage ? <Button variant="plain" aria-label={t("entfernenName", { verein: x.otherClub })} onPress={async () => {
              if (!(await confirm({ title: t("entfernenFrage"), message: t(x.direction === "in" ? "zugang" : "abgang", { verein: x.otherClub }), confirm: t("entfernen"), danger: true }))) return;
              setError("");
              try { await api(`/players/${p.id}/club-transfers/${x.id}`, { method: "DELETE" }); onChange(); } catch (e: any) { setError(e.message); }
            }}>{t("entfernen")}</Button> : undefined}>
            {t(x.direction === "in" ? "zugang" : "abgang", { verein: x.otherClub })}
          </Row>
        ))}
      </GroupedList>
      {error && !adding && <Notice tone="error">{error}</Notice>}
      {p.canManage && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />{t("eintragenTitel")}</Button></Actions>}
      {p.canManage && adding && (
        <Surface as="form" className={s.form} aria-label={t("eintragenTitel")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const note = String(f.get("note") ?? "").trim();
          setError("");
          try {
            await api(`/players/${p.id}/club-transfers`, { method: "POST", body: { direction: f.get("direction"), otherClub: f.get("otherClub"), transferredOn: f.get("transferredOn"), ...(note && { note }) } });
            setAdding(false); onChange();
          } catch (err: any) { setError(err.message); }
        }}>
          <div className={s.two}>
            <SelectField label={t("richtung")} name="direction" defaultValue="in">
              <option value="in">{t("kommt")}</option>
              <option value="out">{t("geht")}</option>
            </SelectField>
            <Field label={t("andererVerein")} name="otherClub" required maxLength={100} />
            <Field label={t("datum")} name="transferredOn" type="date" required />
          </div>
          <Field label={t("notiz")} name="note" maxLength={300} />
          <p className={s.sub}>{t("kaderHinweis")}</p>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions><Button variant="primary" type="submit">{t("eintragen")}</Button><Button onPress={() => { setError(""); setAdding(false); }}>{t("abbrechen")}</Button></Actions>
        </Surface>
      )}
    </>
  );
}
