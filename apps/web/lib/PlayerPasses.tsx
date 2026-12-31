"use client";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "./api";
import { Actions, Button, Field, GroupedList, Notice, Row, StatusPill, Surface, useConfirm, WhoSees } from "./ui";
import { numericDay, type Profile } from "./views";
import s from "../app/verwaltung.module.css";

type Pass = NonNullable<Profile["passes"]>[number];
const STATUS = { valid: ["success", "gueltig"], expiring: ["warning", "laeuftAb"], expired: ["error", "abgelaufen"], upcoming: ["neutral", "kommend"] } as const;

/** M23: Spielerpässe mit Verband, Nummer und Gültigkeit. Pflegen nur Kaderverantwortliche und Admins. */
export function PlayerPasses({ p, onChange }: { p: Profile; onChange: () => void }) {
  const t = useTranslations("spielerpass");
  const confirm = useConfirm();
  const listId = useId();
  /** `null` = zu, "new" = neuer Pass, sonst der Pass, der gerade geändert wird. */
  const [open, setOpen] = useState<Pass | "new" | null>(null);
  const [error, setError] = useState("");
  if (!p.passes || (p.passes.length === 0 && !p.canManage)) return null;
  const edit = open === "new" ? null : open;

  const period = (x: Pass) => (x.validFrom && x.validTo ? t("vonBis", { von: numericDay(x.validFrom), bis: numericDay(x.validTo) })
    : x.validTo ? t("bisTag", { bis: numericDay(x.validTo) }) : x.validFrom ? t("abUnbefristet", { von: numericDay(x.validFrom) }) : t("unbefristet"));
  const remove = async (x: Pass) => {
    if (!(await confirm({ title: t("entfernenFrage"), message: `${x.association}, ${x.number}`, confirm: t("entfernen"), danger: true }))) return;
    setError("");
    try { await api(`/players/${p.id}/passes/${x.id}`, { method: "DELETE" }); setOpen(null); onChange(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <GroupedList title={t("titel")} footer={<WhoSees>{t("sichtbar")}</WhoSees>}>
        {p.passes.length === 0 ? <Row>{t("keine")}</Row> : p.passes.map((x) => (
          <Row key={x.id} sub={`${x.association}. ${period(x)}`} value={
            <>
              <StatusPill tone={STATUS[x.status][0]}>{t(STATUS[x.status][1])}</StatusPill>
              {p.canManage && <Button variant="plain" aria-label={t("aendernName", { nummer: x.number })} onPress={() => { setError(""); setOpen(x); }}>{t("aendern")}</Button>}
            </>
          }>{x.number}</Row>
        ))}
      </GroupedList>
      {p.canManage && !open && <Actions><Button onPress={() => { setError(""); setOpen("new"); }}><Plus size={18} aria-hidden />{t("eintragenTitel")}</Button></Actions>}
      {p.canManage && open && (
        <Surface as="form" key={edit?.id ?? "new"} className={s.form} aria-label={t(edit ? "aendernTitel" : "eintragenTitel")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setError("");
          try {
            await api(`/players/${p.id}/passes${edit ? `/${edit.id}` : ""}`, { method: edit ? "PUT" : "POST", body: {
              association: f.get("association"), number: f.get("number"), validFrom: f.get("validFrom") || null, validTo: f.get("validTo") || null,
            } });
            setOpen(null); onChange();
          } catch (err) { setError((err as Error).message); }
        }}>
          <div className={s.two}>
            <Field label={t("verband")} name="association" required maxLength={100} list={listId} autoComplete="off" defaultValue={edit?.association} />
            <Field label={t("nummer")} name="number" required maxLength={40} autoComplete="off" defaultValue={edit?.number} />
            <Field label={t("gueltigVon")} name="validFrom" type="date" defaultValue={edit?.validFrom ?? ""} />
            <Field label={t("gueltigBis")} name="validTo" type="date" defaultValue={edit?.validTo ?? ""} />
          </div>
          <datalist id={listId}>{p.passAssociations.map((a) => <option key={a} value={a} />)}</datalist>
          <p className={s.sub}>{t("hinweis")}</p>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions>
            <Button variant="primary" type="submit">{t(edit ? "speichern" : "eintragen")}</Button>
            <Button onPress={() => setOpen(null)}>{t("abbrechen")}</Button>
            {edit && <Button variant="danger" onPress={() => remove(edit)}>{t("entfernen")}</Button>}
          </Actions>
        </Surface>
      )}
    </>
  );
}
