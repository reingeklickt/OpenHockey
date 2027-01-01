"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionCredentialKey, RemoteTeam } from "@openhockey/shared";
import { api, fmt, useMe } from "./api";
import { appLocale } from "./locale";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Field, Notice, Section, SelectField, StatusPill, Surface, Toggle, useConfirm, useToast } from "./ui";
import s from "../app/verwaltung.module.css";

interface Provider { id: string; name: string; credentials: ConnectionCredentialKey[]; needsApproval: boolean }
interface TeamLink { teamId: string; teamName: string; season: string; archived: boolean; competitionId: string; remoteTeamId: string; label: string }
interface Connection {
  id: string; provider: string; providerName: string | null; name: string; credentialsAt: string; approvedOn: string | null; enabled: boolean;
  lastSyncAt: string | null; nextSyncAt: string; error: "reauth" | "unavailable" | null; openProposals: number; teams: TeamLink[];
}
interface Info { providers: Provider[]; connections: Connection[] }
type Run = (call: () => Promise<unknown>, done: string | ((r: unknown) => string)) => Promise<boolean>;

const credentialsOf = (p: Provider, f: FormData) => Object.fromEntries(p.credentials.map((k) => [k, String(f.get(k) ?? "").trim()]).filter(([, v]) => v));

/** M23 Teil B: Anschlüsse an Verbandssysteme (nur Admins). Zugangsdaten kommen nie vom Server zurück. */
export function ConnectionSettings() {
  const t = useTranslations("anschluesse");
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>("/club/connections").then(setInfo).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!info) return null;
  const runFor = (id: string): Run => async (call, done) => {
    setBusy(true); setError(null);
    let ok = false;
    try { const r = await call(); toast.show(typeof done === "string" ? done : done(r)); ok = true; } catch (e) { setError({ id, text: (e as Error).message }); }
    // Auch nach einem Fehler neu laden: Ein gescheiterter Abruf ändert den angezeigten Stand.
    await load();
    setBusy(false);
    return ok;
  };
  const errorOf = (id: string) => (error?.id === id ? <Notice tone="error">{error.text}</Notice> : null);
  return (
    <Section title={t("titel")}>
      <p className={s.lead}>{t("text")}</p>
      {info.connections.length > 0 && (
        <ul className={s.list}>
          {info.connections.map((c) => <Item key={c.id} c={c} provider={info.providers.find((p) => p.id === c.provider)} busy={busy} run={runFor(c.id)} error={errorOf(c.id)} />)}
        </ul>
      )}
      {info.providers.length > 0 && <div className={info.connections.length ? s.gapTop : undefined}><NewConnection providers={info.providers} busy={busy} run={runFor("neu")} />{errorOf("neu")}</div>}
    </Section>
  );
}

function Credentials({ provider, stored }: { provider: Provider; stored?: string }) {
  const t = useTranslations("anschluesse");
  return <>{provider.credentials.map((k) => (
    <Field key={k} label={t(k)} name={k} type="password" required={!stored} maxLength={500} autoComplete="new-password"
      hint={stored ? t("schluesselAendern", { datum: new Date(stored).toLocaleDateString(appLocale()) }) : t("schluesselHinweis")} />
  ))}</>;
}

function NewConnection({ providers, busy, run }: { providers: Provider[]; busy: boolean; run: Run }) {
  const t = useTranslations("anschluesse");
  const [id, setId] = useState(providers[0]!.id);
  const p = providers.find((x) => x.id === id) ?? providers[0]!;
  return (
    <Surface as="form" className={s.form} aria-label={t("neu")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget, f = new FormData(form);
      const approvedOn = String(f.get("approvedOn") ?? "") || null;
      const body = { provider: p.id, name: String(f.get("name")).trim(), credentials: credentialsOf(p, f), approvedOn, enabled: !p.needsApproval || approvedOn !== null };
      if (await run(() => api("/club/connections", { method: "POST", body }), t("angelegt"))) form.reset();
    }}>
      <p className={s.label}>{t("neu")}</p>
      <div className={s.two}>
        <SelectField label={t("anbieter")} value={p.id} onChange={(e) => setId(e.target.value)}>{providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
        <Field label={t("name")} name="name" required maxLength={80} hint={t("nameHinweis")} />
      </div>
      <Credentials provider={p} />
      {p.needsApproval && <Field label={t("bestaetigt")} name="approvedOn" type="date" hint={t("bestaetigtHinweis")} />}
      <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("hinzufuegen")}</Button></Actions>
    </Surface>
  );
}

function Item({ c, provider, busy, run, error }: { c: Connection; provider: Provider | undefined; busy: boolean; run: Run; error: React.ReactNode }) {
  const t = useTranslations("anschluesse");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const confirm = useConfirm();
  const [panel, setPanel] = useState<"edit" | "teams" | null>(null);
  const [enabled, setEnabled] = useState(c.enabled);
  // Beim Speichern gesperrt: Sonst fragt „Teams“ noch mit dem alten Schlüssel ab, und das Ende des Speicherns schließt den Bereich wieder.
  const toggle = (x: "edit" | "teams") => { setEnabled(c.enabled); setPanel(panel === x ? null : x); };
  return (
    <li className={s.item}>
      <div className={s.itemMain}>
        <span className={s.itemTitle}>{c.name}</span>
        <span className={s.sub}>{[c.providerName, c.lastSyncAt ? t("zuletzt", { datum: fmt(c.lastSyncAt, tz) }) : t("nochNie"), c.openProposals ? t("offene", { count: c.openProposals }) : null].filter(Boolean).join(", ")}</span>
      </div>
      <StatusPill tone={!c.enabled ? "neutral" : c.error ? "error" : "success"}>{t(!c.enabled ? "aus" : c.error ? "gestoert" : "an")}</StatusPill>
      <div className={s.panel}>
        {!provider && <Notice tone="warning">{t("anbieterFehlt")}</Notice>}
        {provider && c.enabled && c.error && <Notice tone="warning">{c.error === "reauth" ? t("reauth") : t("unavailable", { datum: fmt(c.nextSyncAt, tz) })}</Notice>}
        {provider && !c.teams.some((x) => !x.archived) && <p className={s.inlineHint}>{t("ohneTeams")}</p>}
        <Actions>
          {provider && c.enabled && <Button variant="plain" isDisabled={busy} aria-label={t("namentlich", { aktion: t("jetztAbrufen"), spiel: c.name })} onPress={() => run(() => api(`/club/connections/${c.id}/sync`, { method: "POST" }), (r) => t("abgerufen", { count: (r as { openProposals: number }).openProposals }))}>{t("jetztAbrufen")}</Button>}
          {provider && <Button variant="plain" isDisabled={busy} aria-expanded={panel === "teams"} aria-label={t("namentlich", { aktion: t("teams"), spiel: c.name })} onPress={() => toggle("teams")}>{t("teams")}</Button>}
          {provider && <Button variant="plain" isDisabled={busy} aria-expanded={panel === "edit"} aria-label={t("namentlich", { aktion: t("aendern"), spiel: c.name })} onPress={() => toggle("edit")}>{t("aendern")}</Button>}
          <Button variant="plain" isDisabled={busy} aria-label={t("namentlich", { aktion: t("entfernen"), spiel: c.name })} onPress={async () => {
            if (await confirm({ title: t("entfernenTitel", { name: c.name }), message: t("entfernenText"), confirm: t("entfernen"), danger: true })) await run(() => api(`/club/connections/${c.id}`, { method: "DELETE" }), t("entfernt"));
          }}>{t("entfernen")}</Button>
        </Actions>
        {error}
        {panel === "edit" && provider && (
          <form aria-label={t("namentlich", { aktion: t("aendern"), spiel: c.name })} onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget), credentials = credentialsOf(provider, f);
            const body = { name: String(f.get("name")).trim(), enabled, ...(provider.needsApproval ? { approvedOn: String(f.get("approvedOn") ?? "") || null } : {}), ...(Object.keys(credentials).length ? { credentials } : {}) };
            if (await run(() => api(`/club/connections/${c.id}`, { method: "PATCH", body }), t("gespeichert"))) setPanel(null);
          }}>
            <Field label={t("name")} name="name" required maxLength={80} defaultValue={c.name} />
            <Credentials provider={provider} stored={c.credentialsAt} />
            {provider.needsApproval && <Field label={t("bestaetigt")} name="approvedOn" type="date" defaultValue={c.approvedOn ?? ""} hint={t("bestaetigtHinweis")} />}
            <Toggle label={t("abrufen")} checked={enabled} onChange={setEnabled} />
            <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("speichern")}</Button></Actions>
          </form>
        )}
        {panel === "teams" && <Teams c={c} busy={busy} run={run} />}
      </div>
    </li>
  );
}

function Teams({ c, busy, run }: { c: Connection; busy: boolean; run: Run }) {
  const t = useTranslations("anschluesse");
  const me = useMe();
  const own = me?.teams.filter((x) => !x.archived) ?? [];
  const [competition, setCompetition] = useState("");
  const [found, setFound] = useState<{ competition: string; teams: RemoteTeam[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const save = (teams: Pick<TeamLink, "teamId" | "competitionId" | "remoteTeamId" | "label">[], done: string) =>
    run(() => api(`/club/connections/${c.id}/team-links`, { method: "PUT", body: { links: teams.map(({ teamId, competitionId, remoteTeamId, label }) => ({ teamId, competitionId, remoteTeamId, label })) } }), done);
  async function search(e: React.FormEvent) {
    e.preventDefault();
    const id = competition.trim();
    setSearching(true); setError(""); setFound(null);
    try { setFound({ competition: id, teams: (await api<{ teams: RemoteTeam[] }>(`/club/connections/${c.id}/teams?competition=${encodeURIComponent(id)}`)).teams }); }
    catch (err) { setError((err as Error).message); }
    setSearching(false);
  }
  return (<>
    {c.teams.length > 0 && (<>
      <p className={s.label}>{t("zugeordnet")}</p>
      <ul className={s.list}>
        {c.teams.map((x) => (
          <li key={`${x.teamId}|${x.competitionId}|${x.remoteTeamId}`} className={s.item}>
            <div className={s.itemMain}><span className={s.itemTitle}>{x.teamName}</span><span className={s.sub}>{[x.label, x.competitionId, x.archived ? t("fruehereSaison") : x.season].join(", ")}</span></div>
            <Button variant="plain" isDisabled={busy} aria-label={t("zuordnungEntfernen", { team: x.teamName, label: x.label })} onPress={() => save(c.teams.filter((y) => y !== x), t("zuordnungEntfernt"))}>{t("entfernen")}</Button>
          </li>
        ))}
      </ul>
    </>)}
    <form onSubmit={search} aria-label={t("teamsSuchen")}>
      <Field label={t("wettbewerbId")} value={competition} required maxLength={200} hint={t("wettbewerbIdHinweis")} onChange={(e) => setCompetition(e.target.value)} />
      <Actions><Button type="submit" isDisabled={searching}>{t("teamsSuchen")}</Button></Actions>
    </form>
    {error && <Notice tone="error">{error}</Notice>}
    {found && !found.teams.length && <Notice tone="info">{t("keineTeams")}</Notice>}
    {found && found.teams.length > 0 && (
      <form aria-label={t("zuordnen")} onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget, f = new FormData(form);
        const remote = found.teams.find((x) => x.id === f.get("remote"))!;
        if (await save([...c.teams, { teamId: String(f.get("team")), competitionId: found.competition, remoteTeamId: remote.id, label: remote.name }], t("teamZugeordnet"))) form.reset();
      }}>
        <div className={s.two}>
          <SelectField label={t("teamDort")} name="remote" required defaultValue=""><option value="" disabled>{t("bitteWaehlen")}</option>{found.teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
          <SelectField label={t("teamHier")} name="team" required defaultValue=""><option value="" disabled>{t("bitteWaehlen")}</option>{own.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
        </div>
        <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("zuordnen")}</Button></Actions>
      </form>
    )}
    <p className={s.hint}>{t("jeSaison")}</p>
  </>);
}
