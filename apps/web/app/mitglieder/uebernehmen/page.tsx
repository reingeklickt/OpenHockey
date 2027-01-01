"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { UserCheck } from "lucide-react";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, LoadError, Loading, Notice, SelectField, Shell, StatusPill, Surface, useToast } from "../../../lib/ui";
import { dayText, textOf } from "../../partner/parts";
import { open, useMemberSettings } from "../parts";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

interface Player { id: string; firstName: string; lastName: string; birthDate: string; since: string | null; active: boolean; match: string | null; several: boolean }

/** M27 Teil B: Spieler ohne Eintrag ins Adressbuch aufnehmen oder mit ihrem vorhandenen Eintrag verknüpfen. */
export default function AusDemKader() {
  const t = useTranslations("mitglieder");
  const me = useMe();
  const toast = useToast();
  const on = !!me?.canViewMembers && !!me.canManagePlayers;
  const { settings, error: settingsError, load: loadSettings } = useMemberSettings(on);
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setError("");
    return api<Player[]>("/address-entries/adoptable").then((x) => { setPlayers(x); setChosen(new Set(x.filter((p) => p.active && !p.several).map((p) => p.id))); }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => { if (on) void load(); }, [on, load]);

  const back = { href: "/mitglieder", label: t("titel") }, title = t("uebernehmen.titel");
  if (me && !on) return <Shell title={title} back={back}><Notice tone="info">{t("uebernehmen.keinRecht")}</Notice></Shell>;
  if (!players || !settings) {
    const failed = error || settingsError;
    return <Shell title={title} back={back}>{failed ? <LoadError onRetry={() => { void load(); void loadSettings(); }}>{failed}</LoadError> : <Loading />}</Shell>;
  }
  const free = players.filter((p) => !p.several);
  const some = !!chosen.size && chosen.size !== free.length;
  const pick = (id: string, yes: boolean) => setChosen((old) => { const next = new Set(old); if (yes) next.add(id); else next.delete(id); return next; });
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      const body = { typeId: String(f.get("typeId")), validFrom: textOf(f, "validFrom"), players: free.filter((p) => chosen.has(p.id)).map((p) => ({ playerId: p.id, entryId: p.match })) };
      const r = await api<{ created: number; linked: number }>("/address-entries/adopt", { method: "POST", body });
      toast.show(t("uebernehmen.fertig", { neu: r.created, verknuepft: r.linked }));
      await load();
    } catch (x) { setError((x as Error).message); window.scrollTo({ top: 0 }); }
    setBusy(false);
  }
  return (
    <Shell title={title} back={back}>
      <p className={v.lead}>{t("uebernehmen.text")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!players.length ? <EmptyState icon={UserCheck}>{t("uebernehmen.leer")}</EmptyState> : (
        <form onSubmit={save} aria-label={title}>
          <Surface className={`${v.form} ${v.formGap}`}>
            <div className={v.two}>
              <SelectField label={t("mitgliedsart")} name="typeId" required>{open(settings.types).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
              <Field label={t("uebernehmen.eintritt")} hint={t("uebernehmen.eintrittHinweis")} name="validFrom" type="date" />
            </div>
          </Surface>
          <ul className={v.list}>
            {free.length > 1 && (
              <li className={`${v.item} ${v.pickAll}`}><label className={v.pick}>
                <input type="checkbox" checked={chosen.size === free.length} ref={(x) => { if (x) x.indeterminate = some; }} onChange={(e) => setChosen(new Set(e.target.checked ? free.map((p) => p.id) : []))} />
                {t("uebernehmen.alle", { n: free.length })}
              </label></li>
            )}
            {players.map((p) => {
              const name = `${p.firstName} ${p.lastName}`;
              return (
                <li key={p.id} className={v.item}>
                  <label className={v.pick}><input type="checkbox" aria-label={name} checked={chosen.has(p.id)} disabled={p.several} onChange={(e) => pick(p.id, e.target.checked)} /></label>
                  <div className={v.itemMain}>
                    <span className={v.itemTitle}>{name}</span>
                    <span className={v.sub}>{[dayText(p.birthDate), p.since ? t("uebernehmen.seit", { date: dayText(p.since) }) : t("uebernehmen.nieImTeam")].join(", ")}</span>
                  </div>
                  {p.several ? <StatusPill tone="warning">{t("uebernehmen.mehrere")}</StatusPill> : p.match && <StatusPill tone="info">{t("uebernehmen.vorhanden")}</StatusPill>}
                </li>
              );
            })}
          </ul>
          <div className={m.add}><Actions><Button variant="primary" type="submit" isDisabled={busy || !chosen.size}>{t("uebernehmen.knopf", { n: chosen.size })}</Button></Actions></div>
          <p className={v.lead}>{t("keinZugang")}</p>
        </form>
      )}
    </Shell>
  );
}
