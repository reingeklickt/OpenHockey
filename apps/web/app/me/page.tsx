"use client";
import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, CalendarX2, ChevronRight } from "lucide-react";
import { api, dateLabel, STATUS_DE, timeRange, toneOf, TYPE_DE, useMe } from "../../lib/api";
import { DateBlock, EmptyState, Loading, Notice, RsvpButtons, Shell, SrOnly, StatusPill, useToast, type RsvpStatus } from "../../lib/ui";
import s from "./me.module.css";
import { appLocale } from "../../lib/locale";

interface Ev {
  id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; note: string | null; status: string; subgroupName?: string | null;
  players: { playerId: string; firstName: string; status: string }[];
  /** M12: "group_task" = nur über einen Dienst einer eigenen Gruppe sichtbar. */
  access?: "team" | "group_task";
}

const SAVED: Record<RsvpStatus, string> = { yes: "Zusage gespeichert", maybe: "„Vielleicht“ gespeichert", no: "Absage gespeichert" };

export default function Home() {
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
      toast.show(`${p.firstName}: ${SAVED[status]}`, async () => {
        await (prev === "open" ? api(path, { method: "DELETE" }) : api(path, { method: "PUT", body: { status: prev } }));
        setStatus(ev.id, p.playerId, prev);
      }, `rsvp:${ev.id}:${p.playerId}`);
    } catch (e: any) { setStatus(ev.id, p.playerId, prev); setError(e.message); }
  }

  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const creatable = me?.teams.filter((t) => t.canCreateEvents) ?? [];
  const noClub = me && me.clubs.length === 0;
  return (
    <Shell title="Termine">
      {me && <p className={s.lead}>Hallo {me.user.name}.</p>}
      {creatable.length > 0 && (
        <p className={s.create}>
          {creatable.map((t) => <a key={t.id} href={`/teams/${t.id}/new`} className={s.createLink}><CalendarPlus size={18} aria-hidden />Neuer Termin {t.name}</a>)}
        </p>
      )}
      {noClub ? <Notice>Dein Konto gehört zu keinem Verein (mehr), darum siehst du keine Termine. Wenn das nicht stimmt, wende dich an deinen Verein.
        {me.user.deactivateAt && <> Dein Konto ist archiviert und wird am {new Date(me.user.deactivateAt).toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" })} gelöscht, wenn dich bis dahin kein Verein wieder aufnimmt. Unter <a href="/konto/daten">„Meine Daten“</a> kannst du vorher deine Daten herunterladen.</>}</Notice>
        : error && <Notice tone="error">{error}</Notice>}
      {missing.length > 0 && (
        <Notice tone="warning">Der Verein bittet um deine Einwilligung für {missing.join(" und ")}. <a href="/konto/daten">Unter „Meine Daten“ einwilligen</a></Notice>
      )}
      {!!me?.unreadAnnouncements && (
        <Notice tone="info">{me.unreadAnnouncements === 1 ? "Eine neue Mitteilung" : `${me.unreadAnnouncements} neue Mitteilungen`} für dich. <a href="/mitteilungen">Jetzt lesen</a></Notice>
      )}
      {!noClub && <h2 className={s.heading}>Als Nächstes</h2>}
      {noClub ? null : events === null ? (error ? null : <Loading />) : events.length === 0 ? (
        <EmptyState icon={CalendarX2} action={creatable[0] && <a href={`/teams/${creatable[0].id}/new`}>Termin anlegen</a>}>
          {creatable[0] ? "Keine kommenden Termine. Lege den nächsten Termin an, dann erscheint er hier." : "Keine kommenden Termine. Neue Termine erscheinen hier, sobald das Trainerteam sie anlegt."}
        </EmptyState>
      ) : (
        <div className={s.events}>
          {events.map((ev) => {
            const cancelled = ev.status === "cancelled";
            return (
              <section key={ev.id} className={s.event} data-cancelled={cancelled || undefined} aria-label={`${TYPE_DE[ev.type]} ${ev.teamName}, ${dateLabel(ev.startsAt, tz)}`}>
                <div className={s.head}>
                  <DateBlock iso={ev.startsAt} tz={tz} />
                  <div className={s.headText}>
                    <h3 className={s.title}>{TYPE_DE[ev.type]} {ev.teamName}{ev.subgroupName ? ` · ${ev.subgroupName}` : null}</h3>
                    <p className={s.meta}><SrOnly>{dateLabel(ev.startsAt, tz)}, </SrOnly><span className={s.time}>{timeRange(ev.startsAt, ev.endsAt, tz)}</span>, {ev.location}</p>
                    {ev.note && <p className={s.note}>{ev.note}</p>}
                  </div>
                  {cancelled && <StatusPill tone="error">Fällt aus</StatusPill>}
                </div>
                {!cancelled && ev.players.map((p) => (
                  <div key={p.playerId} className={s.player}>
                    <p className={s.playerLine}><span className={s.playerName}>{p.firstName}</span><SrOnly>: </SrOnly><StatusPill tone={toneOf(p.status)}>{STATUS_DE[p.status]}</StatusPill></p>
                    <RsvpButtons label={`Zusage für ${p.firstName}`} status={p.status} onAnswer={(st) => answer(ev, p, st)} />
                  </div>
                ))}
                <a href={`/events/${ev.id}`} className={s.details}>{ev.access === "group_task" ? "Details und Dienste" : "Details und Zusagen"}<ChevronRight size={18} aria-hidden /></a>
              </section>
            );
          })}
        </div>
      )}
      {me && <a href="/konto" className={s.account}><span><b>Mein Konto</b><span className={s.accountSub}>Benachrichtigungen, Kalender-Abo und deine Daten</span></span><ChevronRight size={18} aria-hidden /></a>}
    </Shell>
  );
}
