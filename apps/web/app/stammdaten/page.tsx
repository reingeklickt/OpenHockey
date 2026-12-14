"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, download, useMe } from "../../lib/api";
import { btn, card, field, Shell } from "../../lib/ui";

interface Season { id: string; name: string; startDate: string; endDate: string }
interface Team { id: string; seasonId: string; name: string; ageGroup: string; archived: boolean; playerCount: number; staff: { userId: string; name: string; role: string }[] }
interface Player { id: string; firstName: string; lastName: string; birthDate: string; memberships: { teamId: string; current: boolean; validFrom: string }[]; parentCount: number; consent: boolean | null; erasureRequestedAt: string | null;
  /** M7: eigenes Spielerkonto. `pending`: Einladung an ein bestehendes Konto, noch nicht bestätigt. E-Mail nur für Admins. */
  account: { status: "active" | "invited" | "pending"; email: string | null } | null; canHaveAccount: boolean; ageLimitDate: string; ageLimitSoon: boolean; ageLimitReached: boolean }
interface Preview { hash: string; ok: boolean; errors: { line: number; message: string }[]; counts: { new: number; exists: number; invites: number }; rows: { line: number; firstName: string; lastName: string; team: string; status: string }[] }

const ROLE_DE: Record<string, string> = { head_coach: "Cheftrainer", assistant_coach: "Co-Trainer", team_manager: "Teamverantwortlich" };
const deDate = (d: string) => d.split("-").reverse().join(".");
const ACCOUNT_DE = { active: "aktiv", invited: "eingeladen (Passwort noch nicht gesetzt)", pending: "eingeladen (Bestätigung offen)" } as const;

/** Saisons, Teams, Spieler und Kader. Admin: alles. Kaderverantwortliche: Spieler, Kader, Import. */
export default function Stammdaten() {
  const me = useMe();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState("");
  const [teams, setTeams] = useState<Team[]>([]);
  const [players, setPlayers] = useState<{ players: Player[]; consentRequired: boolean } | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  /** Spieler, bei dem die letzte Meldung entstand: dort anzeigen statt oben auf der langen Seite. */
  const [msgAt, setMsgAt] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [onlySoon, setOnlySoon] = useState(false);
  const allowed = me === null ? null : me.canManagePlayers;
  const isAdmin = !!me?.canManageTeams;

  const load = useCallback(async () => {
    if (!allowed) { if (allowed === false) setError("Nur für Admins und Kaderverantwortliche."); return; }
    try {
      const ss = await api<Season[]>("/seasons");
      setSeasons(ss);
      const today = new Date().toISOString().slice(0, 10);
      const current = seasonId || (ss.find((x) => x.startDate <= today && today <= x.endDate) ?? ss.at(-1))?.id || "";
      setSeasonId(current);
      setTeams(current ? await api<Team[]>(`/teams?seasonId=${current}`) : []);
      setPlayers(await api("/players"));
    } catch (e: any) { setError(e.message); }
  }, [allowed, seasonId]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string, at: string | null = null) => {
    setError(""); setInfo(""); setMsgAt(at);
    try { await fn(); if (ok) setInfo(ok); await load(); } catch (e: any) { setError(e.message); }
  };
  const teamName = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const openTeams = teams.filter((t) => !t.archived);
  const shown = (players?.players ?? []).filter((p) => (!q || `${p.firstName} ${p.lastName}`.toLowerCase().includes(q.toLowerCase())) && (!onlySoon || p.ageLimitSoon || p.ageLimitReached));
  const soonCount = (players?.players ?? []).filter((p) => p.ageLimitSoon || p.ageLimitReached).length;
  // Meldung beim Spieler nur, wenn seine Karte noch sichtbar ist (nach Einladung fällt er z. B. aus dem Filter "Nur: Altersgrenze").
  const msgInCard = !!msgAt && shown.some((p) => p.id === msgAt);

  if (me && !me.canManagePlayers) return <Shell title="Stammdaten"><p role="alert">Nur für Admins und Kaderverantwortliche.</p></Shell>;
  return (
    <Shell title="Stammdaten">
      {!msgInCard && error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {!msgInCard && info && <p role="status">{info}</p>}

      <h2>Saison</h2>
      <label>Saison <select style={field} value={seasonId} onChange={(e) => setSeasonId(e.target.value)} aria-label="Saison wählen">
        {seasons.map((x) => <option key={x.id} value={x.id}>{x.name} ({deDate(x.startDate)} bis {deDate(x.endDate)})</option>)}
      </select></label>
      {isAdmin && (
        <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const form = e.currentTarget;
          act(() => api("/seasons", { method: "POST", body: { name: f.get("name"), startDate: f.get("start"), endDate: f.get("end") } }).then(() => form.reset()), "Saison angelegt.");
        }}>
          <b>Neue Saison</b>
          <input style={field} name="name" placeholder="z. B. 2027/28" required maxLength={60} />
          <label>Beginn <input style={field} type="date" name="start" required /></label>
          <label>Ende <input style={field} type="date" name="end" required /></label>
          <button style={btn} type="submit">Saison anlegen</button>
        </form>
      )}

      <h2>Teams</h2>
      {teams.length === 0 ? <p>Keine Teams in dieser Saison.</p> : teams.map((t) => (
        <div key={t.id} style={{ ...card, opacity: t.archived ? 0.6 : 1 }}>
          <b>{t.name}</b> ({t.ageGroup}) · {t.playerCount} Spieler{t.archived && " · archiviert"}
          {t.staff.length > 0 && <div style={{ fontSize: 14 }}>{t.staff.map((x) => `${x.name} (${ROLE_DE[x.role]})`).join(", ")}</div>}
          {isAdmin && (
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              <button style={btn} onClick={() => act(() => api(`/teams/${t.id}`, { method: "PATCH", body: { archived: !t.archived } }))}>{t.archived ? "Wieder aktivieren" : "Archivieren"}</button>
            </div>
          )}
        </div>
      ))}
      {isAdmin && seasonId && (
        <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const form = e.currentTarget;
          act(() => api("/teams", { method: "POST", body: { seasonId, name: f.get("name"), ageGroup: f.get("age") } }).then(() => form.reset()), "Team angelegt. Trainer lädst du unter Verwaltung ein.");
        }}>
          <b>Neues Team</b>
          <input style={field} name="name" placeholder="Name, z. B. U11 A" required maxLength={60} />
          <input style={field} name="age" placeholder="Altersklasse, z. B. U11" required maxLength={20} />
          <button style={btn} type="submit">Team anlegen</button>
        </form>
      )}

      <h2>Spieler</h2>
      <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const form = e.currentTarget;
        act(() => api("/players", { method: "POST", body: { firstName: f.get("first"), lastName: f.get("last"), birthDate: f.get("birth"), teamId: f.get("team") || undefined } }).then(() => form.reset()), "Spieler angelegt.");
      }}>
        <b>Spieler anlegen</b>
        <input style={field} name="first" placeholder="Vorname" required maxLength={60} />
        <input style={field} name="last" placeholder="Nachname" required maxLength={60} />
        <label>Geburtsdatum <input style={field} type="date" name="birth" required /></label>
        <label>Team <select style={field} name="team"><option value="">ohne Team</option>{openTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <button style={btn} type="submit">Anlegen</button>
      </form>

      {seasonId ? <CsvImport seasonId={seasonId} onDone={(m) => act(async () => {}, m)} />
        : seasons.length === 0 && players && <p style={card}>Für den CSV-Import braucht es zuerst eine Saison{isAdmin ? " (oben anlegen)" : " (legt der Admin an)"}.</p>}

      <input style={{ ...field, marginTop: 12 }} placeholder="Spieler suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Spieler suchen" />
      <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
        <input type="checkbox" style={{ width: 24, height: 24 }} checked={onlySoon} onChange={(e) => setOnlySoon(e.target.checked)} />
        Nur: Altersgrenze erreicht oder in 30 Tagen, ohne eigenes Konto ({soonCount})
      </label>
      {players?.consentRequired && <p style={{ fontSize: 14 }}>Einwilligung: ✓ liegt vor, ✗ fehlt noch (für den aktuellen Text).</p>}
      {shown.map((p) => (
        <div key={p.id} style={card}>
          <b>{p.firstName} {p.lastName}</b> · {deDate(p.birthDate)} · {p.parentCount} {p.parentCount === 1 ? "Elternteil" : "Eltern"}
          {p.consent !== null && <span> · Einwilligung {p.consent ? "✓" : "✗"}</span>}
          {p.erasureRequestedAt && <div style={{ color: "var(--c-error)", fontSize: 14 }}>Löschantrag vom {new Date(p.erasureRequestedAt).toLocaleDateString("de-DE")}{isAdmin ? ": prüfen und anonymisieren oder ablehnen und der Familie antworten" : " (entscheidet die Admin-Person)"}</div>}
          {p.ageLimitSoon && <div style={{ color: "var(--c-error)", fontSize: 14 }}>Erreicht am {deDate(p.ageLimitDate)} die Altersgrenze. Danach können die Eltern nur noch mit Zustimmung von {p.firstName} zusagen. Bitte ein eigenes Konto einladen.</div>}
          {p.ageLimitReached && <div style={{ color: "var(--c-error)", fontSize: 14 }}>Hat am {deDate(p.ageLimitDate)} die Altersgrenze erreicht. Ohne eigenes Konto kann niemand für {p.firstName} zusagen, auch die Eltern nicht. Bitte ein eigenes Konto einladen.</div>}
          {(p.account || p.canHaveAccount) && <div style={{ fontSize: 14 }}>Spielerkonto: {p.account ? `${ACCOUNT_DE[p.account.status]}${p.account.email ? ` (${p.account.email})` : ""}` : "keins"}</div>}
          <div style={{ fontSize: 14 }}>{p.memberships.length === 0 ? "ohne Team" : p.memberships.map((m) => `${teamName.get(m.teamId) ?? "anderes Team/Saison"}${m.current ? "" : " (ab Saisonstart)"}`).join(", ")}</div>
          <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
            <select style={{ ...field, width: "auto" }} aria-label={`Team für ${p.firstName} hinzufügen`} defaultValue="" onChange={(e) => {
              const teamId = e.target.value; e.target.value = "";
              if (teamId) act(() => api(`/teams/${teamId}/members`, { method: "POST", body: { playerId: p.id } }), `${p.firstName} aufgenommen.`, p.id);
            }}>
              <option value="">+ in Team aufnehmen</option>
              {openTeams.filter((t) => !p.memberships.some((m) => m.teamId === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {p.memberships.filter((m) => m.current && teamName.has(m.teamId)).map((m) => (
              <button key={m.teamId} style={btn} onClick={() => confirm(`${p.firstName} aus ${teamName.get(m.teamId)} nehmen? Künftige Zusagen, Dienste und Mitfahrten werden frei, die Eltern bekommen eine Mail.`) &&
                act(() => api(`/teams/${m.teamId}/members/${p.id}/end`, { method: "POST", body: {} }), `${p.firstName} ist nicht mehr in ${teamName.get(m.teamId)}.`, p.id)}>Aus {teamName.get(m.teamId)} nehmen</button>
            ))}
            {isAdmin && p.account && p.account.status !== "pending" && <button style={btn} onClick={() => confirm(`Spielerkonto von ${p.firstName} trennen? Das Konto bleibt bestehen, sieht aber ${p.firstName}s Termine nicht mehr. Zustimmungen für die Eltern werden zurückgesetzt.`) &&
              act(() => api(`/players/${p.id}/account/unlink`, { method: "POST", body: {} }), "Spielerkonto getrennt.", p.id)}>Konto trennen</button>}
            {isAdmin && <button style={btn} onClick={() => act(() => download(`/players/${p.id}/export`, `auskunft-${p.firstName}-${p.lastName}.json`), undefined, p.id)}>Auskunft (JSON)</button>}
            {isAdmin && p.erasureRequestedAt && <button style={btn} onClick={() => confirm(`Löschantrag für ${p.firstName} ${p.lastName} ablehnen? Die Daten bleiben. Bitte sag der Familie selbst Bescheid, warum.`) &&
              act(() => api(`/players/${p.id}/erasure-request/decline`, { method: "POST", body: {} }), "Löschantrag abgelehnt.", p.id)}>Antrag ablehnen</button>}
            {isAdmin && <button style={btn} onClick={() => confirm(`${p.firstName} ${p.lastName} endgültig anonymisieren? Name, Kontakte zu Eltern, Ausfallmeldungen und künftige Zusagen werden gelöscht. Das lässt sich nicht rückgängig machen.`) &&
              act(() => api(`/players/${p.id}/anonymize`, { method: "POST", body: {} }), "Spieler anonymisiert.")}>Anonymisieren</button>}
          </div>
          {isAdmin && !p.account && p.canHaveAccount && (
            <form style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }} aria-label={`Spielerkonto für ${p.firstName} einladen`} onSubmit={(e) => {
              e.preventDefault();
              const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
              act(() => api("/admin/users", { method: "POST", body: { email, name: `${p.firstName} ${p.lastName}`, playerSelfId: p.id } }),
                `Einladung an ${email} verschickt.`, p.id);
            }}>
              <input style={{ ...field, width: "auto", flex: 1 }} name="email" type="email" required maxLength={200} placeholder={`E-Mail von ${p.firstName} (nicht der Eltern)`} aria-label={`E-Mail von ${p.firstName}`} />
              <button style={btn} type="submit">Spielerkonto einladen</button>
            </form>
          )}
          {msgAt === p.id && error && <p role="alert" style={{ color: "var(--c-error)", margin: "6px 0 0" }}>{error}</p>}
          {msgAt === p.id && info && <p role="status" style={{ margin: "6px 0 0" }}>{info}</p>}
        </div>
      ))}
    </Shell>
  );
}

function CsvImport({ seasonId, onDone }: { seasonId: string; onDone: (msg: string) => void }) {
  const [csv, setCsv] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<void>) => { setErr(""); try { await fn(); } catch (e: any) { setErr(e.message); } };
  return (
    <section style={{ ...card, display: "grid", gap: 8 }} aria-label="CSV-Import">
      <b>Spieler aus CSV importieren</b>
      <small>Spalten: vorname; nachname; geburtsdatum (TT.MM.JJJJ); team; eltern_email_1; eltern_email_2. In Excel als „CSV UTF-8“ speichern. Höchstens 500 Zeilen. Eltern bekommen eine Einladung.</small>
      <input type="file" accept=".csv,text/csv" aria-label="CSV-Datei wählen" style={field} onChange={async (e) => {
        const file = e.target.files?.[0];
        setPv(null);
        if (!file) return;
        if (file.size > 1024 * 1024) { setErr("Datei ist größer als 1 MB"); return; }
        const text = await file.text();
        setCsv(text);
        run(async () => setPv(await api<Preview>("/players/import/preview", { method: "POST", body: { seasonId, csv: text } })));
      }} />
      {err && <p role="alert" style={{ color: "var(--c-error)" }}>{err}</p>}
      {pv && (<>
        <p>{pv.counts.new} neu, {pv.counts.exists} schon vorhanden (werden übersprungen), {pv.counts.invites} Einladungen an Eltern.</p>
        {pv.errors.length > 0 && <ul style={{ color: "var(--c-error)" }}>{pv.errors.slice(0, 30).map((x, i) => <li key={i}>Zeile {x.line}: {x.message}</li>)}</ul>}
        {pv.ok && pv.counts.new > 0 && <button style={btn} onClick={() => run(async () => {
          const r = await api<{ created: number; invited: number }>("/players/import", { method: "POST", body: { seasonId, csv, hash: pv.hash } });
          setPv(null); setCsv("");
          onDone(`${r.created} Spieler importiert, ${r.invited} Einladungen verschickt.`);
        })}>Jetzt importieren</button>}
      </>)}
    </section>
  );
}
