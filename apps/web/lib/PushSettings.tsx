"use client";
import { useEffect, useState } from "react";
import { api, type Me } from "./api";
import { disableOnThisDevice, enableOnThisDevice, pushState, type PushState } from "./push";
import { btn, btnOn, card } from "./ui";

interface Device { id: string; deviceLabel: string; createdAt: string; lastSuccessAt: string | null }

/** Einstellungen für Benachrichtigungen: E-Mail (verlässlicher Kanal) und Push (Zusatz, je Gerät). */
export function NotificationSettings({ me }: { me: Me }) {
  const [state, setState] = useState<PushState>({ kind: "loading" });
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    pushState().then(setState).catch(() => setState({ kind: "hidden" }));
    api<Device[]>("/push-subscriptions").then(setDevices).catch(() => {});
  };
  useEffect(refresh, []);

  const set = async (patch: { notifyEmail?: boolean; notifyPush?: boolean; notifyReminders?: boolean }) => { await api("/me/settings", { method: "PATCH", body: patch }); location.reload(); };
  const run = async (fn: () => Promise<void>) => {
    setError(""); setBusy(true);
    try { await fn(); refresh(); } catch (e: any) { setError(e?.message ?? "Das hat nicht geklappt."); } finally { setBusy(false); }
  };

  return (
    <section style={{ ...card, marginTop: 24 }} aria-label="Benachrichtigungen">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Benachrichtigungen</h2>
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <input style={{ width: 24, height: 24 }} type="checkbox" checked={me.user.notifyEmail} onChange={(e) => set({ notifyEmail: e.target.checked })} />
        E-Mails bei neuen und geänderten Terminen
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <input style={{ width: 24, height: 24 }} type="checkbox" checked={me.user.notifyReminders} onChange={(e) => set({ notifyReminders: e.target.checked })} />
        Erinnerungen (fehlende Zusage, eigener Helferdienst)
      </label>
      {state.kind !== "hidden" && state.kind !== "loading" && (
        <div style={{ marginTop: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
            <input style={{ width: 24, height: 24 }} type="checkbox" checked={me.user.notifyPush} onChange={(e) => set({ notifyPush: e.target.checked })} />
            Push-Meldungen (gilt für alle meine Geräte)
          </label>
          {state.kind === "ios-install" && (
            <p style={{ fontSize: 14 }}>Auf dem iPhone geht Push nur mit installierter App: in Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“, die App von dort öffnen und hier den Knopf drücken.</p>
          )}
          {state.kind === "denied" && <p style={{ fontSize: 14 }}>Push ist in den Browser-Einstellungen für diese Seite blockiert. Dort erlauben, dann Seite neu laden.</p>}
          {(state.kind === "off" || state.kind === "on") && (
            <p style={{ margin: "4px 0" }}>
              {state.kind === "off" && <>Push auf diesem Gerät ist aus. </>}
              <button style={state.kind === "off" ? btnOn : btn} disabled={busy}
                onClick={() => run(state.kind === "off" ? enableOnThisDevice : disableOnThisDevice)}>
                {state.kind === "off" ? "Push auf diesem Gerät einschalten" : "Push auf diesem Gerät ausschalten"}
              </button>
              {state.kind === "on" && <span style={{ marginLeft: 8 }}>An auf diesem Gerät.</span>}
            </p>
          )}
          {devices.length > 0 && <p style={{ fontSize: 14, margin: "4px 0" }}>Geräte mit Push: {devices.map((d) => d.deviceLabel || "Gerät").join(", ")}</p>}
          <p style={{ fontSize: 13, color: "var(--c-muted)", margin: "4px 0" }}>Push ist ein Zusatz. Die E-Mail bleibt der verlässliche Weg, deshalb bitte nicht ganz abschalten.</p>
          {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
        </div>
      )}
    </section>
  );
}
