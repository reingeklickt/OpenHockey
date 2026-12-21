"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { UserPlus, X } from "lucide-react";
import { STAFF_ROLES } from "@openhockey/shared";
import { api } from "../../lib/api";
import { Button, Field, SelectField } from "../../lib/ui";
import { STAFF_ROLE_L } from "../../lib/labels";
import s from "../verwaltung.module.css";

export interface StaffNow { userId: string; name: string; role: string }
export interface StaffAdd { fromTeamId: string; userId: string; role: string; title?: string | null; name?: string }

const ROLE_L: Record<string, string> = STAFF_ROLE_L;
export const dropKey = (teamId: string, userId: string, role: string) => `${teamId}|${userId}|${role}`;

/**
 * #94 Kaderplanung: Trainerstab des Nachfolgeteams planen. Wer jetzt im Stab ist, geht mit (abwählbar); neue Personen
 * plant nur, wer Teams pflegt (Admin), wie beim Trainerstab in den Stammdaten.
 */
export function StaffPlan({ teamId, copy, current, drop, add, canAdd, onDrop, onAdd, onRemove }: {
  teamId: string; copy: boolean; current: StaffNow[]; drop: Set<string>; add: StaffAdd[]; canAdd: boolean;
  onDrop: (key: string, dropped: boolean) => void; onAdd: (x: StaffAdd) => void; onRemove: (x: StaffAdd) => void;
}) {
  const t = useTranslations("saisonwechsel.stab");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [person, setPerson] = useState("");
  const [role, setRole] = useState<string>("head_coach");
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (!open) return;
    let stop = false;
    const timer = setTimeout(() => {
      api<{ users: { id: string; name: string }[] }>(`/admin/users?limit=50${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
        .then((r) => { if (!stop) setPeople(r.users); }).catch(() => {});
    }, q ? 300 : 0);
    return () => { stop = true; clearTimeout(timer); };
  }, [open, q]);

  const mine = add.filter((x) => x.fromTeamId === teamId);
  return (
    <div className={s.blockBody}>
      <span className={s.label}>{t("titel")}</span>
      {copy && current.length > 0 && (
        <ul className={s.list}>
          {current.map((x) => {
            const key = dropKey(teamId, x.userId, x.role);
            return (
              <li key={key} className={s.item}>
                <label className={s.pick}>
                  <input type="checkbox" checked={!drop.has(key)} onChange={(e) => onDrop(key, !e.target.checked)} />
                  <span>{x.name} <span className={s.sub}>{ROLE_L[x.role] ?? x.role}</span></span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {!copy && <p className={s.hint}>{t("ohneUebernahme")}</p>}
      {mine.length > 0 && (
        <ul className={s.list}>
          {mine.map((x) => (
            <li key={dropKey(teamId, x.userId, x.role)} className={s.item}>
              <div className={s.itemMain}><span className={s.itemTitle}>{x.name ?? t("person")}</span><span className={s.sub}>{t("neuAls", { role: ROLE_L[x.role] ?? x.role })}{x.title ? ` · ${x.title}` : ""}</span></div>
              <Button variant="plain" aria-label={t("entfernen", { name: x.name ?? t("person") })} onPress={() => onRemove(x)}><X size={18} aria-hidden /></Button>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (open ? (
        <div className={s.form}>
          <Field label={t("suchen")} value={q} onChange={(e) => setQ(e.target.value)} />
          <SelectField label={t("person")} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">{t("bitteWaehlen")}</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
          <div className={s.two}>
            <SelectField label={t("funktion")} value={role} onChange={(e) => setRole(e.target.value)}>
              {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_L[r]}</option>)}
            </SelectField>
            <Field label={t("bezeichnung")} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className={s.gapTop}>
            <Button variant="primary" isDisabled={!person} onPress={() => {
              onAdd({ fromTeamId: teamId, userId: person, role, title: title.trim() || null, name: people.find((p) => p.id === person)?.name });
              setPerson(""); setTitle(""); setOpen(false);
            }}>{t("einplanen")}</Button>
          </div>
        </div>
      ) : <Button onPress={() => setOpen(true)}><UserPlus size={18} aria-hidden />{t("personEinplanen")}</Button>)}
    </div>
  );
}
