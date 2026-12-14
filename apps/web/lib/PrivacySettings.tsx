"use client";
import { useEffect, useState } from "react";
import { api, download, type Me } from "./api";
import { btn, card, field } from "./ui";

interface Consents { text: string | null; version: number; players: { playerId: string; firstName: string; consented: boolean }[] }

/** Meine Daten: Einwilligung, Auskunft (Export), Löschantrag für Kinder, eigenes Konto löschen. */
export function PrivacySettings({ me }: { me: Me }) {
  const [consents, setConsents] = useState<Consents | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [del, setDel] = useState(false);
  const load = () => { if (me.activeClubId) api<Consents>("/me/consents").then(setConsents).catch(() => {}); };
  useEffect(load, [me.activeClubId]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(""); setInfo("");
    try { await fn(); if (ok) setInfo(ok); load(); } catch (e: any) { setError(e.message); }
  };

  return (
    <section style={{ ...card, marginTop: 24 }} aria-label="Meine Daten">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Meine Daten</h2>
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {info && <p role="status">{info}</p>}

      {consents?.text && consents.players.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16 }}>Einwilligung</h3>
          <details><summary style={{ minHeight: 44, display: "flex", alignItems: "center" }}>Text des Vereins lesen</summary><p style={{ whiteSpace: "pre-wrap" }}>{consents.text}</p></details>
          {consents.players.map((p) => (
            <div key={p.playerId} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", minHeight: 44 }}>
              <span>{p.firstName}: {p.consented ? "eingewilligt" : "noch nicht eingewilligt"}</span>
              {p.consented
                ? <button style={btn} onClick={() => confirm(`Einwilligung für ${p.firstName} widerrufen? Der Verein wird informiert.`) && run(() => api(`/me/consents/${p.playerId}`, { method: "DELETE" }), "Einwilligung widerrufen.")}>Widerrufen</button>
                : <button style={btn} onClick={() => run(() => api(`/me/consents/${p.playerId}`, { method: "POST", body: {} }), "Danke, Einwilligung gespeichert.")}>Einwilligen</button>}
            </div>
          ))}
        </div>
      )}

      <h3 style={{ fontSize: 16 }}>Auskunft</h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btn} onClick={() => run(() => download("/me/export", "openhockey-auskunft-konto.json"))}>Meine Kontodaten herunterladen</button>
        {me.kids.map((k) => <button key={k.id} style={btn} onClick={() => run(() => download(`/players/${k.id}/export`, `openhockey-auskunft-${k.firstName}.json`))}>Daten von {k.firstName}</button>)}
      </div>

      {me.kids.length > 0 && (<>
        <h3 style={{ fontSize: 16 }}>Löschung beantragen</h3>
        <p style={{ fontSize: 14, marginTop: 0 }}>Der Verein prüft den Antrag (z. B. wegen der Mitgliedschaft) und löscht dann die Daten.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {me.kids.map((k) => <button key={k.id} style={btn} onClick={() => confirm(`Löschung der Daten von ${k.firstName} beim Verein beantragen?`) && run(async () => {
            const r = await api<{ alreadyRequested?: boolean }>(`/players/${k.id}/erasure-request`, { method: "POST", body: {} });
            setInfo(r.alreadyRequested ? `Für ${k.firstName} liegt dem Verein schon ein Antrag vor. Er meldet sich bei dir.` : "Antrag an den Verein geschickt.");
          })}>Für {k.firstName} beantragen</button>)}
        </div>
      </>)}

      <h3 style={{ fontSize: 16 }}>Konto löschen</h3>
      {!del ? <button style={btn} onClick={() => setDel(true)}>Mein Konto löschen …</button> : (
        <form style={{ display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const pw = String(new FormData(e.currentTarget).get("pw") ?? "");
          run(async () => { await api("/me/delete", { method: "POST", body: { password: pw } }); window.location.href = "/"; });
        }}>
          <p style={{ margin: 0 }}>Dein Name und deine E-Mail werden entfernt, du kannst dich danach nicht mehr anmelden. Die Daten deiner Kinder bzw. deine Spielerdaten bleiben beim Verein.</p>
          <input style={field} type="password" name="pw" autoComplete="current-password" placeholder="Passwort zur Bestätigung" required />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button style={btn} type="submit">Endgültig löschen</button>
            <button style={btn} type="button" onClick={() => setDel(false)}>Abbrechen</button>
          </div>
        </form>
      )}
    </section>
  );
}
