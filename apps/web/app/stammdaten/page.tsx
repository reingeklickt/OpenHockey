"use client";
import { useTranslations } from "next-intl";
import { CAREER_REMINDER_FRESH_DAYS, EVENTS_SCOPES, MEMBERSHIP_KINDS, type EventsScope, type MembershipKind, type PlayerPosition } from "@openhockey/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, download, useMe } from "../../lib/api";
import { readText } from "../../lib/readFile";
import { ArrowLeftRight, ChevronDown, Download, FileUp, Mail, Plus, Search, Trash2, UserPlus, Users } from "lucide-react";
import {
  Actions, Button, EmptyState, Field, Notice, Section, Segmented, SelectField, Shell, StatusPill, Surface, Toggle, useConfirm, WhoSees,
} from "../../lib/ui";
import s from "../verwaltung.module.css";
import st from "./stammdaten.module.css";
import { appLocale, tx } from "../../lib/locale";
import { EVENTS_SCOPE_L, MEMBERSHIP_KIND_L, POSITION_L, STAFF_ROLE_L, localizedAt } from "../../lib/labels";
import { downloadCareer } from "../../lib/Career";
import { CsvErrors } from "../../lib/CsvErrors";
import { numericDay } from "../../lib/views";

interface Season { id: string; name: string; startDate: string; endDate: string; transferFrom: string | null; transferTo: string | null }
interface Staff { id: string; userId: string; name: string; role: string; title: string | null; validFrom: string; validTo: string | null; licenses?: { name: string; validUntil?: string | null }[] }
/** M14: `staff` läuft jetzt, `staffPlanned` beginnt später, `staffPast` ist beendet (Historie). */
interface Team { id: string; seasonId: string; areaId: string | null; name: string; ageGroup: string; archived: boolean; playerCount: number; staff: Staff[]; staffPlanned: Staff[]; staffPast: Staff[]; staffInvited?: { name: string; role: string }[] }
interface Area { id: string; name: string; sort: number; archived: boolean }
interface Player { id: string; firstName: string; lastName: string; birthDate: string; memberships: { teamId: string; current: boolean; validFrom: string; kind: MembershipKind; eventsScope: EventsScope; position: PlayerPosition | null }[]; parentCount: number; consent: boolean | null; erasureRequestedAt: string | null;
  /** M7: eigenes Spielerkonto. `pending`: Einladung an ein bestehendes Konto, noch nicht bestätigt. E-Mail nur für Admins. */
  account: { status: "active" | "invited" | "pending"; email: string | null } | null; canHaveAccount: boolean; ageLimitDate: string; ageLimitSoon: boolean; ageLimitReached: boolean;
  /** M10: ehemalig seit (letztes Team beendet), Hinweis „zur Löschung fällig“ ab diesem Tag, laufende Leihe. */
  formerSince: string | null; reviewDueOn: string | null; loan: { direction: "in" | "out"; otherClub: string; endsOn: string } | null;
  /** M24: letzte gültige Erinnerung an die Karrieredatei, und ob die Familie sie selbst laden kann. Nur für Admins. */
  career: { remindedAt: string | null; reachable: boolean } | null;
  /** M27: Es gibt einen Eintrag im Adressbuch; beim Anonymisieren ist dann zu wählen, ob er bleibt. */
  addressEntry?: boolean }
interface Preview { hash: string; ok: boolean; errors: { line: number; message: string }[]; counts: { new: number; exists: number; invites: number }; rows: { line: number; firstName: string; lastName: string; team: string; status: string }[] }

const ROLE_L: Record<string, string> = STAFF_ROLE_L;
/** Zeitpunkt (ISO) als Datum in deutscher Schreibweise. */
const deDay = (iso: string) => new Date(iso).toLocaleDateString(appLocale());
/** Familie nicht oder erst kürzlich an die Karrieredatei erinnert: vor dem Anonymisieren darauf hinweisen. */
const careerOpen = (p: Player) => !!p.career && (!p.career.remindedAt || Date.now() - Date.parse(p.career.remindedAt) < CAREER_REMINDER_FRESH_DAYS * 86400_000);
const names = (list: Player[]) => list.map((p) => `${p.firstName} ${p.lastName}`).join(", ");
/** So viele Treffer zeigt die Personenauswahl im Trainerstab; darüber hilft die Suche. */
const PEOPLE_LIMIT = 50;
const ACCOUNT_DE = localizedAt("stammdaten.accountDe", ["active", "invited", "pending"] as const);

/** Saisons, Teams, Spieler und Kader. Admin: alles. Kaderverantwortliche: Spieler, Kader, Import. Drei Bereiche per Segmentschalter statt einer langen Seite. */
export default function Stammdaten() {
  const tr = useTranslations("stammdaten");
  const me = useMe();
  const confirm = useConfirm();
  const [tab, setTab] = useState<"spieler" | "teams" | "saisons">("spieler");
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState("");
  const [teams, setTeams] = useState<Team[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [players, setPlayers] = useState<{ players: Player[]; consentRequired: boolean; formerReviewMonths: number | null } | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  /** Spieler, bei dem die letzte Meldung entstand: dort anzeigen statt oben auf der langen Seite. */
  const [msgAt, setMsgAt] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<"player" | "csv" | null>(null);
  /** M10: Trainerstab-Zeile, deren Funktion gerade bearbeitet wird (`teamId:userId`). */
  const [titleEdit, setTitleEdit] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [onlySoon, setOnlySoon] = useState(false);
  const [onlyNoConsent, setOnlyNoConsent] = useState(false);
  const [onlyFormer, setOnlyFormer] = useState(false);
  const allowed = me === null ? null : me.canManagePlayers;
  const isAdmin = !!me?.canManageTeams;
  /**
   * Personen des Vereins für „Trainerstab ergänzen“ (nur Admins, nur im Bereich Teams geladen). Große Vereine haben mehr
   * Personen, als eine Auswahl sinnvoll zeigt: gesucht wird auf dem Server (Name oder E-Mail), die Auswahl zeigt die Treffer.
   */
  const [people, setPeople] = useState<{ id: string; name: string; email: string }[]>([]);
  const [personQ, setPersonQ] = useState("");
  const [morePeople, setMorePeople] = useState(false);
  useEffect(() => {
    if (!isAdmin || tab !== "teams") return;
    let stop = false;
    const t = setTimeout(() => {
      const query = personQ.trim();
      api<{ users: { id: string; name: string; email: string }[]; nextCursor: string | null }>(`/admin/users?limit=${PEOPLE_LIMIT}${query ? `&q=${encodeURIComponent(query)}` : ""}`)
        .then((r) => { if (!stop) { setPeople(r.users); setMorePeople(!!r.nextCursor); } }).catch(() => {});
    }, personQ ? 300 : 0);
    return () => { stop = true; clearTimeout(t); };
  }, [isAdmin, tab, personQ]);

  const load = useCallback(async () => {
    if (!allowed) { if (allowed === false) setError(tr("nurFuerAdminsUnd")); return; }
    try {
      const ss = await api<Season[]>("/seasons");
      setSeasons(ss);
      const today = new Date().toISOString().slice(0, 10);
      const current = seasonId || (ss.find((x) => x.startDate <= today && today <= x.endDate) ?? ss.at(-1))?.id || "";
      setSeasonId(current);
      setTeams(current ? await api<Team[]>(`/teams?seasonId=${current}`) : []);
      setAreas(await api<Area[]>("/areas"));
      setPlayers(await api("/players"));
    } catch (e: any) { setError(e.message); }
  }, [allowed, seasonId]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string, at: string | null = null) => {
    setError(""); setInfo(""); setMsgAt(at);
    try { await fn(); if (ok) setInfo(ok); await load(); return true; } catch (e: any) { setError(e.message); return false; }
  };
  const teamName = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const openTeams = teams.filter((t) => !t.archived);
  const openAreas = areas.filter((x) => !x.archived);
  /** M14: Teams nach Abteilung (im Code `area`) gruppiert (Reihenfolge des Vereins), Teams ohne Abteilung zuletzt. */
  const teamGroups = useMemo(() => {
    const out = areas.map((ar) => ({ area: ar as Area | null, teams: teams.filter((t) => t.areaId === ar.id) })).filter((g) => g.teams.length > 0);
    const rest = teams.filter((t) => !t.areaId || !areas.some((ar) => ar.id === t.areaId));
    return rest.length ? [...out, { area: null, teams: rest }] : out;
  }, [areas, teams]);
  const shown = (players?.players ?? []).filter((p) => (!q || `${p.firstName} ${p.lastName}`.toLowerCase().includes(q.toLowerCase())) && (!onlySoon || p.ageLimitSoon || p.ageLimitReached) && (!onlyFormer || p.formerSince) && (!onlyNoConsent || p.consent === false));
  const todayIso = new Date().toISOString().slice(0, 10);
  const formerCount = (players?.players ?? []).filter((p) => p.formerSince).length;
  const due = (players?.players ?? []).filter((p) => p.reviewDueOn && p.reviewDueOn <= todayIso);
  const careerMissing = due.filter(careerOpen);
  // Vereinfachung 21.12. (N6): fehlende Einwilligungen als eine Zahl mit Filter statt als Pille in jeder Zeile.
  const noConsentCount = (players?.players ?? []).filter((p) => p.consent === false).length;
  const soonCount = (players?.players ?? []).filter((p) => p.ageLimitSoon || p.ageLimitReached).length;
  // Meldung beim Spieler nur, wenn seine Zeile offen und sichtbar ist (nach Einladung fällt er z. B. aus dem Filter "Nur: Altersgrenze").
  // „new“: Meldung im Formular „Neuer Spieler“, das zum Weitererfassen offen bleibt.
  const msgInCard = !!msgAt && ((msgAt === "new" && adding === "player") || (open === msgAt && shown.some((p) => p.id === msgAt)));
  const tabs = [{ id: "spieler" as const, label: tr("spieler") }, { id: "teams" as const, label: tr("teams") }, ...(isAdmin ? [{ id: "saisons" as const, label: tr("saisons") }] : [])];

  if (me && !me.canManagePlayers) return <Shell title={tr("stammdaten")}><Notice tone="error">{tr("nurFuerAdminsUnd")}</Notice></Shell>;
  return (
    <Shell title={tr("stammdaten")}>
      <div className={st.bar}>
        <Segmented label={tr("bereich")} options={tabs} value={tab} onChange={(v) => { setTab(v); setError(""); setInfo(""); }} />
        <SelectField label={tr("saison")} value={seasonId} onChange={(e) => setSeasonId(e.target.value)}>
          {seasons.map((x) => <option key={x.id} value={x.id}>{tr("bis", { name: x.name, v2: numericDay(x.startDate), v3: numericDay(x.endDate) })}</option>)}
        </SelectField>
      </div>
      {!msgInCard && error && <Notice tone="error">{error}</Notice>}
      {!msgInCard && info && <Notice tone="success">{info}</Notice>}

      {tab === "saisons" && isAdmin && (
        <Section title={tr("saisons")}>
          <ul className={s.list}>
            {seasons.map((x) => <li key={x.id} className={s.item}><div className={s.itemMain}><span className={s.itemTitle}>{x.name}</span><span className={s.sub}>{tr("bis2", { v1: numericDay(x.startDate), v2: numericDay(x.endDate) })}{x.transferFrom && x.transferTo ? tr("wechselfristVonBis", { von: numericDay(x.transferFrom), bis: numericDay(x.transferTo) }) : ""}</span></div>{x.id === seasonId && <StatusPill tone="info">{tr("gewaehlt")}</StatusPill>}</li>)}
          </ul>
          <Surface as="form" className={`${s.form} ${st.gap}`} aria-label={tr("neueSaison")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const form = e.currentTarget;
            act(() => api("/seasons", { method: "POST", body: { name: f.get("name"), startDate: f.get("start"), endDate: f.get("end"), transferFrom: f.get("transferFrom") || null, transferTo: f.get("transferTo") || null } }).then(() => form.reset()), tr("saisonAngelegt"));
          }}>
            <h3 className={st.formTitle}>{tr("neueSaison")}</h3>
            <Field label={tr("name")} name="name" required maxLength={60} hint={tr("zBSaison")} />
            <div className={s.two}>
              <Field label={tr("beginn")} type="date" name="start" required />
              <Field label={tr("ende")} type="date" name="end" required />
              <Field label={tr("wechselfristVon")} type="date" name="transferFrom" />
              <Field label={tr("wechselfristBis")} type="date" name="transferTo" />
            </div>
            <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />{tr("saisonAnlegen")}</Button></Actions>
          </Surface>
        </Section>
      )}

      {tab === "teams" && (
        <Section title={tr("teams")}>
          {teams.length === 0 ? <EmptyState icon={Users}>{tr("keineTeamsInDieser")}</EmptyState> : teamGroups.map(({ area, teams: list }) => (
            <div key={area?.id ?? "none"} className={st.areaBlock}>
              {areas.length > 0 && <h3 className={st.areaTitle}>{area ? area.name : tr("ohneAbteilung")}{area?.archived ? tx()("allgemein.archiviertSuffix") : ""}</h3>}
              <ul className={s.list}>
              {list.map((t) => (
                <li key={t.id} className={`${s.item} ${st.team}`}>
                  <div className={s.itemMain}>
                    <span className={s.itemTitle}>{t.name} <span className={s.sub}>{tr("spieler2", { ageGroup: t.ageGroup, playerCount: t.playerCount })}</span></span>
                    {t.staff.length !== 0 && !isAdmin && <span className={s.sub}>{t.staff.map((x) => `${x.name} (${ROLE_L[x.role]}${x.title ? `, ${x.title}` : ""})`).join(", ")}</span>}
                    {t.staff.length > 0 && isAdmin && (
                      <ul className={st.staff} aria-label={tr("trainerstab", { name: t.name })}>
                        {t.staff.map((x) => (
                          <li key={x.id}>
                            <span className={st.who}>
                              <span>{x.name}</span>
                              <span className={s.sub}>{ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}{x.validTo ? tr("bis3", { v1: deDay(new Date(new Date(x.validTo).getTime() - 1).toISOString()) }) : ""}{x.licenses?.length ? `, ${tx()("stammdaten.lizenzen", { list: x.licenses.map((l) => l.validUntil ? tx()("stammdaten.lizenzBis", { name: l.name, date: deDay(l.validUntil) }) : l.name).join(", ") })}` : ""}</span>
                            </span>
                            {titleEdit === `${t.id}:${x.userId}:${x.role}` ? (
                              <form className={st.titleForm} aria-label={tr("funktionVon", { name: x.name })} onSubmit={(e) => {
                                e.preventDefault();
                                const title = String(new FormData(e.currentTarget).get("title") ?? "").trim();
                                setTitleEdit(null);
                                act(() => api(`/teams/${t.id}/staff/${x.userId}`, { method: "PATCH", body: { title: title || null } }), title ? tx()("stammdaten.funktionGesetzt", { name: x.name, title }) : tx()("stammdaten.funktionEntfernt", { name: x.name }));
                              }}>
                                <Field label={tr("funktion")} name="title" defaultValue={x.title ?? ""} maxLength={60} hint={tr("zBTorwarttrainerLeer")} autoFocus />
                                <Button variant="primary" type="submit">{tr("speichern")}</Button>
                              </form>
                            ) : (
                              <Button variant="plain" aria-label={tr("funktionVonInAendern", { name: x.name, name2: t.name })} onPress={() => setTitleEdit(`${t.id}:${x.userId}:${x.role}`)}>{tr("funktion")}</Button>
                            )}
                            <Button variant="plain" aria-label={tr("ausDemTrainerstabVon", { name: x.name, name2: t.name })} onPress={async () => {
                              if (!(await confirm({ title: tr("ausDemTrainerstabNehmen", { name: x.name }), message: tr("istAbSofortNicht", { name: x.name, v2: ROLE_L[x.role] ?? "", name3: t.name }), confirm: tr("herausnehmen"), danger: true }))) return;
                              act(() => api(`/teams/${t.id}/staff`, { method: "DELETE", body: { userId: x.userId, role: x.role } }), tx()("stammdaten.nichtMehrImStab", { name: x.name, team: t.name }));
                            }}>{tr("herausnehmen")}</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isAdmin && t.staffPlanned.length > 0 && (
                      <ul className={st.staff} aria-label={tr("geplanterTrainerstab", { name: t.name })}>
                        {t.staffPlanned.map((x) => (
                          <li key={x.id}>
                            <span className={st.who}>
                              <span>{x.name} <StatusPill tone="info">{tr("geplant")}</StatusPill></span>
                              <span className={s.sub}>{ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}{tr("ab", { v1: deDay(x.validFrom) })}{x.validTo ? tx()("allgemein.bisDatum", { date: deDay(new Date(new Date(x.validTo).getTime() - 1).toISOString()) }) : ""}</span>
                            </span>
                            <span />
                            <Button variant="plain" aria-label={tr("geplantenEintragVonIn", { name: x.name, name2: t.name })} onPress={async () => {
                              if (!(await confirm({ title: tr("geplantenEintragVonLoeschen", { name: x.name }), message: tr("wirdDannNichtVon", { name: x.name, v2: ROLE_L[x.role] ?? "", name3: t.name }), confirm: tr("loeschen"), danger: true }))) return;
                              act(() => api(`/teams/${t.id}/staff-entries/${x.id}`, { method: "DELETE" }), tx()("stammdaten.geplanterEintragGeloescht", { name: x.name }));
                            }}>{tr("loeschen")}</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isAdmin && !!t.staffInvited?.length && (
                      <p className={s.sub}>{tr("eingeladen")}{" "}{t.staffInvited.map((x) => `${x.name} (${ROLE_L[x.role]})`).join(", ")}. {tx()("stammdaten.kommtInDenStab")}</p>
                    )}
                    {isAdmin && t.staffPast.length > 0 && (
                      <details className={st.past}>
                        <summary>{tr("frueherImTrainerstab", { length: t.staffPast.length })}</summary>
                        <ul className={s.list}>
                          {t.staffPast.map((x) => <li key={x.id} className={s.sub}>{x.name}: {ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}{tr("bis4", { v1: deDay(x.validFrom), v2: deDay(new Date(new Date(x.validTo!).getTime() - 1).toISOString()) })}</li>)}
                        </ul>
                      </details>
                    )}
                  </div>
                  {t.archived && <StatusPill tone="neutral">{tr("archiviert")}</StatusPill>}
                  {isAdmin && openAreas.length > 0 && (
                    <select className={st.areaSelect} aria-label={tr("abteilungVon", { name: t.name })} value={t.areaId ?? ""} onChange={(e) => {
                      const areaId = e.target.value || null;
                      act(() => api(`/teams/${t.id}`, { method: "PATCH", body: { areaId } }), areaId ? tx()("stammdaten.gehoertZuAbteilung", { team: t.name, area: areas.find((x) => x.id === areaId)?.name ?? "" }) : tx()("stammdaten.keineAbteilungMehr", { team: t.name }));
                    }}>
                      <option value="">{tr("ohneAbteilung")}</option>
                      {areas.filter((x) => !x.archived || x.id === t.areaId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  )}
                  {isAdmin && <Button variant="plain" onPress={() => act(() => api(`/teams/${t.id}`, { method: "PATCH", body: { archived: !t.archived } }), t.archived ? tr("istWiederAktiv", { name: t.name }) : tr("archiviert2", { name: t.name }))}>{t.archived ? tr("wiederAktivieren") : tr("archivieren")}</Button>}
                </li>
              ))}
              </ul>
            </div>
          ))}
          {isAdmin && openTeams.length > 0 && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label={tr("trainerstabErgaenzen")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const who = people.find((p) => p.id === f.get("person"));
              const team = openTeams.find((x) => x.id === f.get("team"));
              const title = String(f.get("title") ?? "").trim();
              const from = String(f.get("from") ?? ""); const to = String(f.get("to") ?? "");
              const later = !!from && from > new Date().toISOString().slice(0, 10);
              const formEl = e.currentTarget;
              // Nach dem Speichern Funktion und Zeitraum leeren, damit der nächste Eintrag nicht versehentlich dieselben Daten bekommt.
              const clear = () => { for (const n of ["title", "from", "to"]) { const el = formEl.elements.namedItem(n) as HTMLInputElement | null; if (el) el.value = ""; } };
              act(() => api(`/teams/${f.get("team")}/staff`, { method: "PUT", body: { userId: f.get("person"), role: f.get("staffRole"), ...(title && { title }), ...(from && { from }), ...(to && { to }) } }).then(clear),
                tr(later ? "staffLater" : "staffNow", { who: who?.name ?? tr("diePerson"), from: numericDay(from), role: (ROLE_L as Record<string, string>)[String(f.get("staffRole"))] ?? "", team: team?.name ?? tr("demTeam"), until: to ? tr("staffUntil", { to: numericDay(to) }) : "" }));
            }}>
              <h3 className={st.formTitle}>{tr("trainerstabErgaenzen")}</h3>
              <div className={s.two}>
                <SelectField label={tr("team")} name="team">{openTeams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
                <SelectField label={tr("aufgabe")} name="staffRole">{Object.entries(ROLE_L).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</SelectField>
              </div>
              <Field label={tr("nameOderEMail")} type="search" value={personQ} onChange={(e) => setPersonQ(e.target.value)} maxLength={100}
                hint={morePeople ? tr("esGibtMehrAls", { PEOPLE_LIMIT }) : undefined} />
              {people.length > 0
                ? <SelectField label={tr("person")} name="person" required>{people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}</SelectField>
                : <p className={s.hint} role="status">{personQ.trim() ? tr("niemandGefunden") : tr("nochKeinePersonenIm")}</p>}
              <Field label={tr("funktionOptional")} name="title" maxLength={60} hint={tr("zBTorwarttrainerAthletiktrainer")} />
              <div className={s.two}>
                <Field label={tr("beginnOptional")} type="date" name="from" hint={tr("leerAbSofortSpaeter")} />
                <Field label={tr("endeOptional")} type="date" name="to" hint={tr("letzterTagLeerOffen")} />
              </div>
              <Actions><Button variant="primary" type="submit" isDisabled={people.length === 0}><Plus size={18} aria-hidden />{tr("zumTrainerstab")}</Button></Actions>
              <p className={s.hint}>{tr("hierStehenPersonenDie")}</p>
            </Surface>
          )}
          {isAdmin && seasonId && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label={tr("neuesTeam")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              act(() => api("/teams", { method: "POST", body: { seasonId, name: f.get("name"), ageGroup: f.get("age"), ...(f.get("area") && { areaId: f.get("area") }) } }).then(() => form.reset()), tx()("stammdaten.teamAngelegt"));
            }}>
              <h3 className={st.formTitle}>{tr("neuesTeam")}</h3>
              <div className={s.two}>
                <Field label={tr("teamname")} name="name" required maxLength={60} hint={tr("zBTeamname")} />
                <Field label={tr("altersklasse")} name="age" required maxLength={20} hint={tr("zBAltersklasse")} />
              </div>
              {openAreas.length > 0 && <SelectField label={tr("abteilung")} name="area"><option value="">{tr("ohneAbteilung")}</option>{openAreas.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>}
              <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />{tr("teamAnlegen")}</Button></Actions>
            </Surface>
          )}
          {isAdmin && (
            <Surface className={`${s.form} ${st.gap}`} aria-label={tr("abteilungen")}>
              <h3 className={st.formTitle}>{tr("abteilungen")}</h3>
              <p className={s.hint}>{tr("abteilungenFassenTeamsZusammen")}</p>
              {areas.length > 0 && (
                <ul className={st.staff} aria-label={tr("abteilungenDesVereins")}>
                  {areas.map((x, i) => (
                    <li key={x.id}>
                      <span className={st.who}><span>{x.name}</span><span className={s.sub}>{tr("teamsInDieserSaison", { length: teams.filter((t) => t.areaId === x.id).length })}{x.archived ? tr("archiviert3") : ""}</span></span>
                      <Button variant="plain" aria-label={tr("nachOben2", { name: x.name })} isDisabled={i === 0} onPress={() => {
                        const prev = areas[i - 1]!;
                        act(async () => { await api(`/areas/${x.id}`, { method: "PATCH", body: { sort: prev.sort } }); await api(`/areas/${prev.id}`, { method: "PATCH", body: { sort: x.sort === prev.sort ? prev.sort + 1 : x.sort } }); });
                      }}>{tr("nachOben")}</Button>
                      <Button variant="plain" onPress={() => act(() => api(`/areas/${x.id}`, { method: "PATCH", body: { archived: !x.archived } }), x.archived ? tr("istWiederAktiv", { name: x.name }) : tr("archiviertZugeordneteTeamsBleiben", { name: x.name }))}>{x.archived ? tr("wiederAktivieren") : tr("archivieren")}</Button>
                    </li>
                  ))}
                </ul>
              )}
              <form className={st.titleForm} aria-label={tr("neueAbteilung")} onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const name = String(new FormData(form).get("name") ?? "").trim();
                act(() => api("/areas", { method: "POST", body: { name } }).then(() => form.reset()), tx()("stammdaten.abteilungAngelegt", { name }));
              }}>
                <Field label={tr("neueAbteilung")} name="name" required maxLength={60} hint={tr("zBNachwuchs")} />
                <Button type="submit"><Plus size={18} aria-hidden />{tr("anlegen")}</Button>
              </form>
            </Surface>
          )}
        </Section>
      )}

      {tab === "spieler" && (
        <Section title={tr("spieler")}>
          <Actions>
            <Button variant={adding === "player" ? "secondary" : "primary"} onPress={() => setAdding(adding === "player" ? null : "player")}><UserPlus size={18} aria-hidden />{tr("neuerSpieler")}</Button>
            {seasonId && <Button onPress={() => setAdding(adding === "csv" ? null : "csv")}><FileUp size={18} aria-hidden />{tr("ausCsvImportieren")}</Button>}
          </Actions>
          {adding === "player" && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label={tr("spielerAnlegen")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              act(() => api("/players", { method: "POST", body: { firstName: f.get("first"), lastName: f.get("last"), birthDate: f.get("birth"), teamId: f.get("team") || undefined } }).then(() => { form.reset(); (form.elements.namedItem("first") as HTMLInputElement | null)?.focus(); }), tx()("stammdaten.spielerAngelegt", { name: `${f.get("first")} ${f.get("last")}` }), "new");
            }}>
              <div className={s.two}>
                <Field label={tr("vorname")} name="first" required maxLength={60} />
                <Field label={tr("nachname")} name="last" required maxLength={60} />
              </div>
              <div className={s.two}>
                <Field label={tr("geburtsdatum")} type="date" name="birth" required />
                <SelectField label={tr("team")} name="team"><option value="">{tr("ohneTeam")}</option>{openTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              </div>
              {msgAt === "new" && error && <Notice tone="error">{error}</Notice>}
              {msgAt === "new" && info && <Notice tone="success">{info}</Notice>}
              <Actions><Button variant="primary" type="submit">{tr("anlegen")}</Button><Button type="button" onPress={() => setAdding(null)}>{msgAt === "new" && info ? tr("fertig") : tr("abbrechen")}</Button></Actions>
            </Surface>
          )}
          {adding === "csv" && seasonId && <CsvImport seasonId={seasonId} onDone={(m) => { setAdding(null); act(async () => {}, m); }} />}
          {!seasonId && seasons.length === 0 && players && <Notice>{tr("fuerDenCsvImport")}{isAdmin ? tx()("stammdaten.unterSaisonsAnlegen") : tx()("stammdaten.legtDerAdminAn")}.</Notice>}

          <div className={st.filters}>
            <div className={st.search}>
              <Search size={18} aria-hidden />
              <input type="search" placeholder={tr("nameEingeben")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("spielerSuchen")} />
            </div>
          </div>
          <div className={s.list}>
            <Toggle label={tr("nurAltersgrenzeErreichtOder", { soonCount })} checked={onlySoon} onChange={setOnlySoon} />
            <Toggle label={tr("nurEhemaligeOhneTeam", { formerCount })} hint={players?.formerReviewMonths ? tr("nachMonatenOhneTeam", { formerReviewMonths: players.formerReviewMonths }) : undefined} checked={onlyFormer} onChange={setOnlyFormer} />
            {/* Solange der Filter an ist, bleibt der Schalter stehen, auch wenn niemand mehr fehlt. */}
            {(noConsentCount > 0 || onlyNoConsent) && <Toggle label={tr("nurOhneEinwilligung", { count: noConsentCount })} checked={onlyNoConsent} onChange={setOnlyNoConsent} />}
          </div>
          {isAdmin && onlyFormer && due.length > 0 && (
            <div className={st.gap}>
              <Notice tone="warning">{due.length === 1 ? tr("einEhemaligerIst") : tr("ehemaligeSind", { length: due.length })}{" "}{tr("seitMehrAlsMonaten", { formerReviewMonths: players?.formerReviewMonths ?? 0 })}</Notice>
              <Actions>
                <Button variant="danger" onPress={async () => {
                  if (!(await confirm({ title: tr("anonymisieren3", { v1: due.length === 1 ? tr("einenEhemaligen") : tr("ehemalige", { length: due.length }) }), danger: true, confirm: tr("anonymisieren"),
                    // Der Hinweis steht vorn: Bei vielen Namen blättert der Text, und das Ende sieht nicht jeder.
                    message: (careerMissing.length === 0 ? "" : `${careerMissing.length === due.length ? tr("karriereOffenAlle", { count: due.length, days: CAREER_REMINDER_FRESH_DAYS }) : tr("karriereOffen", { days: CAREER_REMINDER_FRESH_DAYS, names: names(careerMissing) })} `)
                      + tx()("stammdaten.anonymisierenFrage", { names: names(due) }) + (due.some((p) => p.addressEntry) ? ` ${tr("adressbuchBleibt")}` : "") }))) return;
                  act(() => api("/players/anonymize-bulk", { method: "POST", body: { playerIds: due.map((p) => p.id) } }), tr("ehemaligeAnonymisiert", { count: due.length }));
                }}>{tr("faelligeAnonymisieren", { length: due.length })}</Button>
              </Actions>
            </div>
          )}

          {players && shown.length === 0 ? <div className={st.gap}><EmptyState icon={Users}>{q || onlySoon || onlyFormer || onlyNoConsent ? tr("niemandPasstZurSuche") : tr("nochKeineSpielerLege")}</EmptyState></div> : (
            <ul className={`${s.list} ${st.gap}`}>
              {shown.map((p) => {
                const expanded = open === p.id;
                const teamsText = p.memberships.length === 0 ? (p.formerSince ? tr("ehemaligSeit", { v1: numericDay(p.formerSince) }) : tr("ohneTeam")) : p.memberships.map((m) => `${teamName.get(m.teamId) ?? tr("anderesTeamSaison")}${m.kind !== "primary" ? ` (${MEMBERSHIP_KIND_L[m.kind]})` : ""}${m.current ? "" : tx()("stammdaten.abSaisonstart")}`).join(", ");
                return (
                  <li key={p.id} className={s.block}>
                    <button type="button" className={st.rowButton} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : p.id)}>
                      <span className={s.itemMain}>
                        <span className={s.itemTitle}>{p.firstName} {p.lastName}</span>
                        <span className={s.sub}>{numericDay(p.birthDate)}, {teamsText}, {p.parentCount} {p.parentCount === 1 ? tr("elternteil") : tr("eltern")}</span>
                      </span>
                      <span className={st.pills}>
                        {p.erasureRequestedAt && <StatusPill tone="error">{tr("loeschantrag")}</StatusPill>}
                        {p.reviewDueOn && p.reviewDueOn <= todayIso && <StatusPill tone="error">{tr("loeschungFaellig")}</StatusPill>}
                        {p.loan && <StatusPill tone="neutral" icon={ArrowLeftRight}>{p.loan.direction === "in" ? tr("leiheVon") : tr("verliehenAn")} {p.loan.otherClub}</StatusPill>}
                        {(p.ageLimitSoon || p.ageLimitReached) && <StatusPill tone="warning">{tr("altersgrenze")}</StatusPill>}
                      </span>
                      <ChevronDown className={st.chevron} size={20} aria-hidden />
                    </button>
                    {expanded && (
                      <div className={st.panel}>
                        <p className={s.sub}><a href={`/spieler/${p.id}`}>{tr("profilOeffnen")}</a>{" "}{tr("sportlicheAngabenLeiheHistorie")}</p>
                        {p.consent !== null && <p className={s.sub}>{tr("einwilligung")}{" "}{p.consent ? tr("liegtVor") : tr("fehltNochFuerDen")}</p>}
                        {p.erasureRequestedAt && <Notice tone="error">{tr("loeschantragVom", { v1: new Date(p.erasureRequestedAt).toLocaleDateString(appLocale()) })}{isAdmin ? tr("pruefenUndAnonymisierenOder") : tx()("stammdaten.entscheidetAdmin")}</Notice>}
                        {p.ageLimitSoon && <Notice tone="warning">{tr("erreichtAmDieAltersgrenze", { v1: numericDay(p.ageLimitDate), firstName: p.firstName })}</Notice>}
                        {p.ageLimitReached && <Notice tone="warning">{tr("hatAmDieAltersgrenze", { v1: numericDay(p.ageLimitDate), firstName: p.firstName })}</Notice>}
                        {(p.account || p.canHaveAccount) && <p className={s.sub}>{tr("spielerkonto")}{" "}{p.account ? `${ACCOUNT_DE[p.account.status]}${p.account.email ? ` (${p.account.email})` : ""}` : tx()("stammdaten.keins")}</p>}

                        <h4 className={st.panelTitle}>{tr("teams")}</h4>
                        <Actions>
                          <select aria-label={tr("teamFuerHinzufuegen", { firstName: p.firstName })} defaultValue="" onChange={(e) => {
                            const teamId = e.target.value; e.target.value = "";
                            // M14: erstes Team = Stammteam, jedes weitere Zweitteam (nur nominierte Termine); änderbar unten.
                            const kind = p.memberships.some((m) => m.kind === "primary") ? "secondary" : "primary";
                            if (teamId) act(() => api(`/teams/${teamId}/members`, { method: "POST", body: { playerId: p.id, kind } }), tx()(kind === "secondary" ? "stammdaten.aufgenommenZweitteam" : "stammdaten.aufgenommen", { name: p.firstName }), p.id);
                          }}>
                            <option value="">{tr("inTeamAufnehmen")}</option>
                            {openTeams.filter((t) => !p.memberships.some((m) => m.teamId === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        </Actions>
                        {p.memberships.filter((m) => teamName.has(m.teamId)).map((m) => (
                          <div key={m.teamId} className={st.membership} role="group" aria-label={tr("in", { firstName: p.firstName, v2: teamName.get(m.teamId) ?? "" })}>
                            <span className={st.membershipTeam}>{teamName.get(m.teamId)}</span>
                            <select aria-label={tr("art")} value={m.kind} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { kind: e.target.value } }), tr("gespeichert"), p.id)}>
                              {MEMBERSHIP_KINDS.map((k) => <option key={k} value={k}>{MEMBERSHIP_KIND_L[k]}</option>)}
                            </select>
                            <select aria-label={tr("termine")} value={m.eventsScope} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { eventsScope: e.target.value } }), tr("gespeichert"), p.id)}>
                              {EVENTS_SCOPES.map((k) => <option key={k} value={k}>{EVENTS_SCOPE_L[k]}</option>)}
                            </select>
                            <select aria-label={tr("positionImTeam")} value={m.position ?? ""} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { position: e.target.value || null } }), tr("gespeichert"), p.id)}>
                              <option value="">{tr("positionWieImProfil")}</option>
                              {(Object.keys(POSITION_L) as PlayerPosition[]).map((k) => <option key={k} value={k}>{POSITION_L[k]}</option>)}
                            </select>
                          </div>
                        ))}
                        <Actions>
                          {p.memberships.filter((m) => m.current && teamName.has(m.teamId)).map((m) => (
                            <Button key={m.teamId} onPress={async () => {
                              if (await confirm({ title: tr("ausNehmen2", { firstName: p.firstName, v2: teamName.get(m.teamId) ?? "" }), confirm: tr("ausTeamNehmen"), message: tr("kuenftigeZusagenDiensteUnd") }))
                                await act(() => api(`/teams/${m.teamId}/members/${p.id}/end`, { method: "POST", body: {} }), tx()("stammdaten.nichtMehrIn", { name: p.firstName, team: teamName.get(m.teamId) ?? "" }), p.id);
                            }}>{tr("ausNehmen", { v1: teamName.get(m.teamId) ?? "" })}</Button>
                          ))}
                        </Actions>

                        {isAdmin && !p.account && p.canHaveAccount && (
                          <form className={st.invite} aria-label={tr("spielerkontoFuerEinladen", { firstName: p.firstName })} onSubmit={(e) => {
                            e.preventDefault();
                            const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
                            act(() => api("/admin/users", { method: "POST", body: { email, name: `${p.firstName} ${p.lastName}`, playerSelfId: p.id } }), tx()("stammdaten.einladungVerschickt", { email }), p.id);
                          }}>
                            <Field label={tr("eMailVon", { firstName: p.firstName })} hint={tr("dieEigeneAdresseDes")} name="email" type="email" required maxLength={200} />
                            <Actions><Button type="submit">{tr("spielerkontoEinladen")}</Button></Actions>
                          </form>
                        )}

                        {p.formerSince && p.career && (<>
                          <h4 className={st.panelTitle}>{tr("karrieredatei")}</h4>
                          <p className={s.sub}>{p.career.reachable
                            ? `${tr("karriereSichern")} ${p.career.remindedAt ? tr("karriereErinnertAm", { date: deDay(p.career.remindedAt) }) : tr("karriereNochNicht")}`
                            : tr("karriereNiemand")}</p>
                          <Actions>
                            {p.career.reachable
                              ? <Button onPress={() => act(() => api(`/players/${p.id}/career/remind`, { method: "POST", body: {} }), tr("karriereErinnert"), p.id)}><Mail size={18} aria-hidden />{tr("familieErinnern")}</Button>
                              : <Button onPress={() => act(() => downloadCareer(p.id, p.firstName), undefined, p.id)}><Download size={18} aria-hidden />{tr("karriereLaden")}</Button>}
                          </Actions>
                        </>)}

                        {isAdmin && (<>
                          <h4 className={st.panelTitle}>{tr("daten")}</h4>
                          <Actions>
                            <Button onPress={() => act(() => download(`/players/${p.id}/export`, `auskunft-${p.firstName}-${p.lastName}.json`), tr("auskunftOhneSensible"), p.id)}>{tr("auskunftJson")}</Button>
                            {p.account && p.account.status !== "pending" && <Button onPress={async () => {
                              if (await confirm({ title: tr("spielerkontoVonTrennen", { firstName: p.firstName }), confirm: tr("kontoTrennen"), message: tr("dasKontoBleibtBestehen", { firstName: p.firstName }) }))
                                await act(() => api(`/players/${p.id}/account/unlink`, { method: "POST", body: {} }), tr("spielerkontoGetrennt"), p.id);
                            }}>{tr("kontoTrennen")}</Button>}
                            {p.erasureRequestedAt && <Button onPress={async () => {
                              if (await confirm({ title: tr("loeschantragAblehnen"), confirm: tr("ablehnen"), message: tr("dieDatenVonBleiben", { firstName: p.firstName, lastName: p.lastName }) }))
                                await act(() => api(`/players/${p.id}/erasure-request/decline`, { method: "POST", body: {} }), tr("loeschantragAbgelehnt"), p.id);
                            }}>{tr("antragAblehnen")}</Button>}
                            {p.addressEntry && <Button variant="danger" onPress={async () => {
                              if (await confirm({ title: tr("nurSportlichFrage", { firstName: p.firstName, lastName: p.lastName }), danger: true, confirm: tr("endgueltigAnonymisieren"), message: tr("nurSportlichText") }))
                                await act(() => api(`/players/${p.id}/anonymize`, { method: "POST", body: { keepEntry: true } }), tr("spielerAnonymisiert"));
                            }}>{tr("nurSportlich")}</Button>}
                            <Button variant="danger" onPress={async () => {
                              if (await confirm({ title: tr("anonymisieren2", { firstName: p.firstName, lastName: p.lastName }), danger: true, confirm: tr("endgueltigAnonymisieren"),
                                message: tr("nameKontakteZuEltern") + (p.addressEntry ? ` ${tr("auchAdressbuch")}` : "") + (careerOpen(p) ? ` ${p.career!.remindedAt ? tr("karriereErstErinnert", { date: deDay(p.career!.remindedAt) }) : tr("karriereNichtErinnert")}` : "") }))
                                await act(() => api(`/players/${p.id}/anonymize`, { method: "POST", body: {} }), tr("spielerAnonymisiert"));
                            }}><Trash2 size={18} aria-hidden />{tr(p.addressEntry ? "ganzePerson" : "anonymisieren")}</Button>
                          </Actions>
                        </>)}
                        {msgAt === p.id && error && <div className={st.gap}><Notice tone="error">{error}</Notice></div>}
                        {msgAt === p.id && info && <div className={st.gap}><Notice tone="success">{info}</Notice></div>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <WhoSees>{tr("geburtsdatenElternUndKonten")}</WhoSees>
        </Section>
      )}
    </Shell>
  );
}

function CsvImport({ seasonId, onDone }: { seasonId: string; onDone: (msg: string) => void }) {
  const tr = useTranslations("stammdaten");
  const [csv, setCsv] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<void>) => { setErr(""); try { await fn(); } catch (e: any) { setErr(e.message); } };
  /** Nur die zuletzt gewählte Datei zählt, eine späte Antwort zur vorigen nicht mehr. */
  const latest = useRef(0);
  async function pick(file: File | undefined) {
    const mine = ++latest.current;
    setPv(null); setErr("");
    if (!file) return;
    if (file.size > 1024 * 1024) { setErr(tr("dieDateiIstGroesser")); return; }
    try {
      const text = await readText(file);
      const r = await api<Preview>("/players/import/preview", { method: "POST", body: { seasonId, csv: text } });
      if (mine === latest.current) { setCsv(text); setPv(r); }
    } catch (e) { if (mine === latest.current) setErr((e as Error).message); }
  }
  return (
    <section className={`${st.csv} ${st.gap}`} aria-label={tr("csvImport")}>
      <h3 className={st.formTitle}>{tr("spielerAusCsvImportieren")}</h3>
      <p className={s.sub}>{tr("spaltenVornameNachnameGeburtsdatum")}</p>
      <label className={st.file}>
        <FileUp size={18} aria-hidden /><span>{tr("csvDateiWaehlen")}</span>
        <input type="file" accept=".csv,text/csv" aria-label={tr("csvDateiWaehlen")} onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
      {err && <Notice tone="error">{err}</Notice>}
      {pv && (<>
        <p>{tr("neuSchonVorhandenWerden", { new: pv.counts.new, exists: pv.counts.exists, invites: pv.counts.invites })}</p>
        <CsvErrors errors={pv.errors} />
        {pv.ok && pv.counts.new > 0 && <Button variant="primary" onPress={() => run(async () => {
          const r = await api<{ created: number; invited: number }>("/players/import", { method: "POST", body: { seasonId, csv, hash: pv.hash } });
          setPv(null); setCsv("");
          onDone(tx()("stammdaten.importErgebnis", { created: r.created, invited: r.invited }));
        })}>{tr("jetztImportieren")}</Button>}
      </>)}
    </section>
  );
}
