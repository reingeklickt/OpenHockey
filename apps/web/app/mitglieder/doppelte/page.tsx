"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { CopyCheck } from "lucide-react";
import type { Gender } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, LoadError, Loading, Notice, Section, SelectField, Shell, Surface, useConfirm, useToast } from "../../../lib/ui";
import { dayText } from "../../partner/parts";
import { addressLines, extraText, useMemberSettings, type EntryField } from "../parts";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

interface Side {
  id: string; kind: "person" | "organization"; name: string; birthDate: string | null; gender: Gender | null; street: string | null; postalCode: string | null; city: string | null; country: string;
  email: string | null; phone: string | null; memberNumber: string | null; extra: Record<string, string | number | boolean>; playerLinked: boolean; hasAccount: boolean;
  memberships: { type: string; from: string; to: string | null }[];
}

/** M27 Teil B: wahrscheinlich doppelte Einträge prüfen und bewusst zusammenführen. */
export default function DoppelteEintraege() {
  const t = useTranslations("mitglieder");
  const me = useMe();
  const on = !!me?.canViewMembers;
  const { settings, error: settingsError, load: loadSettings } = useMemberSettings(on);
  const [data, setData] = useState<{ total: number; pairs: [Side, Side][] } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<typeof data>("/address-entries/duplicates").then(setData).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => { if (on) void load(); }, [on, load]);

  const back = { href: "/mitglieder", label: t("titel") }, title = t("doppelte.titel"), failed = error || settingsError;
  if (me && !on) return <Shell title={title} back={back}><Notice tone="info">{t(me.modules.includes("members") ? "keinRecht" : "modulAus")}</Notice></Shell>;
  const hidden = data ? data.total - data.pairs.length : 0;
  return (
    <Shell title={title} back={back}>
      <p className={v.lead}>{t("doppelte.text")}</p>
      {!data || !settings ? (failed ? <LoadError onRetry={() => { void load(); void loadSettings(); }}>{failed}</LoadError> : <Loading />)
        : !data.total ? <EmptyState icon={CopyCheck}>{t("doppelte.leer")}</EmptyState> : (
          <>
            {data.pairs.map(([a, b]) => <Pair key={`${a.id}${b.id}`} a={a} b={b} fields={settings.fields} onDone={load} />)}
            {!!hidden && <p className={v.lead}>{t("doppelte.weitere", { n: hidden })}</p>}
          </>
        )}
    </Shell>
  );
}

function Pair({ a, b, fields, onDone }: { a: Side; b: Side; fields: EntryField[]; onDone: () => Promise<unknown> }) {
  const t = useTranslations("mitglieder");
  const confirm = useConfirm();
  const toast = useToast();
  // Wer mit dem Kader verknüpft ist, bleibt am ehesten; sonst der mit Mitgliedschaft.
  const [keepId, setKeepId] = useState(!a.playerLinked && (b.playerLinked || (!a.memberships.length && b.memberships.length > 0)) ? b.id : a.id);
  const [take, setTake] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const keep = keepId === a.id ? a : b, drop = keepId === a.id ? b : a;
  const linked = a.playerLinked || b.playerLinked, blocked = (a.playerLinked && b.playerLinked) || (a.hasAccount && b.hasAccount);

  const rows: { key: string; label: string; show: (x: Side) => string }[] = [
    // Mit Spieler kommen Name und Geburtsdatum aus dem Kader, da gibt es nichts zu wählen.
    ...(linked ? [] : [{ key: "name", label: t("feld.name"), show: (x: Side) => x.name }, { key: "birthDate", label: t("feld.geburtsdatum"), show: (x: Side) => (x.birthDate ? dayText(x.birthDate) : "") }]),
    { key: "gender", label: t("feld.geschlecht"), show: (x) => (x.gender ? t(`geschlecht.${x.gender}`) : "") },
    { key: "address", label: t("anschrift"), show: (x) => (x.street || x.postalCode || x.city ? addressLines(x).join(", ") : "") },
    { key: "email", label: t("feld.email"), show: (x) => x.email ?? "" },
    { key: "phone", label: t("feld.telefon"), show: (x) => x.phone ?? "" },
    { key: "memberNumber", label: t("mitgliedsnummer"), show: (x) => x.memberNumber ?? "" },
    ...fields.map((f) => ({ key: `field:${f.id}`, label: f.name, show: (x: Side) => (x.extra[f.id] === undefined ? "" : extraText(f, x.extra[f.id]!, t)) })),
  ];
  const conflicts = rows.filter((r) => r.show(a) && r.show(b) && r.show(a) !== r.show(b));

  async function merge() {
    if (!(await confirm({ title: t("doppelte.frage", { name: keep.name }), message: t("doppelte.frageText"), confirm: t("doppelte.knopf"), danger: true }))) return;
    setBusy(true); setError("");
    try {
      await api("/address-entries/merge", { method: "POST", body: { keepId: keep.id, dropId: drop.id, take: take.filter((k) => conflicts.some((c) => c.key === k)) } });
      toast.show(t("doppelte.fertig"));
      await onDone();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const facts = (x: Side) => (
    <div>
      <p className={v.itemTitle}><a href={`/mitglieder/${x.id}`}>{x.name}</a></p>
      <dl className={m.sideFacts}>
        {[{ key: "born", label: t("feld.geburtsdatum"), show: (y: Side) => (y.birthDate ? dayText(y.birthDate) : "") }, ...rows.filter((r) => r.key !== "name" && r.key !== "birthDate")].filter((r) => r.show(x)).map((r) => <div key={r.key}><dt>{r.label}</dt><dd>{r.show(x)}</dd></div>)}
        {x.memberships.map((p) => <div key={p.from}><dt>{p.type}</dt><dd>{p.to ? t("vonBis", { from: dayText(p.from), to: dayText(p.to) }) : t("seit", { date: dayText(p.from) })}</dd></div>)}
        {x.playerLinked && <div><dt>{t("kader")}</dt><dd>{t("doppelte.imKader")}</dd></div>}
      </dl>
    </div>
  );
  return (
    <Section title={a.name} anchor={a.id}>
      <Surface>
        <div className={m.pair}>{facts(a)}{facts(b)}</div>
        {blocked ? <Notice tone="warning">{t(a.playerLinked && b.playerLinked ? "doppelte.zweiSpieler" : "doppelte.zweiKonten")}</Notice> : (
          <>
            <SelectField label={t("doppelte.bleibt")} hint={t("doppelte.bleibtHinweis")} value={keepId} onChange={(e) => { setKeepId(e.target.value); setTake([]); }}>
              {[a, b].map((x, i) => <option key={x.id} value={x.id}>{t(i ? "doppelte.zweiter" : "doppelte.erster", { name: x.name })}</option>)}
            </SelectField>
            {conflicts.map((c) => (
              <SelectField key={c.key} label={c.label} value={take.includes(c.key) ? "drop" : "keep"} onChange={(e) => setTake((old) => (e.target.value === "drop" ? [...old, c.key] : old.filter((k) => k !== c.key)))}>
                <option value="keep">{c.show(keep)}</option>
                <option value="drop">{c.show(drop)}</option>
              </SelectField>
            ))}
            {error && <Notice tone="error">{error}</Notice>}
            <Actions><Button isDisabled={busy} onPress={merge}>{t("doppelte.knopf")}</Button></Actions>
          </>
        )}
      </Surface>
    </Section>
  );
}
