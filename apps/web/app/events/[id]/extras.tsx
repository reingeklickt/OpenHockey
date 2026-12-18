"use client";
import { useCallback, useEffect, useState } from "react";
import { Car, Clock, HandHelping, Plus, Trash2 } from "lucide-react";
import { localToUtc } from "@openhockey/shared";
import { api, fmt } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, Notice, Section, SelectField, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import s from "./extras.module.css";

interface Kid { playerId: string; firstName: string }

interface HelperList {
  canManage: boolean; canSignup: boolean;
  tasks: {
    id: string; kind: string; slots: number; note: string | null; taken: number; open: number; signedUp: boolean;
    offeredByMe: boolean; offered: number; helpers: { userId: string; name: string; offered: boolean }[];
    /** M12: Dienst einer Gruppe; nur deren Mitglieder (und der Trainerstab) tragen sich ein. */
    groupId: string | null; groupName: string | null; canSignup: boolean;
  }[];
}

/** Gemeinsame Ablauf-Hilfe: Fehler am Abschnitt zeigen, danach neu laden. Liefert true bei Erfolg (für die Rückgängig-Meldung). */
function useAct(load: () => Promise<unknown>) {
  const [error, setError] = useState("");
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; } };
  return { error, act };
}

/** Helferdienste: Eintragen für ein eigenes Kind, Trainerstab legt Dienste an. Tausch: abgeben ("sucht Ersatz") und übernehmen. */
export function Helpers({ eventId, kids, cancelled }: { eventId: string; kids: Kid[]; cancelled: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<HelperList | null | "none">(null);
  const [loadError, setLoadError] = useState("");
  const [kid, setKid] = useState(kids[0]?.playerId ?? "");
  const [adding, setAdding] = useState(false);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const load = useCallback(async () => {
    try { setData(await api<HelperList>(`/events/${eventId}/helpers`)); }
    catch (e: any) { if (e.status === 403) setData("none"); else setLoadError(e.message); }
  }, [eventId]);
  const { error, act } = useAct(load);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!kid && kids[0]) setKid(kids[0].playerId); }, [kids, kid]);
  // M12: Gruppen als Ziel eines Dienstes erst laden, wenn jemand einen Dienst anlegt.
  useEffect(() => {
    if (adding) api<{ groups: { id: string; name: string }[] }>(`/events/${eventId}/helper-groups`).then((r) => setGroups(r.groups)).catch(() => setGroups([]));
  }, [adding, eventId]);
  if (data === null || data === "none") return null;
  const q = kid ? `?player=${kid}` : "";

  return (
    <Section title="Helferdienste">
      {(error || loadError) && <Notice tone="error">{error || loadError}</Notice>}
      {kids.length > 1 && data.canSignup && (
        <SelectField label="Eintragen für" value={kid} onChange={(e) => setKid(e.target.value)}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}
        </SelectField>
      )}
      {data.tasks.length === 0 ? (
        <EmptyState icon={HandHelping}>{data.canManage && !cancelled ? "Noch keine Dienste angelegt." : "Noch keine Dienste angelegt."}</EmptyState>
      ) : (
        <ul className={s.list}>
          {data.tasks.map((t) => (
            <li key={t.id} className={s.item}>
              <div className={s.itemHead}>
                <p className={s.itemTitle}><b>{t.kind}</b>: {t.taken} von {t.slots} Plätzen belegt</p>
                {t.open > 0 ? <StatusPill tone="warning">{t.open === 1 ? "1 frei" : `${t.open} frei`}</StatusPill> : <StatusPill tone="success">Besetzt</StatusPill>}
              </div>
              {t.groupName && <p className={s.sub}>Dienst für die Gruppe {t.groupName}</p>}
              {t.note && <p className={s.sub}>{t.note}</p>}
              {t.helpers.length > 0 && <p className={s.sub}>{t.helpers.map((h) => h.offered ? `${h.name} (sucht Ersatz)` : h.name).join(", ")}</p>}
              <Actions>
                {t.canSignup && !cancelled && (t.signedUp
                  ? <>
                    <Button onPress={async () => {
                      if (await act(() => api(`/helpers/${t.id}/signup`, { method: "DELETE" })))
                        toast.show(`Aus „${t.kind}“ ausgetragen`, async () => { await api(`/helpers/${t.id}/signup${q}`, { method: "PUT" }); await load(); });
                    }}>Austragen</Button>
                    {t.offeredByMe
                      ? <Button onPress={() => act(() => api(`/helpers/${t.id}/offer`, { method: "DELETE" }))}>Angebot zurücknehmen</Button>
                      : <Button onPress={async () => {
                        if (await act(() => api(`/helpers/${t.id}/offer`, { method: "POST" })))
                          toast.show("Dienst zum Tausch angeboten. Du bleibst eingeteilt, bis jemand übernimmt.", async () => { await api(`/helpers/${t.id}/offer`, { method: "DELETE" }); await load(); });
                      }}>Abgeben</Button>}
                  </>
                  : <>
                    <Button variant={t.open === 0 ? "secondary" : "primary"} isDisabled={t.open === 0} onPress={async () => {
                      if (await act(() => api(`/helpers/${t.id}/signup${q}`, { method: "PUT" })))
                        toast.show(`Für „${t.kind}“ eingetragen`, async () => { await api(`/helpers/${t.id}/signup`, { method: "DELETE" }); await load(); });
                    }}>{t.open === 0 ? "Voll" : "Eintragen"}</Button>
                    {t.helpers.filter((h) => h.offered).map((h) => (
                      <Button key={h.userId} onPress={async () => {
                        if (await act(() => api(`/helpers/${t.id}/take?from=${encodeURIComponent(h.userId)}${kid ? `&player=${kid}` : ""}`, { method: "POST" })))
                          toast.show(`„${t.kind}“ von ${h.name} übernommen`);
                      }}>Übernehmen von {h.name}</Button>
                    ))}
                  </>)}
                {data.canManage && (
                  <Button variant="plain" className={s.delete} onPress={async () => {
                    if (await confirm({ title: `Dienst „${t.kind}“ löschen?`, message: "Der Dienst und alle Eintragungen werden entfernt.", confirm: "Löschen", danger: true }))
                      await act(() => api(`/helpers/${t.id}`, { method: "DELETE" }));
                  }}><Trash2 size={18} aria-hidden />Löschen</Button>
                )}
              </Actions>
            </li>
          ))}
        </ul>
      )}
      {data.tasks.length > 0 && <WhoSees>Wer sich einträgt, ist für alle sichtbar, die diesen Termin sehen.{data.tasks.some((t) => t.groupName) && " Dienste einer Gruppe sehen zusätzlich deren Mitglieder, ohne Zusagen und Fahrten."}</WhoSees>}
      {data.canManage && !cancelled && !adding && (
        <div className={s.more}><Button onPress={() => setAdding(true)}><Plus size={18} aria-hidden />Dienst anlegen</Button></div>
      )}
      {data.canManage && !cancelled && adding && (
        <Surface as="form" className={s.form} aria-label="Dienst anlegen" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(async () => { await api(`/events/${eventId}/helpers`, { method: "POST", body: { kind: f.get("kind"), slots: Number(f.get("slots")), note: String(f.get("note") || "") || undefined, groupId: String(f.get("group") || "") || null } }); setAdding(false); });
        }}>
          <h3>Dienst anlegen</h3>
          <Field label="Art" name="kind" required maxLength={60} hint="z. B. Zeitnahme, Strafbank, Kabine, Catering" />
          <Field label="Plätze" name="slots" type="number" min={1} max={50} defaultValue={1} required />
          <Field label="Hinweis (optional)" name="note" maxLength={300} />
          {groups.length > 0 && (
            <SelectField label="Wer trägt sich ein" name="group" defaultValue="" hint="Mit einer Gruppe (z. B. Kampfgericht) sehen nur deren Mitglieder den Dienst und tragen sich ein, auch aus anderen Teams.">
              <option value="">Alle im Team</option>
              {groups.map((g) => <option key={g.id} value={g.id}>Gruppe {g.name}</option>)}
            </SelectField>
          )}
          <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />Anlegen</Button><Button type="button" onPress={() => setAdding(false)}>Abbrechen</Button></Actions>
        </Surface>
      )}
    </Section>
  );
}

interface CarpoolList {
  canOffer: boolean;
  carpools: { id: string; driverName: string; isDriver: boolean; seats: number; free: number; departurePlace: string; departsAt: string; note: string | null; riders: Kid[] }[];
}

/** Fahrgemeinschaften: Fremde Kinder bleiben unsichtbar, die API liefert nur eigene bzw. (für Fahrer und Stab) alle Mitfahrer. */
export function Carpools({ eventId, kids, tz, canStaff, cancelled }: { eventId: string; kids: Kid[]; tz: string; canStaff: boolean; cancelled: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<CarpoolList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [kid, setKid] = useState(kids[0]?.playerId ?? "");
  const [offering, setOffering] = useState(false);
  const load = useCallback(() => api<CarpoolList>(`/events/${eventId}/carpools`).then(setData).catch((e) => setLoadError(e.message)), [eventId]);
  const { error, act } = useAct(load);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!kid && kids[0]) setKid(kids[0].playerId); }, [kids, kid]);
  if (!data) return loadError ? <Section title="Fahrgemeinschaften"><Notice tone="error">{loadError}</Notice></Section> : null;
  const name = (id: string) => kids.find((k) => k.playerId === id)?.firstName ?? "";

  return (
    <Section title="Fahrgemeinschaften">
      {error && <Notice tone="error">{error}</Notice>}
      {kids.length > 1 && (
        <SelectField label="Mitfahren für" value={kid} onChange={(e) => setKid(e.target.value)}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}
        </SelectField>
      )}
      {data.carpools.length === 0 ? (
        <EmptyState icon={Car}>{data.canOffer && !cancelled ? "Noch keine Fahrten angeboten. Hast du Plätze frei? Dann biete sie an." : "Noch keine Fahrten angeboten."}</EmptyState>
      ) : (
        <ul className={s.list}>
          {data.carpools.map((c) => {
            const mine = c.riders.filter((r) => kids.some((k) => k.playerId === r.playerId));
            return (
              <li key={c.id} className={s.item}>
                <div className={s.itemHead}>
                  <p className={s.itemTitle}><b>{c.driverName}</b>, ab {c.departurePlace}, {fmt(c.departsAt, tz)} Uhr</p>
                  {c.free > 0 ? <StatusPill tone="success">{c.free === 1 ? "1 Platz" : `${c.free} Plätze`}</StatusPill> : <StatusPill tone="neutral">Voll</StatusPill>}
                </div>
                <p className={s.sub}>{c.free} von {c.seats} Plätzen frei</p>
                {c.note && <p className={s.sub}>{c.note}</p>}
                {c.riders.length > 0 && <p className={s.sub}>Mit: {c.riders.map((r) => r.firstName).join(", ")}</p>}
                <Actions>
                  {!cancelled && kid && !c.riders.some((r) => r.playerId === kid) && (
                    <Button variant={c.free === 0 ? "secondary" : "primary"} isDisabled={c.free === 0} onPress={async () => {
                      const k = kid;
                      if (await act(() => api(`/carpools/${c.id}/riders?player=${k}`, { method: "PUT" })))
                        toast.show(`${name(k)} fährt bei ${c.driverName} mit`, async () => { await api(`/carpools/${c.id}/riders?player=${k}`, { method: "DELETE" }); await load(); });
                    }}>{c.free === 0 ? "Voll" : "Mitfahren"}</Button>
                  )}
                  {mine.map((r) => <Button key={r.playerId} onPress={async () => {
                    if (await act(() => api(`/carpools/${c.id}/riders?player=${r.playerId}`, { method: "DELETE" })))
                      toast.show(`${r.firstName} abgemeldet`, async () => { await api(`/carpools/${c.id}/riders?player=${r.playerId}`, { method: "PUT" }); await load(); });
                  }}>{r.firstName} abmelden</Button>)}
                  {(c.isDriver || canStaff) && (
                    <Button variant="plain" className={s.delete} onPress={async () => {
                      if (await confirm({ title: "Fahrt löschen?", message: "Die Fahrt verschwindet für alle. Das lässt sich nicht rückgängig machen.", confirm: "Löschen", danger: true }))
                        await act(() => api(`/carpools/${c.id}`, { method: "DELETE" }));
                    }}><Trash2 size={18} aria-hidden />Fahrt löschen</Button>
                  )}
                </Actions>
              </li>
            );
          })}
        </ul>
      )}
      {data.carpools.length > 0 && <WhoSees>Welche Kinder mitfahren, sehen nur Fahrer, Trainer und die eigenen Eltern.</WhoSees>}
      {data.canOffer && !cancelled && !offering && (
        <div className={s.more}><Button onPress={() => setOffering(true)}><Car size={18} aria-hidden />Plätze anbieten</Button></div>
      )}
      {data.canOffer && !cancelled && offering && (
        <Surface as="form" className={s.form} aria-label="Plätze anbieten" onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(async () => {
            await api(`/events/${eventId}/carpools`, { method: "POST", body: {
              seats: Number(f.get("seats")), departurePlace: f.get("place"), departsAt: localToUtc(String(f.get("departs")), tz).toISOString(), note: String(f.get("note") || "") || undefined,
            } });
            setOffering(false);
          });
        }}>
          <h3>Plätze anbieten</h3>
          <Field label="Freie Plätze" name="seats" type="number" min={1} max={8} defaultValue={3} required />
          <Field label="Abfahrtsort" name="place" required maxLength={200} />
          <Field label="Abfahrt" name="departs" type="datetime-local" required />
          <Field label="Hinweis (optional)" name="note" maxLength={300} />
          <Actions><Button variant="primary" type="submit"><Car size={18} aria-hidden />Anbieten</Button><Button type="button" onPress={() => setOffering(false)}>Abbrechen</Button></Actions>
        </Surface>
      )}
    </Section>
  );
}

const deDate = (d: string) => d.split("-").reverse().join(".");

/**
 * Ausfallmeldung: nur ein Datum. Kein Freitext, damit keine Gesundheitsdaten ins System geraten.
 * `compact` zeigt nur den Stand (Trainer-Liste, eingeklappt).
 */
export function AvailabilityControl({ playerId, name, until, onChange, compact }: { playerId: string; name: string; until: string | null; onChange: () => void; compact?: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const path = `/players/${playerId}/availability`;
  async function run(fn: () => Promise<unknown>, msg: string, undo: () => Promise<unknown>) {
    setError("");
    try { await fn(); setOpen(false); onChange(); toast.show(msg, async () => { await undo(); onChange(); }, `avail:${playerId}`); }
    catch (e: any) { setError(e.message); }
  }
  return (
    <div className={s.avail}>
      {until && <p className={s.unavailable}><Clock size={16} aria-hidden />nicht verfügbar bis ca. {deDate(until)}</p>}
      {!compact && (until
        ? <Button variant="plain" onPress={() => run(() => api(path, { method: "DELETE" }), `${name} ist wieder verfügbar`, () => api(path, { method: "PUT", body: { until } }))}>Wieder verfügbar</Button>
        : !open && <Button variant="plain" onPress={() => setOpen(true)}>Ausfall melden</Button>)}
      {open && (
        <form className={s.availForm} onSubmit={(e) => {
          e.preventDefault();
          const d = String(new FormData(e.currentTarget).get("until"));
          run(() => api(path, { method: "PUT", body: { until: d } }), `Ausfall für ${name} gemeldet`, () => api(path, { method: "DELETE" }));
        }}>
          <Field label="Nicht verfügbar bis ca." name="until" type="date" required hint="Nur ein ungefähres Datum, ohne Grund." />
          <Actions><Button variant="primary" type="submit">Speichern</Button><Button type="button" onPress={() => setOpen(false)}>Abbrechen</Button></Actions>
        </form>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
