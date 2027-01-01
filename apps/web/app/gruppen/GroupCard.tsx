"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Actions, Button, Field, Notice, SelectField, Surface, useConfirm, useToast } from "../../lib/ui";
import { partnerIdOf, PartnerSelect, type PartnerOption } from "../partner/parts";
import v from "../verwaltung.module.css";
import s from "./gruppen.module.css";
import { appLocale, tx, serverText } from "../../lib/locale";
import { localizedAt } from "../../lib/labels";

export interface Member { id: string; userId: string; name: string; functionId: string | null; validFrom: string; validTo: string | null; active: boolean }
export interface Group {
  id: string; name: string; description: string | null; teamId: string | null; teamName: string | null; teamArchived: boolean; visibility: string;
  /** M14: Abteilungsgruppe (Rechte in allen Teams der Abteilung). */
  areaId: string | null; areaName: string | null;
  /** M22: Partner, zu dem die Gruppe gehört. */
  partnerId: string | null;
  functions: { id: string; name: string }[];
  grants: { functionId: string | null; actions: string[] }[];
  members: Member[];
}
export interface Grantable { action: string; label: string }

export const VISIBILITY_DE = localizedAt("gruppen.karte.visibilityDe", ["group", "team", "club"] as const) as Readonly<Record<string, string>>;

const fmt = (iso: string) => new Date(iso).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" });
const today = () => new Date().toISOString().slice(0, 10);

/** Eine Gruppe in der Verwaltung: zugeklappt eine Zeile mit Zählern, aufgeklappt Angaben, Funktionen, Mitglieder und Rechte. */
export function GroupCard({ group: g, grantable, onChange, onDelete, badge, partners }: {
  group: Group; grantable: Grantable[]; onChange: () => Promise<void>; onDelete: () => void; badge?: React.ReactNode; partners: PartnerOption[];
}) {
  const tr = useTranslations("gruppen.karte");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const active = g.members.filter((m) => m.active);
  const rights = new Set(g.grants.flatMap((x) => x.actions)).size;
  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    try { await fn(); await onChange(); return true; } catch (e: any) { setError(e.message); return false; }
  };

  return (
    <Surface className={s.card}>
      <div className={s.head}>
        <div className={s.headMain}>
          <h3 className={s.name}>{g.name}</h3>
          <span className={v.sub}>
            {[tx()("gruppen.karte.mitgliederAnzahl", { count: active.length }), g.functions.length ? tx()("gruppen.karte.funktionenAnzahl", { count: g.functions.length }) : null,
              rights ? tx()("gruppen.karte.rechteAnzahl", { count: rights }) : tx()("gruppen.karte.keineRechte"), tx()("gruppen.karte.sichtbar", { v: VISIBILITY_DE[g.visibility] ?? g.visibility })].filter(Boolean).join(", ")}
          </span>
          {g.description && !open && <p className={`${v.hint} ${s.desc}`}>{g.description}</p>}
        </div>
        {badge}
        <Button variant="secondary" onPress={() => setOpen(!open)} aria-expanded={open}>{open ? tr("zuklappen") : tr("bearbeiten")}</Button>
      </div>
      {open && (
        <div className={s.body}>
          {error && <Notice tone="error">{error}</Notice>}
          <Basics g={g} run={run} partners={partners} />
          <Functions g={g} run={run} />
          <Members g={g} run={run} />
          <Rights g={g} grantable={grantable} run={run} />
          <Actions><Button variant="danger" onPress={onDelete}>{tr("gruppeLoeschen")}</Button></Actions>
        </div>
      )}
    </Surface>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;

function Basics({ g, run, partners }: { g: Group; run: Run; partners: PartnerOption[] }) {
  const tr = useTranslations("gruppen.karte");
  const toast = useToast();
  return (
    <form className={v.form} onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const ok = await run(() => api(`/groups/${g.id}`, { method: "PATCH", body: {
        name: String(f.get("name") ?? "").trim(), visibility: String(f.get("visibility")), description: String(f.get("description") ?? "").trim() || null, ...partnerIdOf(f),
      } }));
      if (ok) toast.show(tr("gespeichert"));
    }}>
      <h4 className={s.part}>{tr("angaben")}</h4>
      <div className={v.two}>
        <Field label={tr("name")} name="name" defaultValue={g.name} required maxLength={80} />
        <SelectField label={tr("werSiehtDieGruppe")} name="visibility" defaultValue={g.visibility}>
          <option value="group">{VISIBILITY_DE.group}</option>
          {g.teamId && <option value="team">{VISIBILITY_DE.team}</option>}
          <option value="club">{VISIBILITY_DE.club}</option>
        </SelectField>
      </div>
      <Field label={tr("beschreibung")} name="description" defaultValue={g.description ?? ""} maxLength={300} />
      <PartnerSelect options={partners} value={g.partnerId} />
      <Actions><Button type="submit">{tr("angabenSpeichern")}</Button></Actions>
    </form>
  );
}

function Functions({ g, run }: { g: Group; run: Run }) {
  const tr = useTranslations("gruppen.karte");
  const confirm = useConfirm();
  const [name, setName] = useState("");
  return (
    <div>
      <h4 className={s.part}>{tr("funktionen")}</h4>
      <p className={v.lead}>{tr("zumBeispiel1Vorsitz")}</p>
      {g.functions.length > 0 && (
        <ul className={v.list}>
          {g.functions.map((f) => (
            <li key={f.id} className={`${v.item} ${s.fnRow}`}>
              <span className={v.itemMain}>{f.name}</span>
              <Button variant="plain" onPress={async () => {
                if (await confirm({ title: tr("funktionLoeschen", { name: f.name }), message: tr("mitgliederBleibenInDer"), confirm: tr("funktionLoeschen2"), danger: true })) {
                  await run(() => api(`/groups/${g.id}/functions/${f.id}`, { method: "DELETE" }));
                }
              }}>{tr("loeschen")}</Button>
            </li>
          ))}
        </ul>
      )}
      <form className={s.inline} onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => api(`/groups/${g.id}/functions`, { method: "POST", body: { name: name.trim(), sort: g.functions.length } }))) setName("");
      }}>
        <Field label={tr("neueFunktion")} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        <Button type="submit" isDisabled={!name.trim()}>{tr("hinzufuegen")}</Button>
      </form>
    </div>
  );
}

interface Person { id: string; name: string; email: string }

function Members({ g, run }: { g: Group; run: Run }) {
  const tr = useTranslations("gruppen.karte");
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Person[]>([]);
  const [pick, setPick] = useState<Person | null>(null);
  const [fn, setFn] = useState("");
  const [from, setFrom] = useState(today());
  const [showOld, setShowOld] = useState(false);
  const fnName = (id: string | null) => g.functions.find((f) => f.id === id)?.name;

  useEffect(() => {
    if (q.trim().length < 2 || pick) { setHits([]); return; }
    let stale = false;
    const t = setTimeout(() => {
      api<{ users: Person[] }>(`/admin/users?q=${encodeURIComponent(q.trim())}&limit=8`).then((r) => { if (!stale) setHits(r.users); }).catch(() => {});
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [q, pick]);

  const active = g.members.filter((m) => m.active || new Date(m.validFrom) > new Date());
  const old = g.members.filter((m) => !active.includes(m));
  const row = (m: Member) => {
    const future = new Date(m.validFrom) > new Date();
    return (
      <li key={m.id} className={v.item}>
        <span className={v.itemMain}>
          <span className={v.itemTitle}>{m.name}</span>
          <span className={v.sub}>{[fnName(m.functionId), future ? tx()("gruppen.karte.abDatum", { date: fmt(m.validFrom) }) : tx()("gruppen.karte.seitDatum", { date: fmt(m.validFrom) }), m.validTo ? tx()("gruppen.karte.bisDatum", { date: fmt(m.validTo) }) : null].filter(Boolean).join(", ")}</span>
        </span>
        {m.active && !m.validTo && (
          <Button variant="secondary" onPress={async () => {
            if (await confirm({ title: tr("amtszeitVonBeenden", { name: m.name }), message: tr("diePersonVerliertDie"), confirm: tr("beenden") })) {
              await run(() => api(`/groups/${g.id}/members/${m.id}/end`, { method: "POST", body: {} }));
            }
          }}>{tr("beenden")}</Button>
        )}
        <Button variant="plain" onPress={async () => {
          if (await confirm({ title: tr("eintragVonLoeschen", { name: m.name }), message: tr("nurFuerVersehentlichAngelegte"), confirm: tr("eintragLoeschen"), danger: true })) {
            await run(() => api(`/groups/${g.id}/members/${m.id}`, { method: "DELETE" }));
          }
        }}>{tr("loeschen")}</Button>
      </li>
    );
  };

  return (
    <div>
      <h4 className={s.part}>{tr("mitglieder")}</h4>
      {active.length === 0 ? <p className={v.lead}>{tr("nochNiemandInDer")}</p> : <ul className={v.list}>{active.map(row)}</ul>}
      {old.length > 0 && (
        <>
          <Button variant="plain" onPress={() => setShowOld(!showOld)} aria-expanded={showOld}>{showOld ? tr("fruehereAusblenden") : tr("fruehereAmtszeiten", { length: old.length })}</Button>
          {showOld && <ul className={v.list}>{old.map(row)}</ul>}
        </>
      )}
      <form className={`${v.form} ${v.gapTop}`} onSubmit={async (e) => {
        e.preventDefault();
        if (!pick) return;
        const ok = await run(() => api(`/groups/${g.id}/members`, { method: "POST", body: { userId: pick.id, functionId: fn || null, ...(from && from !== today() ? { validFrom: from } : {}) } }));
        if (ok) { setPick(null); setQ(""); setFn(""); setFrom(today()); }
      }}>
        <Field label={tr("personAusDemVerein")} type="search" value={pick ? pick.name : q} placeholder={tr("nameOderEMail")} autoComplete="off"
          hint={pick ? tr("ausgewaehlt", { email: pick.email }) : undefined} onChange={(e) => { setPick(null); setQ(e.target.value); }} />
        {hits.length > 0 && (
          <ul className={v.list} aria-label={tr("treffer")}>
            {hits.map((p) => (
              <li key={p.id} className={v.item}>
                <span className={v.itemMain}><span className={v.itemTitle}>{p.name}</span><span className={v.sub}>{p.email}</span></span>
                <Button variant="secondary" aria-label={tr("auswaehlen2", { name: p.name })} onPress={() => { setPick(p); setHits([]); }}>{tr("auswaehlen")}</Button>
              </li>
            ))}
          </ul>
        )}
        <p className={`${v.hint} ${s.memberHint}`}>{tr("neuePersonenLaedstDu")}{" "}<Link href="/admin">{tr("verwaltung")}</Link>{" "}{tr("einUndWaehlstDort")}</p>
        <div className={v.two}>
          <SelectField label={tr("funktion")} value={fn} onChange={(e) => setFn(e.target.value)}>
            <option value="">{tr("ohneFunktion")}</option>
            {g.functions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </SelectField>
          <Field label={tr("ab")} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </div>
        <Actions><Button variant="primary" type="submit" isDisabled={!pick}>{tr("aufnehmen")}</Button></Actions>
      </form>
    </div>
  );
}

function Rights({ g, grantable, run }: { g: Group; grantable: Grantable[]; run: Run }) {
  const tr = useTranslations("gruppen.karte");
  const confirm = useConfirm();
  const toast = useToast();
  const [target, setTarget] = useState<string>("");
  const initial = () => Object.fromEntries([["", g.grants.find((x) => x.functionId === null)?.actions ?? []], ...g.functions.map((f) => [f.id, g.grants.find((x) => x.functionId === f.id)?.actions ?? []])]) as Record<string, string[]>;
  const [sel, setSel] = useState<Record<string, string[]>>(initial);
  useEffect(() => { setSel(initial()); }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = new Set(sel[target] ?? []);
  const toggle = (a: string) => setSel({ ...sel, [target]: cur.has(a) ? [...cur].filter((x) => x !== a) : [...cur, a] });
  const affected = g.members.filter((m) => m.active && (target === "" || m.functionId === target)).length;
  const scope = g.teamId ? tr("imTeam", { teamName: g.teamName ?? "" }) : g.areaId ? tr("inAllenTeamsDer", { areaName: g.areaName ?? "" }) : tr("inAllenTeamsDes");

  return (
    <div>
      <h4 className={s.part}>{tr("rechte")}</h4>
      <p className={v.lead}>{tr("geltenSolangeDieAmtszeit", { scope })}</p>
      {g.functions.length > 0 && (
        <SelectField label={tr("rechteFuer")} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{tr("ganzeGruppe")}</option>
          {g.functions.map((f) => <option key={f.id} value={f.id}>{tr("funktion2", { name: f.name })}</option>)}
        </SelectField>
      )}
      <fieldset className={v.kids}>
        <legend className={v.label}>{tr("darf")}</legend>
        <div className={s.rights}>
          {grantable.map((x) => (
            <label key={x.action} className={v.kid}>
              <input type="checkbox" checked={cur.has(x.action)} onChange={() => toggle(x.action)} />
              {serverText(x.label)}
            </label>
          ))}
        </div>
      </fieldset>
      <Actions>
        <Button variant="primary" onPress={async () => {
          const ok = await confirm({
            title: tr("rechteSpeichern2"),
            message: <>{tr("giltSofortFuer", { affected })} {affected === 1 ? tr("person") : tr("personen")} {scope}{target ? tr("mitDieserFunktion") : ""}. {tr("jedeAenderungImProtokoll")}</>,
            confirm: tr("speichern"),
          });
          if (!ok) return;
          const grants = Object.entries(sel).filter(([, a]) => a.length > 0).map(([k, actions]) => ({ functionId: k || null, actions }));
          if (await run(() => api(`/groups/${g.id}/grants`, { method: "PUT", body: { grants } }))) toast.show(tr("rechteGespeichert"));
        }}>{tr("rechteSpeichern")}</Button>
      </Actions>
    </div>
  );
}
