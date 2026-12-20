"use client";
import { EVENTS_SCOPES, MEMBERSHIP_KINDS, type EventsScope, type MembershipKind, type PlayerPosition } from "@openhockey/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, download, useMe } from "../../lib/api";
import { ArrowLeftRight, ChevronDown, FileUp, Plus, Search, Trash2, UserPlus, Users } from "lucide-react";
import {
  Actions, Button, EmptyState, Field, Notice, Section, Segmented, SelectField, Shell, StatusPill, Surface, Toggle, useConfirm, WhoSees,
} from "../../lib/ui";
import s from "../verwaltung.module.css";
import st from "./stammdaten.module.css";
import { appLocale } from "../../lib/locale";
import { EVENTS_SCOPE_L, MEMBERSHIP_KIND_L, POSITION_L, STAFF_ROLE_L } from "../../lib/labels";

interface Season { id: string; name: string; startDate: string; endDate: string }
interface Staff { id: string; userId: string; name: string; role: string; title: string | null; validFrom: string; validTo: string | null; licenses?: { name: string; validUntil?: string | null }[] }
/** M14: `staff` läuft jetzt, `staffPlanned` beginnt später, `staffPast` ist beendet (Historie). */
interface Team { id: string; seasonId: string; areaId: string | null; name: string; ageGroup: string; archived: boolean; playerCount: number; staff: Staff[]; staffPlanned: Staff[]; staffPast: Staff[]; staffInvited?: { name: string; role: string }[] }
interface Area { id: string; name: string; sort: number; archived: boolean }
interface Player { id: string; firstName: string; lastName: string; birthDate: string; memberships: { teamId: string; current: boolean; validFrom: string; kind: MembershipKind; eventsScope: EventsScope; position: PlayerPosition | null }[]; parentCount: number; consent: boolean | null; erasureRequestedAt: string | null;
  /** M7: eigenes Spielerkonto. `pending`: Einladung an ein bestehendes Konto, noch nicht bestätigt. E-Mail nur für Admins. */
  account: { status: "active" | "invited" | "pending"; email: string | null } | null; canHaveAccount: boolean; ageLimitDate: string; ageLimitSoon: boolean; ageLimitReached: boolean;
  /** M10: ehemalig seit (letztes Team beendet), Hinweis „zur Löschung fällig“ ab diesem Tag, laufende Leihe. */
  formerSince: string | null; reviewDueOn: string | null; loan: { direction: "in" | "out"; otherClub: string; endsOn: string } | null }
interface Preview { hash: string; ok: boolean; errors: { line: number; message: string }[]; counts: { new: number; exists: number; invites: number }; rows: { line: number; firstName: string; lastName: string; team: string; status: string }[] }

const ROLE_L: Record<string, string> = STAFF_ROLE_L;
const deDate = (d: string) => d.split("-").reverse().join(".");
/** Zeitpunkt (ISO) als Datum in deutscher Schreibweise. */
const deDay = (iso: string) => new Date(iso).toLocaleDateString(appLocale());
/** So viele Treffer zeigt die Personenauswahl im Trainerstab; darüber hilft die Suche. */
const PEOPLE_LIMIT = 50;
const ACCOUNT_DE = { active: "aktiv", invited: "eingeladen (Passwort noch nicht gesetzt)", pending: "eingeladen (Bestätigung offen)" } as const;

/** Saisons, Teams, Spieler und Kader. Admin: alles. Kaderverantwortliche: Spieler, Kader, Import. Drei Bereiche per Segmentschalter statt einer langen Seite. */
export default function Stammdaten() {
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
    if (!allowed) { if (allowed === false) setError("Nur für Admins und Kaderverantwortliche."); return; }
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
  const shown = (players?.players ?? []).filter((p) => (!q || `${p.firstName} ${p.lastName}`.toLowerCase().includes(q.toLowerCase())) && (!onlySoon || p.ageLimitSoon || p.ageLimitReached) && (!onlyFormer || p.formerSince));
  const todayIso = new Date().toISOString().slice(0, 10);
  const formerCount = (players?.players ?? []).filter((p) => p.formerSince).length;
  const due = (players?.players ?? []).filter((p) => p.reviewDueOn && p.reviewDueOn <= todayIso);
  const soonCount = (players?.players ?? []).filter((p) => p.ageLimitSoon || p.ageLimitReached).length;
  // Meldung beim Spieler nur, wenn seine Zeile offen und sichtbar ist (nach Einladung fällt er z. B. aus dem Filter "Nur: Altersgrenze").
  // „new“: Meldung im Formular „Neuer Spieler“, das zum Weitererfassen offen bleibt.
  const msgInCard = !!msgAt && ((msgAt === "new" && adding === "player") || (open === msgAt && shown.some((p) => p.id === msgAt)));
  const tabs = [{ id: "spieler" as const, label: "Spieler" }, { id: "teams" as const, label: "Teams" }, ...(isAdmin ? [{ id: "saisons" as const, label: "Saisons" }] : [])];

  if (me && !me.canManagePlayers) return <Shell title="Stammdaten"><Notice tone="error">Nur für Admins und Kaderverantwortliche.</Notice></Shell>;
  return (
    <Shell title="Stammdaten">
      <div className={st.bar}>
        <Segmented label="Bereich" options={tabs} value={tab} onChange={(v) => { setTab(v); setError(""); setInfo(""); }} />
        <SelectField label="Saison" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}>
          {seasons.map((x) => <option key={x.id} value={x.id}>{x.name} ({deDate(x.startDate)} bis {deDate(x.endDate)})</option>)}
        </SelectField>
      </div>
      {!msgInCard && error && <Notice tone="error">{error}</Notice>}
      {!msgInCard && info && <Notice tone="success">{info}</Notice>}

      {tab === "saisons" && isAdmin && (
        <Section title="Saisons">
          <ul className={s.list}>
            {seasons.map((x) => <li key={x.id} className={s.item}><div className={s.itemMain}><span className={s.itemTitle}>{x.name}</span><span className={s.sub}>{deDate(x.startDate)} bis {deDate(x.endDate)}</span></div>{x.id === seasonId && <StatusPill tone="info">gewählt</StatusPill>}</li>)}
          </ul>
          <Surface as="form" className={`${s.form} ${st.gap}`} aria-label="Neue Saison" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const form = e.currentTarget;
            act(() => api("/seasons", { method: "POST", body: { name: f.get("name"), startDate: f.get("start"), endDate: f.get("end") } }).then(() => form.reset()), "Saison angelegt.");
          }}>
            <h3 className={st.formTitle}>Neue Saison</h3>
            <Field label="Name" name="name" required maxLength={60} hint="z. B. 2027/28" />
            <div className={s.two}>
              <Field label="Beginn" type="date" name="start" required />
              <Field label="Ende" type="date" name="end" required />
            </div>
            <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />Saison anlegen</Button></Actions>
          </Surface>
        </Section>
      )}

      {tab === "teams" && (
        <Section title="Teams">
          {teams.length === 0 ? <EmptyState icon={Users}>Keine Teams in dieser Saison.</EmptyState> : teamGroups.map(({ area, teams: list }) => (
            <div key={area?.id ?? "none"} className={st.areaBlock}>
              {areas.length > 0 && <h3 className={st.areaTitle}>{area ? area.name : "Ohne Abteilung"}{area?.archived ? " (archiviert)" : ""}</h3>}
              <ul className={s.list}>
              {list.map((t) => (
                <li key={t.id} className={`${s.item} ${st.team}`}>
                  <div className={s.itemMain}>
                    <span className={s.itemTitle}>{t.name} <span className={s.sub}>({t.ageGroup}), {t.playerCount} Spieler</span></span>
                    {t.staff.length > 0 && !isAdmin && <span className={s.sub}>{t.staff.map((x) => `${x.name} (${ROLE_L[x.role]}${x.title ? `, ${x.title}` : ""})`).join(", ")}</span>}
                    {t.staff.length > 0 && isAdmin && (
                      <ul className={st.staff} aria-label={`Trainerstab ${t.name}`}>
                        {t.staff.map((x) => (
                          <li key={x.id}>
                            <span className={st.who}>
                              <span>{x.name}</span>
                              <span className={s.sub}>{ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}{x.validTo ? `, bis ${deDay(new Date(new Date(x.validTo).getTime() - 1).toISOString())}` : ""}{x.licenses?.length ? `, Lizenzen: ${x.licenses.map((l) => l.validUntil ? `${l.name} (bis ${l.validUntil.split("-").reverse().join(".")})` : l.name).join(", ")}` : ""}</span>
                            </span>
                            {titleEdit === `${t.id}:${x.userId}:${x.role}` ? (
                              <form className={st.titleForm} aria-label={`Funktion von ${x.name}`} onSubmit={(e) => {
                                e.preventDefault();
                                const title = String(new FormData(e.currentTarget).get("title") ?? "").trim();
                                setTitleEdit(null);
                                act(() => api(`/teams/${t.id}/staff/${x.userId}`, { method: "PATCH", body: { title: title || null } }), title ? `Funktion von ${x.name}: ${title}.` : `Funktion von ${x.name} entfernt.`);
                              }}>
                                <Field label="Funktion" name="title" defaultValue={x.title ?? ""} maxLength={60} hint="z. B. Torwarttrainer; leer = keine" autoFocus />
                                <Button variant="primary" type="submit">Speichern</Button>
                              </form>
                            ) : (
                              <Button variant="plain" aria-label={`Funktion von ${x.name} in ${t.name} ändern`} onPress={() => setTitleEdit(`${t.id}:${x.userId}:${x.role}`)}>Funktion</Button>
                            )}
                            <Button variant="plain" aria-label={`${x.name} aus dem Trainerstab von ${t.name} nehmen`} onPress={async () => {
                              if (!(await confirm({ title: `${x.name} aus dem Trainerstab nehmen?`, message: `${x.name} ist ab sofort nicht mehr ${ROLE_L[x.role]} von ${t.name}. Der Eintrag bleibt als „Früher“ sichtbar. Andere Rollen und das Konto bleiben.`, confirm: "Herausnehmen", danger: true }))) return;
                              act(() => api(`/teams/${t.id}/staff`, { method: "DELETE", body: { userId: x.userId, role: x.role } }), `${x.name} ist nicht mehr im Trainerstab von ${t.name}.`);
                            }}>Herausnehmen</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isAdmin && t.staffPlanned.length > 0 && (
                      <ul className={st.staff} aria-label={`Geplanter Trainerstab ${t.name}`}>
                        {t.staffPlanned.map((x) => (
                          <li key={x.id}>
                            <span className={st.who}>
                              <span>{x.name} <StatusPill tone="info">geplant</StatusPill></span>
                              <span className={s.sub}>{ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}, ab {deDay(x.validFrom)}{x.validTo ? ` bis ${deDay(new Date(new Date(x.validTo).getTime() - 1).toISOString())}` : ""}</span>
                            </span>
                            <span />
                            <Button variant="plain" aria-label={`Geplanten Eintrag von ${x.name} in ${t.name} löschen`} onPress={async () => {
                              if (!(await confirm({ title: `Geplanten Eintrag von ${x.name} löschen?`, message: `${x.name} wird dann nicht ${ROLE_L[x.role]} von ${t.name}.`, confirm: "Löschen", danger: true }))) return;
                              act(() => api(`/teams/${t.id}/staff-entries/${x.id}`, { method: "DELETE" }), `Geplanter Eintrag von ${x.name} gelöscht.`);
                            }}>Löschen</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isAdmin && !!t.staffInvited?.length && (
                      <p className={s.sub}>Eingeladen: {t.staffInvited.map((x) => `${x.name} (${ROLE_L[x.role]})`).join(", ")}. Kommt in den Stab, sobald die Einladung angenommen ist.</p>
                    )}
                    {isAdmin && t.staffPast.length > 0 && (
                      <details className={st.past}>
                        <summary>Früher im Trainerstab ({t.staffPast.length})</summary>
                        <ul className={s.list}>
                          {t.staffPast.map((x) => <li key={x.id} className={s.sub}>{x.name}: {ROLE_L[x.role]}{x.title ? `, ${x.title}` : ""}, {deDay(x.validFrom)} bis {deDay(new Date(new Date(x.validTo!).getTime() - 1).toISOString())}</li>)}
                        </ul>
                      </details>
                    )}
                  </div>
                  {t.archived && <StatusPill tone="neutral">archiviert</StatusPill>}
                  {isAdmin && openAreas.length > 0 && (
                    <select className={st.areaSelect} aria-label={`Abteilung von ${t.name}`} value={t.areaId ?? ""} onChange={(e) => {
                      const areaId = e.target.value || null;
                      act(() => api(`/teams/${t.id}`, { method: "PATCH", body: { areaId } }), areaId ? `${t.name} gehört jetzt zu ${areas.find((x) => x.id === areaId)?.name}.` : `${t.name} gehört zu keiner Abteilung mehr.`);
                    }}>
                      <option value="">Ohne Abteilung</option>
                      {areas.filter((x) => !x.archived || x.id === t.areaId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  )}
                  {isAdmin && <Button variant="plain" onPress={() => act(() => api(`/teams/${t.id}`, { method: "PATCH", body: { archived: !t.archived } }), t.archived ? `${t.name} ist wieder aktiv.` : `${t.name} archiviert.`)}>{t.archived ? "Wieder aktivieren" : "Archivieren"}</Button>}
                </li>
              ))}
              </ul>
            </div>
          ))}
          {isAdmin && openTeams.length > 0 && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label="Trainerstab ergänzen" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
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
                `${who?.name ?? "Die Person"} ${later ? `wird ab ${deDate(from)}` : "ist jetzt"} ${ROLE_L[String(f.get("staffRole"))]} von ${team?.name ?? "dem Team"}${to ? ` (bis ${deDate(to)})` : ""}.`);
            }}>
              <h3 className={st.formTitle}>Trainerstab ergänzen</h3>
              <div className={s.two}>
                <SelectField label="Team" name="team">{openTeams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
                <SelectField label="Aufgabe" name="staffRole">{Object.entries(ROLE_L).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</SelectField>
              </div>
              <Field label="Name oder E-Mail suchen" type="search" value={personQ} onChange={(e) => setPersonQ(e.target.value)} maxLength={100}
                hint={morePeople ? `Es gibt mehr als ${PEOPLE_LIMIT} Treffer. Bitte genauer suchen.` : undefined} />
              {people.length > 0
                ? <SelectField label="Person" name="person" required>{people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}</SelectField>
                : <p className={s.hint} role="status">{personQ.trim() ? "Niemand gefunden." : "Noch keine Personen im Verein."}</p>}
              <Field label="Funktion (optional)" name="title" maxLength={60} hint="z. B. Torwarttrainer, Athletiktrainer; sieht das ganze Team" />
              <div className={s.two}>
                <Field label="Beginn (optional)" type="date" name="from" hint="Leer = ab sofort. Später = geplant, Rechte erst ab dann." />
                <Field label="Ende (optional)" type="date" name="to" hint="Letzter Tag. Leer = offen." />
              </div>
              <Actions><Button variant="primary" type="submit" isDisabled={people.length === 0}><Plus size={18} aria-hidden />Zum Trainerstab</Button></Actions>
              <p className={s.hint}>Hier stehen Personen, die schon zum Verein gehören. Neue Trainer lädst du unter Verwaltung ein. Eine andere Aufgabe: neu zuordnen und die alte herausnehmen.</p>
            </Surface>
          )}
          {isAdmin && seasonId && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label="Neues Team" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              act(() => api("/teams", { method: "POST", body: { seasonId, name: f.get("name"), ageGroup: f.get("age"), ...(f.get("area") && { areaId: f.get("area") }) } }).then(() => form.reset()), "Team angelegt. Trainer lädst du unter Verwaltung ein.");
            }}>
              <h3 className={st.formTitle}>Neues Team</h3>
              <div className={s.two}>
                <Field label="Teamname" name="name" required maxLength={60} hint="z. B. U11 A" />
                <Field label="Altersklasse" name="age" required maxLength={20} hint="z. B. U11" />
              </div>
              {openAreas.length > 0 && <SelectField label="Abteilung" name="area"><option value="">Ohne Abteilung</option>{openAreas.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>}
              <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />Team anlegen</Button></Actions>
            </Surface>
          )}
          {isAdmin && (
            <Surface className={`${s.form} ${st.gap}`} aria-label="Abteilungen">
              <h3 className={st.formTitle}>Abteilungen</h3>
              <p className={s.hint}>Abteilungen fassen Teams zusammen, zum Beispiel Nachwuchs, Leistung oder Breitensport. Eine Gruppe für eine Abteilung (unter Gruppen) bekommt Rechte in allen ihren Teams. Abteilungen gelten über alle Saisons.</p>
              {areas.length > 0 && (
                <ul className={st.staff} aria-label="Abteilungen des Vereins">
                  {areas.map((x, i) => (
                    <li key={x.id}>
                      <span className={st.who}><span>{x.name}</span><span className={s.sub}>{teams.filter((t) => t.areaId === x.id).length} Teams in dieser Saison{x.archived ? ", archiviert" : ""}</span></span>
                      <Button variant="plain" aria-label={`${x.name} nach oben`} isDisabled={i === 0} onPress={() => {
                        const prev = areas[i - 1]!;
                        act(async () => { await api(`/areas/${x.id}`, { method: "PATCH", body: { sort: prev.sort } }); await api(`/areas/${prev.id}`, { method: "PATCH", body: { sort: x.sort === prev.sort ? prev.sort + 1 : x.sort } }); });
                      }}>Nach oben</Button>
                      <Button variant="plain" onPress={() => act(() => api(`/areas/${x.id}`, { method: "PATCH", body: { archived: !x.archived } }), x.archived ? `${x.name} ist wieder aktiv.` : `${x.name} archiviert. Zugeordnete Teams bleiben in der Abteilung.`)}>{x.archived ? "Wieder aktivieren" : "Archivieren"}</Button>
                    </li>
                  ))}
                </ul>
              )}
              <form className={st.titleForm} aria-label="Neue Abteilung" onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const name = String(new FormData(form).get("name") ?? "").trim();
                act(() => api("/areas", { method: "POST", body: { name } }).then(() => form.reset()), `Abteilung „${name}“ angelegt.`);
              }}>
                <Field label="Neue Abteilung" name="name" required maxLength={60} hint="z. B. Nachwuchs" />
                <Button type="submit"><Plus size={18} aria-hidden />Anlegen</Button>
              </form>
            </Surface>
          )}
        </Section>
      )}

      {tab === "spieler" && (
        <Section title="Spieler">
          <Actions>
            <Button variant={adding === "player" ? "secondary" : "primary"} onPress={() => setAdding(adding === "player" ? null : "player")}><UserPlus size={18} aria-hidden />Neuer Spieler</Button>
            {seasonId && <Button onPress={() => setAdding(adding === "csv" ? null : "csv")}><FileUp size={18} aria-hidden />Aus CSV importieren</Button>}
          </Actions>
          {adding === "player" && (
            <Surface as="form" className={`${s.form} ${st.gap}`} aria-label="Spieler anlegen" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              act(() => api("/players", { method: "POST", body: { firstName: f.get("first"), lastName: f.get("last"), birthDate: f.get("birth"), teamId: f.get("team") || undefined } }).then(() => { form.reset(); (form.elements.namedItem("first") as HTMLInputElement | null)?.focus(); }), `${f.get("first")} ${f.get("last")} angelegt. Du kannst gleich den nächsten erfassen.`, "new");
            }}>
              <div className={s.two}>
                <Field label="Vorname" name="first" required maxLength={60} />
                <Field label="Nachname" name="last" required maxLength={60} />
              </div>
              <div className={s.two}>
                <Field label="Geburtsdatum" type="date" name="birth" required />
                <SelectField label="Team" name="team"><option value="">ohne Team</option>{openTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              </div>
              {msgAt === "new" && error && <Notice tone="error">{error}</Notice>}
              {msgAt === "new" && info && <Notice tone="success">{info}</Notice>}
              <Actions><Button variant="primary" type="submit">Anlegen</Button><Button type="button" onPress={() => setAdding(null)}>{msgAt === "new" && info ? "Fertig" : "Abbrechen"}</Button></Actions>
            </Surface>
          )}
          {adding === "csv" && seasonId && <CsvImport seasonId={seasonId} onDone={(m) => { setAdding(null); act(async () => {}, m); }} />}
          {!seasonId && seasons.length === 0 && players && <Notice>Für den CSV-Import braucht es zuerst eine Saison{isAdmin ? " (unter „Saisons“ anlegen)" : " (legt der Admin an)"}.</Notice>}

          <div className={st.filters}>
            <div className={st.search}>
              <Search size={18} aria-hidden />
              <input type="search" placeholder="Name eingeben" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Spieler suchen" />
            </div>
          </div>
          <div className={s.list}>
            <Toggle label={`Nur Altersgrenze erreicht oder in 30 Tagen, ohne eigenes Konto (${soonCount})`} checked={onlySoon} onChange={setOnlySoon} />
            <Toggle label={`Nur Ehemalige ohne Team (${formerCount})`} hint={players?.formerReviewMonths ? `Nach ${players.formerReviewMonths} Monaten ohne Team als „Löschung fällig“ markiert (Einstellungen).` : undefined} checked={onlyFormer} onChange={setOnlyFormer} />
          </div>
          {isAdmin && onlyFormer && due.length > 0 && (
            <div className={st.gap}>
              <Notice tone="warning">{due.length === 1 ? "Ein Ehemaliger ist" : `${due.length} Ehemalige sind`} seit mehr als {players?.formerReviewMonths} Monaten ohne Team. Prüfen, ob es noch einen Grund zum Aufbewahren gibt, sonst anonymisieren.</Notice>
              <Actions>
                <Button variant="danger" onPress={async () => {
                  if (!(await confirm({ title: `${due.length === 1 ? "Einen Ehemaligen" : `${due.length} Ehemalige`} anonymisieren?`, danger: true, confirm: "Anonymisieren",
                    message: `${due.map((p) => `${p.firstName} ${p.lastName}`).join(", ")}. Namen, Geburtstag (bis auf das Jahr), Profilangaben und Verknüpfungen werden gelöscht. Das lässt sich nicht rückgängig machen.` }))) return;
                  act(() => api("/players/anonymize-bulk", { method: "POST", body: { playerIds: due.map((p) => p.id) } }), `${due.length === 1 ? "Ein Ehemaliger" : `${due.length} Ehemalige`} anonymisiert.`);
                }}>Fällige anonymisieren ({due.length})</Button>
              </Actions>
            </div>
          )}

          {players && shown.length === 0 ? <div className={st.gap}><EmptyState icon={Users}>{q || onlySoon || onlyFormer ? "Niemand passt zur Suche." : "Noch keine Spieler. Lege den ersten an oder importiere eine CSV-Datei."}</EmptyState></div> : (
            <ul className={`${s.list} ${st.gap}`}>
              {shown.map((p) => {
                const expanded = open === p.id;
                const teamsText = p.memberships.length === 0 ? (p.formerSince ? `ehemalig seit ${deDate(p.formerSince)}` : "ohne Team") : p.memberships.map((m) => `${teamName.get(m.teamId) ?? "anderes Team/Saison"}${m.kind !== "primary" ? ` (${MEMBERSHIP_KIND_L[m.kind]})` : ""}${m.current ? "" : " (ab Saisonstart)"}`).join(", ");
                return (
                  <li key={p.id} className={s.block}>
                    <button type="button" className={st.rowButton} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : p.id)}>
                      <span className={s.itemMain}>
                        <span className={s.itemTitle}>{p.firstName} {p.lastName}</span>
                        <span className={s.sub}>{deDate(p.birthDate)}, {teamsText}, {p.parentCount} {p.parentCount === 1 ? "Elternteil" : "Eltern"}</span>
                      </span>
                      <span className={st.pills}>
                        {p.erasureRequestedAt && <StatusPill tone="error">Löschantrag</StatusPill>}
                        {p.reviewDueOn && p.reviewDueOn <= todayIso && <StatusPill tone="error">Löschung fällig</StatusPill>}
                        {p.loan && <StatusPill tone="neutral" icon={ArrowLeftRight}>{p.loan.direction === "in" ? "Leihe von" : "verliehen an"} {p.loan.otherClub}</StatusPill>}
                        {(p.ageLimitSoon || p.ageLimitReached) && <StatusPill tone="warning">Altersgrenze</StatusPill>}
                        {p.consent === false && <StatusPill tone="warning">Einwilligung fehlt</StatusPill>}
                      </span>
                      <ChevronDown className={st.chevron} size={20} aria-hidden />
                    </button>
                    {expanded && (
                      <div className={st.panel}>
                        <p className={s.sub}><a href={`/spieler/${p.id}`}>Profil öffnen</a> (sportliche Angaben, Leihe, Historie)</p>
                        {p.consent !== null && <p className={s.sub}>Einwilligung: {p.consent ? "liegt vor" : "fehlt noch (für den aktuellen Text)"}</p>}
                        {p.erasureRequestedAt && <Notice tone="error">Löschantrag vom {new Date(p.erasureRequestedAt).toLocaleDateString(appLocale())}{isAdmin ? ": prüfen und anonymisieren oder ablehnen und der Familie antworten." : " (entscheidet die Admin-Person)."}</Notice>}
                        {p.ageLimitSoon && <Notice tone="warning">Erreicht am {deDate(p.ageLimitDate)} die Altersgrenze. Danach können die Eltern nur noch mit Zustimmung von {p.firstName} zusagen. Bitte ein eigenes Konto einladen.</Notice>}
                        {p.ageLimitReached && <Notice tone="warning">Hat am {deDate(p.ageLimitDate)} die Altersgrenze erreicht. Ohne eigenes Konto kann niemand für {p.firstName} zusagen, auch die Eltern nicht. Bitte ein eigenes Konto einladen.</Notice>}
                        {(p.account || p.canHaveAccount) && <p className={s.sub}>Spielerkonto: {p.account ? `${ACCOUNT_DE[p.account.status]}${p.account.email ? ` (${p.account.email})` : ""}` : "keins"}</p>}

                        <h4 className={st.panelTitle}>Teams</h4>
                        <Actions>
                          <select aria-label={`Team für ${p.firstName} hinzufügen`} defaultValue="" onChange={(e) => {
                            const teamId = e.target.value; e.target.value = "";
                            // M14: erstes Team = Stammteam, jedes weitere Zweitteam (nur nominierte Termine); änderbar unten.
                            const kind = p.memberships.some((m) => m.kind === "primary") ? "secondary" : "primary";
                            if (teamId) act(() => api(`/teams/${teamId}/members`, { method: "POST", body: { playerId: p.id, kind } }), `${p.firstName} aufgenommen${kind === "secondary" ? " (Zweitteam, nur nominierte Termine)" : ""}.`, p.id);
                          }}>
                            <option value="">In Team aufnehmen …</option>
                            {openTeams.filter((t) => !p.memberships.some((m) => m.teamId === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        </Actions>
                        {p.memberships.filter((m) => teamName.has(m.teamId)).map((m) => (
                          <div key={m.teamId} className={st.membership} role="group" aria-label={`${p.firstName} in ${teamName.get(m.teamId)}`}>
                            <span className={st.membershipTeam}>{teamName.get(m.teamId)}</span>
                            <select aria-label="Art" value={m.kind} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { kind: e.target.value } }), "Gespeichert.", p.id)}>
                              {MEMBERSHIP_KINDS.map((k) => <option key={k} value={k}>{MEMBERSHIP_KIND_L[k]}</option>)}
                            </select>
                            <select aria-label="Termine" value={m.eventsScope} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { eventsScope: e.target.value } }), "Gespeichert.", p.id)}>
                              {EVENTS_SCOPES.map((k) => <option key={k} value={k}>{EVENTS_SCOPE_L[k]}</option>)}
                            </select>
                            <select aria-label="Position im Team" value={m.position ?? ""} onChange={(e) => act(() => api(`/teams/${m.teamId}/members/${p.id}`, { method: "PATCH", body: { position: e.target.value || null } }), "Gespeichert.", p.id)}>
                              <option value="">Position wie im Profil</option>
                              {(Object.keys(POSITION_L) as PlayerPosition[]).map((k) => <option key={k} value={k}>{POSITION_L[k]}</option>)}
                            </select>
                          </div>
                        ))}
                        <Actions>
                          {p.memberships.filter((m) => m.current && teamName.has(m.teamId)).map((m) => (
                            <Button key={m.teamId} onPress={async () => {
                              if (await confirm({ title: `${p.firstName} aus ${teamName.get(m.teamId)} nehmen?`, confirm: "Aus Team nehmen", message: "Künftige Zusagen, Dienste und Mitfahrten werden frei, die Eltern bekommen eine Mail." }))
                                await act(() => api(`/teams/${m.teamId}/members/${p.id}/end`, { method: "POST", body: {} }), `${p.firstName} ist nicht mehr in ${teamName.get(m.teamId)}.`, p.id);
                            }}>Aus {teamName.get(m.teamId)} nehmen</Button>
                          ))}
                        </Actions>

                        {isAdmin && !p.account && p.canHaveAccount && (
                          <form className={st.invite} aria-label={`Spielerkonto für ${p.firstName} einladen`} onSubmit={(e) => {
                            e.preventDefault();
                            const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
                            act(() => api("/admin/users", { method: "POST", body: { email, name: `${p.firstName} ${p.lastName}`, playerSelfId: p.id } }), `Einladung an ${email} verschickt.`, p.id);
                          }}>
                            <Field label={`E-Mail von ${p.firstName}`} hint="Die eigene Adresse des Spielers, nicht die der Eltern." name="email" type="email" required maxLength={200} />
                            <Actions><Button type="submit">Spielerkonto einladen</Button></Actions>
                          </form>
                        )}

                        {isAdmin && (<>
                          <h4 className={st.panelTitle}>Daten</h4>
                          <Actions>
                            <Button onPress={() => act(() => download(`/players/${p.id}/export`, `auskunft-${p.firstName}-${p.lastName}.json`), undefined, p.id)}>Auskunft (JSON)</Button>
                            {p.account && p.account.status !== "pending" && <Button onPress={async () => {
                              if (await confirm({ title: `Spielerkonto von ${p.firstName} trennen?`, confirm: "Konto trennen", message: `Das Konto bleibt bestehen, sieht aber ${p.firstName}s Termine nicht mehr. Zustimmungen für die Eltern werden zurückgesetzt.` }))
                                await act(() => api(`/players/${p.id}/account/unlink`, { method: "POST", body: {} }), "Spielerkonto getrennt.", p.id);
                            }}>Konto trennen</Button>}
                            {p.erasureRequestedAt && <Button onPress={async () => {
                              if (await confirm({ title: "Löschantrag ablehnen?", confirm: "Ablehnen", message: `Die Daten von ${p.firstName} ${p.lastName} bleiben. Bitte sag der Familie selbst Bescheid, warum.` }))
                                await act(() => api(`/players/${p.id}/erasure-request/decline`, { method: "POST", body: {} }), "Löschantrag abgelehnt.", p.id);
                            }}>Antrag ablehnen</Button>}
                            <Button variant="danger" onPress={async () => {
                              if (await confirm({ title: `${p.firstName} ${p.lastName} anonymisieren?`, danger: true, confirm: "Endgültig anonymisieren", message: "Name, Kontakte zu Eltern, Ausfallmeldungen und künftige Zusagen werden gelöscht. Das lässt sich nicht rückgängig machen." }))
                                await act(() => api(`/players/${p.id}/anonymize`, { method: "POST", body: {} }), "Spieler anonymisiert.");
                            }}><Trash2 size={18} aria-hidden />Anonymisieren</Button>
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
          <WhoSees>Geburtsdaten, Eltern und Konten sehen nur Admins und Kaderverantwortliche.</WhoSees>
        </Section>
      )}
    </Shell>
  );
}

function CsvImport({ seasonId, onDone }: { seasonId: string; onDone: (msg: string) => void }) {
  const [csv, setCsv] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<void>) => { setErr(""); try { await fn(); } catch (e: any) { setErr(e.message); } };
  return (
    <section className={`${st.csv} ${st.gap}`} aria-label="CSV-Import">
      <h3 className={st.formTitle}>Spieler aus CSV importieren</h3>
      <p className={s.sub}>Spalten: vorname; nachname; geburtsdatum (TT.MM.JJJJ); team; eltern_email_1; eltern_email_2. In Excel als „CSV UTF-8“ speichern. Höchstens 500 Zeilen. Eltern bekommen eine Einladung.</p>
      <label className={st.file}>
        <FileUp size={18} aria-hidden /><span>CSV-Datei wählen</span>
        <input type="file" accept=".csv,text/csv" aria-label="CSV-Datei wählen" onChange={async (e) => {
          const file = e.target.files?.[0];
          setPv(null);
          if (!file) return;
          if (file.size > 1024 * 1024) { setErr("Die Datei ist größer als 1 MB. Bitte in mehrere Dateien aufteilen."); return; }
          const text = await file.text();
          setCsv(text);
          run(async () => setPv(await api<Preview>("/players/import/preview", { method: "POST", body: { seasonId, csv: text } })));
        }} />
      </label>
      {err && <Notice tone="error">{err}</Notice>}
      {pv && (<>
        <p>{pv.counts.new} neu, {pv.counts.exists} schon vorhanden (werden übersprungen), {pv.counts.invites} Einladungen an Eltern.</p>
        {pv.errors.length > 0 && <ul className={st.errors}>{pv.errors.slice(0, 30).map((x, i) => <li key={i}>Zeile {x.line}: {x.message}</li>)}</ul>}
        {pv.ok && pv.counts.new > 0 && <Button variant="primary" onPress={() => run(async () => {
          const r = await api<{ created: number; invited: number }>("/players/import", { method: "POST", body: { seasonId, csv, hash: pv.hash } });
          setPv(null); setCsv("");
          onDone(`${r.created} Spieler importiert, ${r.invited} Einladungen verschickt.`);
        })}>Jetzt importieren</Button>}
      </>)}
    </section>
  );
}
