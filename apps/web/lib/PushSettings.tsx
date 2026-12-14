"use client";
import { useEffect, useState } from "react";
import { api, type Me } from "./api";
import { disableOnThisDevice, enableOnThisDevice, pushState, type PushState } from "./push";
import { Button, Notice, Section, Toggle } from "./ui";
import s from "./settings.module.css";

interface Device { id: string; deviceLabel: string; createdAt: string; lastSuccessAt: string | null }
type Flags = Pick<Me["user"], "notifyEmail" | "notifyPush" | "notifyReminders">;

/** Einstellungen für Benachrichtigungen: E-Mail (verlässlicher Kanal) und Push (Zusatz, je Gerät). */
export function NotificationSettings({ me }: { me: Me }) {
  const [state, setState] = useState<PushState>({ kind: "loading" });
  const [devices, setDevices] = useState<Device[]>([]);
  const [flags, setFlags] = useState<Flags>({ notifyEmail: me.user.notifyEmail, notifyPush: me.user.notifyPush, notifyReminders: me.user.notifyReminders });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    pushState().then(setState).catch(() => setState({ kind: "hidden" }));
    api<Device[]>("/push-subscriptions").then(setDevices).catch(() => {});
  };
  useEffect(refresh, []);

  /** Schalter zeigt sofort den neuen Stand; klappt das Speichern nicht, springt er zurück und sagt warum. */
  const set = async (patch: Partial<Flags>) => {
    const before = flags;
    setError(""); setFlags({ ...flags, ...patch });
    try { await api("/me/settings", { method: "PATCH", body: patch }); refresh(); }
    catch (e: any) { setFlags(before); setError(e?.message ?? "Das hat nicht geklappt."); }
  };
  const run = async (fn: () => Promise<void>) => {
    setError(""); setBusy(true);
    try { await fn(); refresh(); } catch (e: any) { setError(e?.message ?? "Das hat nicht geklappt."); } finally { setBusy(false); }
  };
  const showPush = state.kind !== "hidden" && state.kind !== "loading";

  return (
    <Section title="Benachrichtigungen">
      {error && <Notice tone="error">{error}</Notice>}
      <div className={s.list}>
        <Toggle label="E-Mails bei neuen und geänderten Terminen" checked={flags.notifyEmail} onChange={(v) => set({ notifyEmail: v })} />
        <Toggle label="Erinnerungen (fehlende Zusage, eigener Helferdienst)" checked={flags.notifyReminders} onChange={(v) => set({ notifyReminders: v })} />
        {showPush && <Toggle label="Push-Meldungen (gilt für alle meine Geräte)" checked={flags.notifyPush} onChange={(v) => set({ notifyPush: v })} />}
      </div>
      {showPush && (
        <div className={s.after}>
          {state.kind === "ios-install" && (
            <p className={s.hint}>Auf dem iPhone geht Push nur mit installierter App: in Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“, die App von dort öffnen und hier den Knopf drücken.</p>
          )}
          {state.kind === "denied" && <p className={s.hint}>Push ist in den Browser-Einstellungen für diese Seite blockiert. Dort erlauben, dann Seite neu laden.</p>}
          {(state.kind === "off" || state.kind === "on") && (
            <div className={s.row}>
              <span>{state.kind === "off" ? "Push auf diesem Gerät ist aus." : "Push ist auf diesem Gerät an."}</span>
              <Button variant={state.kind === "off" ? "primary" : "secondary"} isDisabled={busy}
                onPress={() => run(state.kind === "off" ? enableOnThisDevice : disableOnThisDevice)}>
                {state.kind === "off" ? "Push auf diesem Gerät einschalten" : "Push auf diesem Gerät ausschalten"}
              </Button>
            </div>
          )}
          {devices.length > 0 && <p className={s.hint}>Geräte mit Push: {devices.map((d) => d.deviceLabel || "Gerät").join(", ")}</p>}
          <p className={s.hint}>Push ist ein Zusatz. Die E-Mail bleibt der verlässliche Weg, deshalb bitte nicht ganz abschalten.</p>
        </div>
      )}
    </Section>
  );
}
