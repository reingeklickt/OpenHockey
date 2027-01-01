"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, download, type Me } from "./api";
import { Actions, Button, Field, LoadError, Notice, Section, StatusPill, Surface, useConfirm } from "./ui";
import { downloadCareer } from "./Career";
import { CareerImport } from "./CareerImport";
import { PasswordOnly } from "./OfficeLink";
import { useSectionLoad } from "./section-load";
import s from "./settings.module.css";

interface Consents { text: string | null; version: number; players: { playerId: string; firstName: string; consented: boolean; revokeOnly?: boolean }[] }

/** Meine Daten: Einwilligung, Auskunft (Export), Löschantrag für Kinder, eigenes Konto löschen. */
export function PrivacySettings({ me }: { me: Me }) {
  const t = useTranslations("datenschutz");
  const te = useTranslations("einwilligung");
  const confirm = useConfirm();
  const [consents, setConsents] = useState<Consents | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [del, setDel] = useState(false);
  const loading = useSectionLoad();
  const load = () => { if (me.activeClubId) api<Consents>("/me/consents").then(setConsents).catch(loading.fail); };
  useEffect(load, [me.activeClubId]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(""); setInfo("");
    try { await fn(); if (ok) setInfo(ok); load(); } catch (e: any) { setError(e.message); }
  };

  return (
    <Section title={t("meineDaten")}>
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}
      <PasswordOnly me={me} />
      {/* Mit dem Vereinskonto bleibt ohne Kinder und Einwilligung nichts übrig: dann keine leere Karte. */}
      {(!me.office || me.kids.length > 0 || loading.error || (consents?.text && consents.players.length > 0)) && <Surface>
        {loading.error && (
          <div className={s.part}>
            <h3>{t("einwilligung")}</h3>
            <LoadError onRetry={() => { loading.clear(); load(); }}>{loading.error}</LoadError>
          </div>
        )}
        {!loading.error && consents?.text && consents.players.length > 0 && (
          <div className={s.part}>
            <h3>{t("einwilligung")}</h3>
            <details className={s.details}><summary>{t("textDesVereinsLesen")}</summary><p>{consents.text}</p></details>
            {consents.players.map((p) => (
              <div key={p.playerId} className={s.consent}>
                <span>{p.firstName} <StatusPill tone={p.consented ? "success" : "warning"}>{p.consented ? t("eingewilligt") : t("nochNichtEingewilligt")}</StatusPill></span>
                {p.consented
                  ? <Button onPress={async () => {
                    if (await confirm({ title: t("einwilligungFuerWiderrufen", { firstName: p.firstName }), message: p.revokeOnly ? te("widerrufenVerein") : t("derVereinWirdDarueber"), confirm: t("widerrufen"), danger: true }))
                      await run(() => api(`/me/consents/${p.playerId}`, { method: "DELETE" }), t("einwilligungWiderrufen"));
                  }}>{t("widerrufen")}</Button>
                  : <Button variant="primary" onPress={() => run(() => api(`/me/consents/${p.playerId}`, { method: "POST", body: {} }), t("dankeEinwilligungGespeichert"))}>{t("einwilligen")}</Button>}
              </div>
            ))}
          </div>
        )}

        {(!me.office || me.kids.length > 0) && <div className={s.part}>
          <h3>{t("auskunft")}</h3>
          <p className={s.text}>{t("allesWasOpenhockeyUeber")}</p>
          <Actions>
            {!me.office && <Button onPress={() => run(() => download("/me/export", "openhockey-auskunft-konto.json"))}><Download size={18} aria-hidden />{t("meineKontodatenHerunterladen")}</Button>}
            {me.kids.map((k) => <Button key={k.id} onPress={() => run(() => download(`/players/${k.id}/export`, `openhockey-auskunft-${k.firstName}.json`))}><Download size={18} aria-hidden />{t("datenVon", { firstName: k.firstName })}</Button>)}
          </Actions>
        </div>}

        {me.kids.length > 0 && (
          <div className={s.part}>
            <h3>{t("karrieredatei")}</h3>
            <p className={s.text}>{t("karrieredateiHinweis")}</p>
            <Actions>
              {me.kids.map((k) => <Button key={k.id} onPress={() => run(() => downloadCareer(k.id, k.firstName))}><Download size={18} aria-hidden />{t("karriereVon", { firstName: k.firstName })}</Button>)}
            </Actions>
            <p className={`${s.text} ${s.gapTop}`}>{t("karriereEinlesenHinweis")}</p>
            {me.kids.map((k) => <CareerImport key={k.id} playerId={k.id} firstName={k.firstName} label={t("karriereEinlesen", { firstName: k.firstName })} />)}
          </div>
        )}

        {me.kids.length > 0 && (
          <div className={s.part}>
            <h3>{t("loeschungBeantragen")}</h3>
            <p className={s.text}>{t("derVereinPrueftDen")}</p>
            <Actions>
              {me.kids.map((k) => <Button key={k.id} onPress={async () => {
                if (!(await confirm({ title: t("loeschungFuerBeantragen", { firstName: k.firstName }), message: t("derVereinBekommtDen"), confirm: t("antragSenden") }))) return;
                await run(async () => {
                  const r = await api<{ alreadyRequested?: boolean }>(`/players/${k.id}/erasure-request`, { method: "POST", body: {} });
                  setInfo(r.alreadyRequested ? t("fuerLiegtDemVerein", { firstName: k.firstName }) : t("antragAnDenVerein"));
                });
              }}>{t("fuerBeantragen", { firstName: k.firstName })}</Button>)}
            </Actions>
          </div>
        )}

        {!me.office && <div className={s.part}>
          <h3>{t("kontoLoeschen")}</h3>
          {!del ? <Button variant="danger" onPress={() => setDel(true)}>{t("meinKontoLoeschen")}</Button> : (
            <form onSubmit={(e) => {
              e.preventDefault();
              const pw = String(new FormData(e.currentTarget).get("pw") ?? "");
              // Nicht über run(): das lädt danach neu und stößt mit der beendeten Sitzung auf 401 (#67). Direkt zur Anmeldung mit Hinweis.
              setError(""); setInfo("");
              api("/me/delete", { method: "POST", body: { password: pw } })
                .then(() => window.location.replace("/?konto=geloescht"), (err: any) => setError(err.message));
            }}>
              <p className={s.text}>{t("deinNameUndDeine")}</p>
              <Field label={t("passwortZurBestaetigung")} type="password" name="pw" autoComplete="current-password" required />
              <Actions>
                <Button variant="dangerSolid" type="submit">{t("endgueltigLoeschen")}</Button>
                <Button type="button" onPress={() => setDel(false)}>{t("abbrechen")}</Button>
              </Actions>
            </form>
          )}
        </div>}
      </Surface>}
    </Section>
  );
}
