"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, CalendarX2, ChevronRight } from "lucide-react";
import { api, dateLabel, timeRange, toneOf, useMe } from "../../lib/api";
import { DateBlock, EmptyState, Loading, Notice, RsvpButtons, Shell, SrOnly, StatusPill, useToast, type RsvpStatus } from "../../lib/ui";
import s from "./me.module.css";
import { appLocale } from "../../lib/locale";
import { STATUS_L, TYPE_L } from "../../lib/labels";

interface Ev {
  id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; note: string | null; status: string; subgroupName?: string | null;
  players: { playerId: string; firstName: string; status: string }[];
  /** M12: "group_task" = nur über einen Dienst einer eigenen Gruppe sichtbar. */
  access?: "team" | "group_task";
}


export default function Home() {
  const t = useTranslations("termine");
  const ta = useTranslations("allgemein");
  const me = useMe();
  const toast = useToast();
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<Ev[]>("/me/events").then(setEvents).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // Fehlende Einwilligung steht unter „Mein Konto“; hier nur ein Hinweis, damit sie nicht übersehen wird.
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    if (!me?.activeClubId) return;
    api<{ text: string | null; players: { firstName: string; consented: boolean }[] }>("/me/consents")
      .then((c) => setMissing(c.text ? c.players.filter((p) => !p.consented).map((p) => p.firstName) : [])).catch(() => {});
  }, [me?.activeClubId]);

  const setStatus = (eventId: string, playerId: string, status: string) =>
    setEvents((l) => l && l.map((e) => (e.id !== eventId ? e : { ...e, players: e.players.map((p) => (p.playerId === playerId ? { ...p, status } : p)) })));

  /** Ein Tipp speichert sofort; die Meldung bietet Rückgängig an (zurück zur vorherigen Antwort oder zu „Offen“). */
  async function answer(ev: Ev, p: Ev["players"][number], status: RsvpStatus) {
    const prev = p.status;
    setError("");
    setStatus(ev.id, p.playerId, status);
    const path = `/events/${ev.id}/rsvp?player=${p.playerId}`;
    try {
      await api(path, { method: "PUT", body: { status } });
      toast.show(t("gespeichert", { name: p.firstName, status }), async () => {
        await (prev === "open" ? api(path, { method: "DELETE" }) : api(path, { method: "PUT", body: { status: prev } }));
        setStatus(ev.id, p.playerId, prev);
      }, `rsvp:${ev.id}:${p.playerId}`);
    } catch (e: any) { setStatus(ev.id, p.playerId, prev); setError(e.message); }
  }

  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const creatable = me?.teams.filter((t) => t.canCreateEvents) ?? [];
  const noClub = me && me.clubs.length === 0;
  return (
    <Shell title={t("titel")}>
      {me && <p className={s.lead}>{t("hallo", { name: me.user.name })}</p>}
      {creatable.length > 0 && (
        <p className={s.create}>
          {creatable.map((x) => <a key={x.id} href={`/teams/${x.id}/new`} className={s.createLink}><CalendarPlus size={18} aria-hidden />{t("neuerTermin", { team: x.name })}</a>)}
        </p>
      )}
      {noClub ? <Notice>{ta("keinVereinTermine")}
        {me.user.deactivateAt && <> {t.rich("archiviert", { date: new Date(me.user.deactivateAt).toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" }), a: (c) => <a href="/konto/daten">{c}</a> })}</>}</Notice>
        : error && <Notice tone="error">{error}</Notice>}
      {missing.length > 0 && (
        <Notice tone="warning">{t("einwilligung", { names: missing.join(t("und")) })} <a href="/konto/daten">{t("einwilligen")}</a></Notice>
      )}
      {!!me?.unreadAnnouncements && (
        <Notice tone="info">{t("neueMitteilungen", { count: me.unreadAnnouncements })} <a href="/mitteilungen">{t("jetztLesen")}</a></Notice>
      )}
      {!noClub && <h2 className={s.heading}>{t("alsNaechstes")}</h2>}
      {noClub ? null : events === null ? (error ? null : <Loading />) : events.length === 0 ? (
        <EmptyState icon={CalendarX2} action={creatable[0] && <a href={`/teams/${creatable[0].id}/new`}>{t("anlegen")}</a>}>
          {creatable[0] ? t("leerStab") : t("leer")}
        </EmptyState>
      ) : (
        <div className={s.events}>
          {events.map((ev) => {
            const cancelled = ev.status === "cancelled";
            return (
              <section key={ev.id} className={s.event} data-cancelled={cancelled || undefined} aria-label={`${TYPE_L[ev.type]} ${ev.teamName}, ${dateLabel(ev.startsAt, tz)}`}>
                <div className={s.head}>
                  <DateBlock iso={ev.startsAt} tz={tz} />
                  <div className={s.headText}>
                    <h3 className={s.title}>{TYPE_L[ev.type]} {ev.teamName}{ev.subgroupName ? ` · ${ev.subgroupName}` : null}</h3>
                    <p className={s.meta}><SrOnly>{dateLabel(ev.startsAt, tz)}, </SrOnly><span className={s.time}>{timeRange(ev.startsAt, ev.endsAt, tz)}</span>, {ev.location}</p>
                    {ev.note && <p className={s.note}>{ev.note}</p>}
                  </div>
                  {cancelled && <StatusPill tone="error">{ta("faelltAus")}</StatusPill>}
                </div>
                {!cancelled && ev.players.map((p) => (
                  <div key={p.playerId} className={s.player}>
                    <p className={s.playerLine}><span className={s.playerName}>{p.firstName}</span><SrOnly>: </SrOnly><StatusPill tone={toneOf(p.status)}>{STATUS_L[p.status]}</StatusPill></p>
                    <RsvpButtons label={t("zusageFuer", { name: p.firstName })} status={p.status} onAnswer={(st) => answer(ev, p, st)} />
                  </div>
                ))}
                <a href={`/events/${ev.id}`} className={s.details}>{ev.access === "group_task" ? t("detailsDienste") : t("detailsZusagen")}<ChevronRight size={18} aria-hidden /></a>
              </section>
            );
          })}
        </div>
      )}
      {me && <a href="/konto" className={s.account}><span><b>{t("meinKonto")}</b><span className={s.accountSub}>{t("meinKontoSub")}</span></span><ChevronRight size={18} aria-hidden /></a>}
    </Shell>
  );
}
