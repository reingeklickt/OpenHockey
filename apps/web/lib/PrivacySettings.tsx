"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, download, type Me } from "./api";
import { Actions, Button, Field, Notice, Section, StatusPill, Surface, useConfirm } from "./ui";
import s from "./settings.module.css";

interface Consents { text: string | null; version: number; players: { playerId: string; firstName: string; consented: boolean }[] }

/** Meine Daten: Einwilligung, Auskunft (Export), Löschantrag für Kinder, eigenes Konto löschen. */
export function PrivacySettings({ me }: { me: Me }) {
  const confirm = useConfirm();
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
    <Section title="Meine Daten">
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}
      <Surface>
        {consents?.text && consents.players.length > 0 && (
          <div className={s.part}>
            <h3>Einwilligung</h3>
            <details className={s.details}><summary>Text des Vereins lesen</summary><p>{consents.text}</p></details>
            {consents.players.map((p) => (
              <div key={p.playerId} className={s.consent}>
                <span>{p.firstName} <StatusPill tone={p.consented ? "success" : "warning"}>{p.consented ? "eingewilligt" : "noch nicht eingewilligt"}</StatusPill></span>
                {p.consented
                  ? <Button onPress={async () => {
                    if (await confirm({ title: `Einwilligung für ${p.firstName} widerrufen?`, message: "Der Verein wird darüber informiert.", confirm: "Widerrufen", danger: true }))
                      await run(() => api(`/me/consents/${p.playerId}`, { method: "DELETE" }), "Einwilligung widerrufen.");
                  }}>Widerrufen</Button>
                  : <Button variant="primary" onPress={() => run(() => api(`/me/consents/${p.playerId}`, { method: "POST", body: {} }), "Danke, Einwilligung gespeichert.")}>Einwilligen</Button>}
              </div>
            ))}
          </div>
        )}

        <div className={s.part}>
          <h3>Auskunft</h3>
          <p className={s.text}>Alles, was OpenHockey über dich oder dein Kind speichert, als Datei.</p>
          <Actions>
            <Button onPress={() => run(() => download("/me/export", "openhockey-auskunft-konto.json"))}><Download size={18} aria-hidden />Meine Kontodaten herunterladen</Button>
            {me.kids.map((k) => <Button key={k.id} onPress={() => run(() => download(`/players/${k.id}/export`, `openhockey-auskunft-${k.firstName}.json`))}><Download size={18} aria-hidden />Daten von {k.firstName}</Button>)}
          </Actions>
        </div>

        {me.kids.length > 0 && (
          <div className={s.part}>
            <h3>Löschung beantragen</h3>
            <p className={s.text}>Der Verein prüft den Antrag (z. B. wegen der Mitgliedschaft) und löscht dann die Daten.</p>
            <Actions>
              {me.kids.map((k) => <Button key={k.id} onPress={async () => {
                if (!(await confirm({ title: `Löschung für ${k.firstName} beantragen?`, message: "Der Verein bekommt den Antrag per E-Mail und meldet sich bei dir.", confirm: "Antrag senden" }))) return;
                await run(async () => {
                  const r = await api<{ alreadyRequested?: boolean }>(`/players/${k.id}/erasure-request`, { method: "POST", body: {} });
                  setInfo(r.alreadyRequested ? `Für ${k.firstName} liegt dem Verein schon ein Antrag vor. Er meldet sich bei dir.` : "Antrag an den Verein geschickt.");
                });
              }}>Für {k.firstName} beantragen</Button>)}
            </Actions>
          </div>
        )}

        <div className={s.part}>
          <h3>Konto löschen</h3>
          {!del ? <Button variant="danger" onPress={() => setDel(true)}>Mein Konto löschen …</Button> : (
            <form onSubmit={(e) => {
              e.preventDefault();
              const pw = String(new FormData(e.currentTarget).get("pw") ?? "");
              // Nicht über run(): das lädt danach neu und stößt mit der beendeten Sitzung auf 401 (#67). Direkt zur Anmeldung mit Hinweis.
              setError(""); setInfo("");
              api("/me/delete", { method: "POST", body: { password: pw } })
                .then(() => window.location.replace("/?konto=geloescht"), (err: any) => setError(err.message));
            }}>
              <p className={s.text}>Dein Name und deine E-Mail werden entfernt, du kannst dich danach nicht mehr anmelden. Die Daten deiner Kinder bzw. deine Spielerdaten bleiben beim Verein. Das lässt sich nicht rückgängig machen.</p>
              <Field label="Passwort zur Bestätigung" type="password" name="pw" autoComplete="current-password" required />
              <Actions>
                <Button variant="dangerSolid" type="submit">Endgültig löschen</Button>
                <Button type="button" onPress={() => setDel(false)}>Abbrechen</Button>
              </Actions>
            </form>
          )}
        </div>
      </Surface>
    </Section>
  );
}
