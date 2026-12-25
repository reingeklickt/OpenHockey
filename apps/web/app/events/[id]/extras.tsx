"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Car, Clock, HandHelping, Plus, Trash2 } from "lucide-react";
import { localToUtc } from "@openhockey/shared";
import { api, fmt } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, Notice, Section, SelectField, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import s from "./extras.module.css";
import { appLocale } from "../../../lib/locale";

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
  const tr = useTranslations("extras");
  const ta = useTranslations("allgemein");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<HelperList | null>(null);
  const loading = useSectionLoad();
  const [kid, setKid] = useState(kids[0]?.playerId ?? "");
  const [adding, setAdding] = useState(false);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const load = useCallback(async () => {
    try { setData(await api<HelperList>(`/events/${eventId}/helpers`)); }
    catch (e) { setData(null); loading.fail(e); }
  }, [eventId]);
  const { error, act } = useAct(load);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!kid && kids[0]) setKid(kids[0].playerId); }, [kids, kid]);
  // M12: Gruppen als Ziel eines Dienstes erst laden, wenn jemand einen Dienst anlegt.
  useEffect(() => {
    if (adding) api<{ groups: { id: string; name: string }[] }>(`/events/${eventId}/helper-groups`).then((r) => setGroups(r.groups)).catch(() => setGroups([]));
  }, [adding, eventId]);
  if (loading.error) return <SectionLoadError title={tr("dienste")} load={loading} retry={load} />;
  if (data === null) return null;
  // Vereinfachung 21.12. (U12): ohne Dienste sieht nur, wer welche anlegen darf, den leeren Bereich.
  if (data.tasks.length === 0 && !data.canManage) return null;
  const q = kid ? `?player=${kid}` : "";

  return (
    <Section title={tr("dienste")}>
      {error && <Notice tone="error">{error}</Notice>}
      {kids.length > 1 && data.canSignup && (
        <SelectField label={tr("eintragenFuer")} value={kid} onChange={(e) => setKid(e.target.value)}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}
        </SelectField>
      )}
      {data.tasks.length === 0 ? (
        <EmptyState icon={HandHelping}>{tr("keineDienste")}</EmptyState>
      ) : (
        <ul className={s.list}>
          {data.tasks.map((t) => (
            <li key={t.id} className={s.item}>
              <div className={s.itemHead}>
                <p className={s.itemTitle}>{tr.rich("belegt", { kind: t.kind, taken: t.taken, slots: t.slots, b: (c) => <b>{c}</b> })}</p>
                {t.open > 0 ? <StatusPill tone="warning">{tr("frei", { count: t.open })}</StatusPill> : <StatusPill tone="success">{tr("besetzt")}</StatusPill>}
              </div>
              {t.groupName && <p className={s.sub}>{tr("fuerGruppe", { name: t.groupName })}</p>}
              {t.note && <p className={s.sub}>{t.note}</p>}
              {t.helpers.length > 0 && <p className={s.sub}>{t.helpers.map((h) => h.offered ? tr("suchtErsatz", { name: h.name }) : h.name).join(", ")}</p>}
              <Actions>
                {t.canSignup && !cancelled && (t.signedUp
                  ? <>
                    <Button onPress={async () => {
                      if (await act(() => api(`/helpers/${t.id}/signup`, { method: "DELETE" })))
                        toast.show(tr("ausgetragen", { kind: t.kind }), async () => { await api(`/helpers/${t.id}/signup${q}`, { method: "PUT" }); await load(); });
                    }}>{tr("austragen")}</Button>
                    {t.offeredByMe
                      ? <Button onPress={() => act(() => api(`/helpers/${t.id}/offer`, { method: "DELETE" }))}>{tr("angebotZurueck")}</Button>
                      : <Button onPress={async () => {
                        if (await act(() => api(`/helpers/${t.id}/offer`, { method: "POST" })))
                          toast.show(tr("angeboten"), async () => { await api(`/helpers/${t.id}/offer`, { method: "DELETE" }); await load(); });
                      }}>{tr("abgeben")}</Button>}
                  </>
                  : <>
                    <Button variant={t.open === 0 ? "secondary" : "primary"} isDisabled={t.open === 0} onPress={async () => {
                      if (await act(() => api(`/helpers/${t.id}/signup${q}`, { method: "PUT" })))
                        toast.show(tr("eingetragen", { kind: t.kind }), async () => { await api(`/helpers/${t.id}/signup`, { method: "DELETE" }); await load(); });
                    }}>{t.open === 0 ? tr("voll") : tr("eintragen")}</Button>
                    {t.helpers.filter((h) => h.offered).map((h) => (
                      <Button key={h.userId} onPress={async () => {
                        if (await act(() => api(`/helpers/${t.id}/take?from=${encodeURIComponent(h.userId)}${kid ? `&player=${kid}` : ""}`, { method: "POST" })))
                          toast.show(tr("uebernommen", { kind: t.kind, name: h.name }));
                      }}>{tr("uebernehmen", { name: h.name })}</Button>
                    ))}
                  </>)}
                {data.canManage && (
                  <Button variant="plain" className={s.delete} onPress={async () => {
                    if (await confirm({ title: tr("loeschenFrage", { kind: t.kind }), message: tr("loeschenText"), confirm: ta("loeschen"), danger: true }))
                      await act(() => api(`/helpers/${t.id}`, { method: "DELETE" }));
                  }}><Trash2 size={18} aria-hidden />{ta("loeschen")}</Button>
                )}
              </Actions>
            </li>
          ))}
        </ul>
      )}
      {data.tasks.length > 0 && <WhoSees>{tr("werSieht")}{data.tasks.some((t) => t.groupName) && tr("werSiehtGruppe")}</WhoSees>}
      {data.canManage && !cancelled && !adding && (
        <div className={s.more}><Button onPress={() => setAdding(true)}><Plus size={18} aria-hidden />{tr("anlegenTitel")}</Button></div>
      )}
      {data.canManage && !cancelled && adding && (
        <Surface as="form" className={s.form} aria-label={tr("anlegenTitel")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(async () => { await api(`/events/${eventId}/helpers`, { method: "POST", body: { kind: f.get("kind"), slots: Number(f.get("slots")), note: String(f.get("note") || "") || undefined, groupId: String(f.get("group") || "") || null } }); setAdding(false); });
        }}>
          <h3>{tr("anlegenTitel")}</h3>
          <Field label={tr("art")} name="kind" required maxLength={60} hint={tr("artHinweis")} />
          <Field label={tr("plaetze")} name="slots" type="number" min={1} max={50} defaultValue={1} required />
          <Field label={tr("hinweisOptional")} name="note" maxLength={300} />
          {groups.length > 0 && (
            <SelectField label={tr("werTraegt")} name="group" defaultValue="" hint={tr("werTraegtHinweis")}>
              <option value="">{tr("alleImTeam")}</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{tr("gruppe", { name: g.name })}</option>)}
            </SelectField>
          )}
          <Actions><Button variant="primary" type="submit"><Plus size={18} aria-hidden />{tr("anlegen")}</Button><Button type="button" onPress={() => setAdding(false)}>{ta("abbrechen")}</Button></Actions>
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
  const tr = useTranslations("extras");
  const ta = useTranslations("allgemein");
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
  if (!data) return loadError ? <Section title={tr("fahrten")}><Notice tone="error">{loadError}</Notice></Section> : null;
  const name = (id: string) => kids.find((k) => k.playerId === id)?.firstName ?? "";

  return (
    <Section title={tr("fahrten")}>
      {error && <Notice tone="error">{error}</Notice>}
      {kids.length > 1 && (
        <SelectField label={tr("mitfahrenFuer")} value={kid} onChange={(e) => setKid(e.target.value)}>
          {kids.map((k) => <option key={k.playerId} value={k.playerId}>{k.firstName}</option>)}
        </SelectField>
      )}
      {data.carpools.length === 0 ? (
        <EmptyState icon={Car}>{data.canOffer && !cancelled ? tr("keineFahrtenAnbieten") : tr("keineFahrten")}</EmptyState>
      ) : (
        <ul className={s.list}>
          {data.carpools.map((c) => {
            const mine = c.riders.filter((r) => kids.some((k) => k.playerId === r.playerId));
            return (
              <li key={c.id} className={s.item}>
                <div className={s.itemHead}>
                  <p className={s.itemTitle}>{tr.rich("fahrt", { driver: c.driverName, place: c.departurePlace, time: fmt(c.departsAt, tz), b: (x) => <b>{x}</b> })}</p>
                  {c.free > 0 ? <StatusPill tone="success">{tr("platz", { count: c.free })}</StatusPill> : <StatusPill tone="neutral">{tr("voll")}</StatusPill>}
                </div>
                <p className={s.sub}>{tr("plaetzeFrei", { free: c.free, seats: c.seats })}</p>
                {c.note && <p className={s.sub}>{c.note}</p>}
                {c.riders.length > 0 && <p className={s.sub}>{tr("mit", { names: c.riders.map((r) => r.firstName).join(", ") })}</p>}
                <Actions>
                  {!cancelled && kid && !c.riders.some((r) => r.playerId === kid) && (
                    <Button variant={c.free === 0 ? "secondary" : "primary"} isDisabled={c.free === 0} onPress={async () => {
                      const k = kid;
                      if (await act(() => api(`/carpools/${c.id}/riders?player=${k}`, { method: "PUT" })))
                        toast.show(tr("faehrtMit", { name: name(k), driver: c.driverName }), async () => { await api(`/carpools/${c.id}/riders?player=${k}`, { method: "DELETE" }); await load(); });
                    }}>{c.free === 0 ? tr("voll") : tr("mitfahren")}</Button>
                  )}
                  {mine.map((r) => <Button key={r.playerId} onPress={async () => {
                    if (await act(() => api(`/carpools/${c.id}/riders?player=${r.playerId}`, { method: "DELETE" })))
                      toast.show(tr("abgemeldet", { name: r.firstName }), async () => { await api(`/carpools/${c.id}/riders?player=${r.playerId}`, { method: "PUT" }); await load(); });
                  }}>{tr("abmelden", { name: r.firstName })}</Button>)}
                  {(c.isDriver || canStaff) && (
                    <Button variant="plain" className={s.delete} onPress={async () => {
                      if (await confirm({ title: tr("fahrtLoeschenFrage"), message: tr("fahrtLoeschenText"), confirm: ta("loeschen"), danger: true }))
                        await act(() => api(`/carpools/${c.id}`, { method: "DELETE" }));
                    }}><Trash2 size={18} aria-hidden />{tr("fahrtLoeschen")}</Button>
                  )}
                </Actions>
              </li>
            );
          })}
        </ul>
      )}
      {data.carpools.length > 0 && <WhoSees>{tr("werSiehtFahrt")}</WhoSees>}
      {data.canOffer && !cancelled && !offering && (
        <div className={s.more}><Button onPress={() => setOffering(true)}><Car size={18} aria-hidden />{tr("anbietenTitel")}</Button></div>
      )}
      {data.canOffer && !cancelled && offering && (
        <Surface as="form" className={s.form} aria-label={tr("anbietenTitel")} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(async () => {
            await api(`/events/${eventId}/carpools`, { method: "POST", body: {
              seats: Number(f.get("seats")), departurePlace: f.get("place"), departsAt: localToUtc(String(f.get("departs")), tz).toISOString(), note: String(f.get("note") || "") || undefined,
            } });
            setOffering(false);
          });
        }}>
          <h3>{tr("anbietenTitel")}</h3>
          <Field label={tr("freiePlaetze")} name="seats" type="number" min={1} max={8} defaultValue={3} required />
          <Field label={tr("abfahrtsort")} name="place" required maxLength={200} />
          <Field label={tr("abfahrt")} name="departs" type="datetime-local" required />
          <Field label={tr("hinweisOptional")} name="note" maxLength={300} />
          <Actions><Button variant="primary" type="submit"><Car size={18} aria-hidden />{tr("anbieten")}</Button><Button type="button" onPress={() => setOffering(false)}>{ta("abbrechen")}</Button></Actions>
        </Surface>
      )}
    </Section>
  );
}

const deDate = (d: string) => new Intl.DateTimeFormat(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/**
 * Ausfallmeldung: nur ein Datum. Kein Freitext, damit keine Gesundheitsdaten ins System geraten.
 * `compact` zeigt nur den Stand (Trainer-Liste, eingeklappt).
 */
export function AvailabilityControl({ playerId, name, until, onChange, compact }: { playerId: string; name: string; until: string | null; onChange: () => void; compact?: boolean }) {
  const tr = useTranslations("extras");
  const ta = useTranslations("allgemein");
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
      {until && <p className={s.unavailable}><Clock size={16} aria-hidden />{tr("nichtVerfuegbarBis", { date: deDate(until) })}</p>}
      {!compact && (until
        ? <Button variant="plain" onPress={() => run(() => api(path, { method: "DELETE" }), tr("wiederVerfuegbarMeldung", { name }), () => api(path, { method: "PUT", body: { until } }))}>{tr("wiederVerfuegbar")}</Button>
        : !open && <Button variant="plain" onPress={() => setOpen(true)}>{tr("ausfallMelden")}</Button>)}
      {open && (
        <form className={s.availForm} onSubmit={(e) => {
          e.preventDefault();
          const d = String(new FormData(e.currentTarget).get("until"));
          run(() => api(path, { method: "PUT", body: { until: d } }), tr("ausfallGemeldet", { name }), () => api(path, { method: "DELETE" }));
        }}>
          <Field label={tr("bisCa")} name="until" type="date" required hint={tr("bisCaHinweis")} />
          <Actions><Button variant="primary" type="submit">{ta("speichern")}</Button><Button type="button" onPress={() => setOpen(false)}>{ta("abbrechen")}</Button></Actions>
        </form>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
