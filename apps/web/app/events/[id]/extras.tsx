"use client";
import { useCallback, useEffect, useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, fmt } from "../../../lib/api";
import { btn, card, field } from "../../../lib/ui";

interface Kid { playerId: string; firstName: string }

interface HelperList {
  canManage: boolean; canSignup: boolean;
  tasks: {
    id: string; kind: string; slots: number; note: string | null; taken: number; open: number; signedUp: boolean;
    offeredByMe: boolean; offered: number; helpers: { userId: string; name: string; offered: boolean }[];
  }[];
}

/** Helferdienste: Eintragen für ein eigenes Kind, Trainerstab legt Dienste an. Tausch: abgeben ("sucht Ersatz") und übernehmen. */
export function Helpers({ eventId, kids, cancelled }: { eventId: string; kids: Kid[]; cancelled: boolean }) {
  const [data, setData] = useState<HelperList | null | "none">(null);
  const [error, setError] = useState("");
  const [kid, setKid] = useState(kids[0]?.playerId ?? "");
  const load = useCallback(async () => {
    try { setData(await api<HelperList>(`/events/${eventId}/helpers`)); }
    catch (e: any) { if (e.status === 403) setData("none"); else setError(e.message); }
  }, [eventId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!kid && kids[0]) setKid(kids[0].playerId); }, [kids, kid]);
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };
  if (data === null || data === "none") return null;
  return (
    <section>
      <h2>Helferdienste</h2>
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {data.tasks.length === 0 && <p>Noch keine Dienste angelegt.</p>}
      {kids.length > 1 && data.canSignup && (
        <label>Eintragen für <select value={kid} onChange={(e) => setKid(e.target.value)} style={{ minHeight: 44, fontSize: 16 }}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}</select></label>
      )}
      {data.tasks.map((t) => (
        <div key={t.id} style={card}>
          <b>{t.kind}</b> · {t.taken} von {t.slots} Plätzen belegt{t.note && <div style={{ fontSize: 14 }}>{t.note}</div>}
          {t.helpers.length > 0 && <div style={{ fontSize: 14 }}>{t.helpers.map((h) => h.offered ? `${h.name} (sucht Ersatz)` : h.name).join(", ")}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
            {data.canSignup && !cancelled && (t.signedUp
              ? <>
                <button style={btn} onClick={() => act(() => api(`/helpers/${t.id}/signup`, { method: "DELETE" }))}>Austragen</button>
                {t.offeredByMe
                  ? <button style={btn} onClick={() => act(() => api(`/helpers/${t.id}/offer`, { method: "DELETE" }))}>Angebot zurücknehmen</button>
                  : <button style={btn} title="Du bleibst eingeteilt, bis jemand übernimmt" onClick={() => act(() => api(`/helpers/${t.id}/offer`, { method: "POST" }))}>Abgeben</button>}
              </>
              : <>
                <button style={btn} disabled={t.open === 0} onClick={() => act(() => api(`/helpers/${t.id}/signup${kid ? `?player=${kid}` : ""}`, { method: "PUT" }))}>
                  {t.open === 0 ? "Voll" : "Eintragen"}</button>
                {t.helpers.filter((h) => h.offered).map((h) => (
                  <button key={h.userId} style={btn} onClick={() => act(() => api(`/helpers/${t.id}/take?from=${encodeURIComponent(h.userId)}${kid ? `&player=${kid}` : ""}`, { method: "POST" }))}>
                    Übernehmen von {h.name}</button>
                ))}
              </>)}
            {data.canManage && <button style={btn} onClick={() => confirm("Dienst löschen?") && act(() => api(`/helpers/${t.id}`, { method: "DELETE" }))}>Löschen</button>}
          </div>
        </div>
      ))}
      {data.canManage && !cancelled && (
        <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget); const form = e.currentTarget;
          act(async () => { await api(`/events/${eventId}/helpers`, { method: "POST", body: { kind: f.get("kind"), slots: Number(f.get("slots")), note: String(f.get("note") || "") || undefined } }); form.reset(); });
        }}>
          <b>Dienst anlegen</b>
          <label>Art <input style={field} name="kind" required maxLength={60} placeholder="Zeitnahme, Strafbank, Kabine, Catering" /></label>
          <label>Plätze <input style={field} name="slots" type="number" min={1} max={50} defaultValue={1} required /></label>
          <label>Hinweis <input style={field} name="note" maxLength={300} /></label>
          <button style={btn} type="submit">Anlegen</button>
        </form>
      )}
    </section>
  );
}

interface CarpoolList {
  canOffer: boolean;
  carpools: { id: string; driverName: string; isDriver: boolean; seats: number; free: number; departurePlace: string; departsAt: string; note: string | null; riders: Kid[] }[];
}

/** Fahrgemeinschaften: Fremde Kinder bleiben unsichtbar, die API liefert nur eigene bzw. (für Fahrer und Stab) alle Mitfahrer. */
export function Carpools({ eventId, kids, tz, canStaff, cancelled }: { eventId: string; kids: Kid[]; tz: string; canStaff: boolean; cancelled: boolean }) {
  const [data, setData] = useState<CarpoolList | null>(null);
  const [error, setError] = useState("");
  const [kid, setKid] = useState(kids[0]?.playerId ?? "");
  const load = useCallback(() => api<CarpoolList>(`/events/${eventId}/carpools`).then(setData).catch((e) => setError(e.message)), [eventId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!kid && kids[0]) setKid(kids[0].playerId); }, [kids, kid]);
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };
  if (!data) return null;
  return (
    <section>
      <h2>Fahrgemeinschaften</h2>
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {data.carpools.length === 0 && <p>Noch keine Fahrten angeboten.</p>}
      {kids.length > 1 && (
        <label>Mitfahren für <select value={kid} onChange={(e) => setKid(e.target.value)} style={{ minHeight: 44, fontSize: 16 }}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}</select></label>
      )}
      {data.carpools.map((c) => {
        const mine = c.riders.filter((r) => kids.some((k) => k.playerId === r.playerId));
        return (
          <div key={c.id} style={card}>
            <b>{c.driverName}</b> · ab {c.departurePlace}, {fmt(c.departsAt, tz)} Uhr<br />
            {c.free} von {c.seats} Plätzen frei{c.note && <> · {c.note}</>}
            {c.riders.length > 0 && <div style={{ fontSize: 14 }}>Mit: {c.riders.map((r) => r.firstName).join(", ")}</div>}
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              {!cancelled && kid && !c.riders.some((r) => r.playerId === kid) && (
                <button style={btn} disabled={c.free === 0} onClick={() => act(() => api(`/carpools/${c.id}/riders?player=${kid}`, { method: "PUT" }))}>{c.free === 0 ? "Voll" : "Mitfahren"}</button>
              )}
              {mine.map((r) => <button key={r.playerId} style={btn} onClick={() => act(() => api(`/carpools/${c.id}/riders?player=${r.playerId}`, { method: "DELETE" }))}>{r.firstName} abmelden</button>)}
              {(c.isDriver || canStaff) && <button style={btn} onClick={() => confirm("Fahrt löschen?") && act(() => api(`/carpools/${c.id}`, { method: "DELETE" }))}>Fahrt löschen</button>}
            </div>
          </div>
        );
      })}
      {data.canOffer && !cancelled && (
        <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget); const form = e.currentTarget;
          act(async () => {
            await api(`/events/${eventId}/carpools`, { method: "POST", body: {
              seats: Number(f.get("seats")), departurePlace: f.get("place"), departsAt: localToUtc(String(f.get("departs")), tz).toISOString(), note: String(f.get("note") || "") || undefined,
            } });
            form.reset();
          });
        }}>
          <b>Plätze anbieten</b>
          <label>Freie Plätze <input style={field} name="seats" type="number" min={1} max={8} defaultValue={3} required /></label>
          <label>Abfahrtsort <input style={field} name="place" required maxLength={200} /></label>
          <label>Abfahrt <input style={field} name="departs" type="datetime-local" required /></label>
          <label>Hinweis <input style={field} name="note" maxLength={300} /></label>
          <button style={btn} type="submit">Anbieten</button>
        </form>
      )}
    </section>
  );
}

/** Ausfallmeldung: nur ein Datum. Kein Freitext, damit keine Gesundheitsdaten ins System geraten. */
export function AvailabilityControl({ playerId, until, onChange }: { playerId: string; until: string | null; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<unknown>) { setError(""); try { await fn(); setOpen(false); onChange(); } catch (e: any) { setError(e.message); } }
  return (
    <span style={{ marginLeft: 8 }}>
      {until && <span style={{ color: "var(--c-warning)" }}>nicht verfügbar bis ca. {until.split("-").reverse().join(".")} </span>}
      {until
        ? <button style={btn} onClick={() => run(() => api(`/players/${playerId}/availability`, { method: "DELETE" }))}>Wieder verfügbar</button>
        : !open && <button style={btn} onClick={() => setOpen(true)}>Ausfall melden</button>}
      {open && (
        <form style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 6, maxWidth: "100%" }} onSubmit={(e) => { e.preventDefault(); const d = String(new FormData(e.currentTarget).get("until")); run(() => api(`/players/${playerId}/availability`, { method: "PUT", body: { until: d } })); }}>
          <label style={{ flex: "1 1 100%" }}>nicht verfügbar bis ca. <input name="until" type="date" required style={{ minHeight: 44, fontSize: 16 }} /></label>
          <button style={btn} type="submit">Speichern</button>
          <button style={btn} type="button" onClick={() => setOpen(false)}>Abbrechen</button>
        </form>
      )}
      {error && <span role="alert" style={{ color: "var(--c-error)" }}> {error}</span>}
    </span>
  );
}
