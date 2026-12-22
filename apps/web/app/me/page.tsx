"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { CalendarX2, ChevronRight, Clock, ClipboardCheck, Megaphone, ShieldAlert } from "lucide-react";
import { NewEventButton } from "../../lib/shell/NewEvent";
import { api, ApiError, dateLabel, timeRange, useMe } from "../../lib/api";
import { discard, enqueue, flush, list as outboxList } from "../../lib/outbox";
import { dropQueuedRsvp, rsvpKey, rsvpScope } from "../../lib/rsvp-queue";
import { DateBlock, EmptyState, Loading, Notice, RsvpButtons, SelectField, Shell, SrOnly, StatusPill, useToast, type RsvpStatus } from "../../lib/ui";
import { dayKey, mondayOf, todayIn, weekOffset } from "../../lib/views";
import s from "./me.module.css";
import { appLocale } from "../../lib/locale";
import { STATUS_L, TYPE_L } from "../../lib/labels";

interface Player { playerId: string; firstName: string; status: string; self?: boolean }
interface Ev {
  id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; note: string | null; status: string; subgroupName?: string | null;
  players: Player[];
  /** M12: "group_task" = nur über einen Dienst einer eigenen Gruppe sichtbar. */
  access?: "team" | "group_task";
}
interface OpenSurvey { roundId: string; title: string; closesAt: string; players: { id: string; firstName: string; self: boolean; answered: boolean }[] }
interface Todo { key: string; href: string; icon: typeof ShieldAlert; tone: "warning" | "info"; label: string; sub: string }

/**
 * „Termine“ (Vereinfachung 21.12., Teil B, Vorschau „Eltern: Termine am Handy“): oben „Für dich zu tun“ (Einwilligung,
 * offene Fragebögen und Check-ins, neue Mitteilungen) als eine Liste statt einzelner Hinweiskästen, dann der nächste Termin
 * groß, dann die übrigen Termine nach Wochen. Je Kind eine Zeile mit dem Segmentschalter Ja, Vielleicht, Nein; ein Tipp
 * speichert, die Meldung bietet Rückgängig an. Ab zwei Kindern lässt sich die Liste auf ein Kind einschränken.
 */
export default function Home() {
  const t = useTranslations("termine");
  const ta = useTranslations("allgemein");
  const me = useMe();
  const toast = useToast();
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [error, setError] = useState("");
  const [kid, setKid] = useState<string | null>(null);
  // Plan-Design-Review D5: Zusagen ohne Netz gehen in die vorhandene Warteschlange und werden gesendet, sobald Netz da ist.
  // Je Termin und Spieler die wartende Antwort; `events` behält den Stand des Servers, damit nach einer Ablehnung wieder der echte dasteht.
  const [queued, setQueued] = useState<Map<string, string>>(new Map());
  const scope = rsvpScope(me);
  // D6: Nach „Nein“ der Hinweis auf eigene Dienste an dem Termin.
  const [duty, setDuty] = useState<{ eventId: string; playerId: string; kinds: string[] } | null>(null);
  const load = useCallback(() => api<Ev[]>("/me/events").then(setEvents).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // Fehlende Einwilligung steht unter „Mein Konto“; hier nur eine Zeile in „Für dich zu tun“, damit sie nicht übersehen wird.
  const [missing, setMissing] = useState<{ firstName: string; self?: boolean }[]>([]);
  const [surveys, setSurveys] = useState<OpenSurvey[]>([]);
  useEffect(() => {
    if (!me?.activeClubId) return;
    api<{ text: string | null; players: { firstName: string; self?: boolean; consented: boolean }[] }>("/me/consents")
      .then((c) => setMissing(c.text ? c.players.filter((p) => !p.consented) : [])).catch(() => {});
    if (me.modules.includes("surveys") || me.modules.includes("wellness") || me.modules.includes("load")) {
      api<{ items: OpenSurvey[] }>("/me/surveys").then((r) => setSurveys(r.items.filter((x) => x.players.some((p) => !p.answered)))).catch(() => {});
    }
  }, [me?.activeClubId, me?.modules]);

  const setStatus = (eventId: string, playerId: string, status: string) =>
    setEvents((l) => l && l.map((e) => (e.id !== eventId ? e : { ...e, players: e.players.map((p) => (p.playerId === playerId ? { ...p, status } : p)) })));

  const nameOf = (p: { firstName: string; self?: boolean }) => (p.self ? t("du") : p.firstName);
  /** Aufzählung nach „für“: „für dich und Anna“. */
  const names = (l: { firstName: string; self?: boolean }[]) => new Intl.ListFormat(appLocale(), { type: "conjunction" }).format(l.map((p) => (p.self ? t("dich") : p.firstName)));

  const sendQueued = useCallback(async () => {
    if (!scope) return;
    const r = await flush(scope).catch(() => null);
    const left = await outboxList(scope).catch(() => []);
    const failed = left.filter((x) => x.failed);
    for (const e of failed) await discard(scope, e.id).catch(() => {});
    if (failed.length) setError(t("nichtUebernommen", { grund: failed.at(-1)!.failed!.message }));
    for (const x of r?.sent ?? []) {
      const res = x.response as { eventId: string; playerId: string; status: string; duties?: string[]; superseded?: boolean };
      if (res.superseded) toast.show(t("neuereAntwort"), undefined, `rsvp:${x.id}`);
      setStatus(res.eventId, res.playerId, res.status);
      if (res.duties?.length) setDuty({ eventId: res.eventId, playerId: res.playerId, kinds: res.duties });
    }
    setQueued(new Map(left.filter((x) => !x.failed).map((x) => [x.id, (x.request.body as { status: string }).status])));
    if (r?.sent.length || failed.length) load();
  }, [load, scope, t, toast.show]);
  useEffect(() => {
    sendQueued();
    const again = () => { sendQueued(); };
    window.addEventListener("online", again);
    const timer = window.setInterval(again, 20_000);
    return () => { window.removeEventListener("online", again); window.clearInterval(timer); };
  }, [sendQueued]);

  /** Ein Tipp speichert sofort; die Meldung bietet Rückgängig an (zurück zur vorherigen Antwort oder zu „Offen“). */
  async function answer(ev: Ev, p: Player, status: RsvpStatus) {
    const prev = p.status;
    const since = Date.now();
    setError(""); setDuty(null);
    setStatus(ev.id, p.playerId, status);
    const path = `/events/${ev.id}/rsvp?player=${p.playerId}`;
    const key = rsvpKey(ev.id, p.playerId);
    setQueued((q) => { const n = new Map(q); n.delete(key); return n; });
    await dropQueuedRsvp(me, ev.id, p.playerId);
    try {
      const res = await api<{ duties?: string[] }>(path, { method: "PUT", body: { status } });
      if (status === "no" && res?.duties?.length) setDuty({ eventId: ev.id, playerId: p.playerId, kinds: res.duties });
      toast.show(t("gespeichert", { name: nameOf(p), status }), async () => {
        await (prev === "open" ? api(path, { method: "DELETE" }) : api(path, { method: "PUT", body: { status: prev } }));
        setStatus(ev.id, p.playerId, prev);
      }, `rsvp:${ev.id}:${p.playerId}`);
    } catch (e: any) {
      // Ohne Netz: in die Warteschlange, die Zeile zeigt „wird gesendet“ (PUT je Termin und Spieler ist idempotent).
      // Lässt sich nichts speichern (z. B. IndexedDB gesperrt), gilt die Antwort als nicht gegeben und die Meldung sagt es.
      setStatus(ev.id, p.playerId, prev);
      if (scope && e instanceof ApiError && e.status === 0 && await enqueue(scope, key, { method: "PUT", path, body: { status }, since }).then(() => true, () => false)) {
        setQueued((q) => new Map(q).set(key, status));
        // Gleicher Schlüssel: ersetzt die Meldung der vorigen Antwort samt ihrem veralteten „Rückgängig“.
        toast.show(t("ohneNetz"), undefined, `rsvp:${key}`);
        return;
      }
      setError(e.message);
    }
  }

  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const today = todayIn(tz);
  const creatable = me?.teams.filter((t) => t.canCreateEvents && !t.archived) ?? [];
  const noClub = me && me.clubs.length === 0;
  const dateFmt = (day: string) => new Intl.DateTimeFormat(appLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

  const todos: Todo[] = [];
  if (missing.length) {
    const onlySelf = missing.length === 1 && missing[0]!.self;
    todos.push({ key: "consent", href: "/konto/daten", icon: ShieldAlert, tone: "warning", label: onlySelf ? t("einwilligungDu") : t("einwilligung", { names: names(missing) }), sub: t("einwilligen") });
  }
  for (const sv of surveys) {
    const open = sv.players.filter((p) => !p.answered);
    todos.push({ key: sv.roundId, href: `/umfragen/runde/${sv.roundId}`, icon: ClipboardCheck, tone: "info", label: sv.title,
      sub: open.length === 1 && open[0]!.self ? t("offenBis", { date: dateFmt(dayKey(sv.closesAt, tz)) }) : t("fuerOffenBis", { names: names(open), date: dateFmt(dayKey(sv.closesAt, tz)) }) });
  }
  if (me?.unreadAnnouncements) todos.push({ key: "news", href: "/mitteilungen", icon: Megaphone, tone: "info", label: t("neueMitteilungen", { count: me.unreadAnnouncements }), sub: t("jetztLesen") });

  // Kinder für den Filter: alle, für die in der Liste Zusagen stehen.
  const kids = [...new Map((events ?? []).flatMap((e) => e.players).map((p) => [p.playerId, p])).values()];
  const shown = (events ?? []).map((e) => (kid ? { ...e, players: e.players.filter((p) => p.playerId === kid) } : e))
    .filter((e) => !kid || e.players.length > 0);
  const hero = shown.find((e) => e.status !== "cancelled");
  const rest = shown.filter((e) => e !== hero);
  const weeks = new Map<number, Ev[]>();
  for (const e of rest) {
    const w = weekOffset(dayKey(e.startsAt, tz), today);
    weeks.set(w, [...(weeks.get(w) ?? []), e]);
  }
  const weekTitle = (w: number, e: Ev) => (w <= 0 ? t("dieseWoche") : w === 1 ? t("naechsteWoche") : t("wocheAb", { date: dateFmt(mondayOf(dayKey(e.startsAt, tz))) }));
  const heroWhen = (e: Ev) => {
    const d = dayKey(e.startsAt, tz);
    if (d === today) return t("heuteKurz");
    if (d === todayIn(tz, new Date(Date.now() + 86_400_000))) return t("morgen");
    return dateFmt(d);
  };

  const title = (ev: Ev) => `${TYPE_L[ev.type]} ${ev.teamName}${ev.subgroupName ? `, ${ev.subgroupName}` : ""}`;
  const details = (ev: Ev) => (ev.access === "group_task" ? t("detailsDienste") : t("detailsZusagen"));
  const players = (ev: Ev) => ev.status !== "cancelled" && ev.players.map((p) => {
    const waiting = queued.get(rsvpKey(ev.id, p.playerId));
    const status = waiting ?? p.status;
    return <div key={p.playerId} className={s.player}>
      <span className={s.playerName} title={nameOf(p)}>{nameOf(p)}<SrOnly>: {STATUS_L[status]}</SrOnly></span>
      <RsvpButtons compact label={`${p.self ? t("deineZusage") : t("zusageFuer", { name: p.firstName })}, ${title(ev)}, ${dateFmt(dayKey(ev.startsAt, tz))}`} status={status} onAnswer={(st) => answer(ev, p, st)} />
      {waiting && <span className={s.pending} role="status"><Clock size={14} aria-hidden />{t("wirdGesendet")}</span>}
      {status === "no" && duty?.eventId === ev.id && duty.playerId === p.playerId && (
        <span className={s.duty} role="status">{t.rich("dienstHinweis", { kinds: new Intl.ListFormat(appLocale()).format(duty.kinds), a: (c) => <a href={`/events/${ev.id}`}>{c}</a> })}</span>
      )}
    </div>;
  });

  return (
    <Shell title={t("titel")}>
      {me && <p className={s.lead}>{t("hallo", { name: me.user.name })}</p>}
      <NewEventButton teams={creatable} />
      {noClub ? <Notice>{ta("keinVereinTermine")}
        {me.user.deactivateAt && <> {t.rich("archiviert", { date: new Date(me.user.deactivateAt).toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" }), a: (c) => <a href="/konto/daten">{c}</a> })}</>}</Notice>
        : error && <Notice tone="error">{error}</Notice>}

      {todos.length > 0 && (
        <div className={s.block}>
          <h2 className={s.blockTitle}>{t("zuTun")}</h2>
          <ul className={s.todos}>
            {todos.map(({ key, href, icon: Icon, tone, label, sub }) => (
              <li key={key}>
                <a href={href} className={s.todo}>
                  <span className={s.todoIcon} data-tone={tone}><Icon size={16} aria-hidden strokeWidth={2.2} /></span>
                  <span className={s.todoText}><span>{label}</span><span className={s.todoSub}>{sub}</span></span>
                  <ChevronRight size={18} aria-hidden className={s.chevron} />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {noClub ? null : events === null ? (error ? null : <Loading />) : events.length === 0 ? (
        <EmptyState icon={CalendarX2} action={creatable[0] && <a href={`/teams/${creatable[0].id}/new`}>{t("anlegen")}</a>}>
          {creatable[0] ? t("leerStab") : t("leer")}
        </EmptyState>
      ) : (
        <>
          {hero && (
            <section className={s.hero} aria-label={`${title(hero)}, ${dateLabel(hero.startsAt, tz)}`}>
              <p className={s.heroWhen}>{t("alsNaechstesAm", { when: heroWhen(hero) })}</p>
              <a href={`/events/${hero.id}`} className={s.heroLink}>
                <span className={s.heroTime}>{timeRange(hero.startsAt, hero.endsAt, tz).slice(0, 5)}</span>
                <span className={s.heroText}>
                  <span className={s.heroTitle}>{title(hero)}</span>
                  <span className={s.meta}><SrOnly>{dateLabel(hero.startsAt, tz)}, </SrOnly>{t("bis", { time: timeRange(hero.startsAt, hero.endsAt, tz).split(/[–-]/)[1]?.trim() ?? "" })}, {hero.location}<SrOnly>, {details(hero)}</SrOnly></span>
                </span>
                <ChevronRight size={18} aria-hidden className={s.chevron} />
              </a>
              {hero.note && <p className={s.note}>{hero.note}</p>}
              {players(hero)}
            </section>
          )}

          {/* Plan-Design-Review D11: ab vier Kindern eine Auswahlliste statt Knöpfen. */}
          {kids.length >= 4 && (
            <SelectField label={t("zeigenFuer")} value={kid ?? ""} onChange={(e) => setKid(e.target.value || null)}>
              <option value="">{t("alle")}</option>
              {kids.map((p) => <option key={p.playerId} value={p.playerId}>{nameOf(p)}</option>)}
            </SelectField>
          )}
          {kids.length >= 2 && kids.length < 4 && (
            <div className={s.kids} role="group" aria-label={t("zeigenFuer")}>
              {[{ playerId: null as string | null, label: t("alle") }, ...kids.map((p) => ({ playerId: p.playerId as string | null, label: nameOf(p) }))].map((k) => (
                <button key={k.playerId ?? "alle"} type="button" className={s.kid} aria-pressed={kid === k.playerId} onClick={() => setKid(k.playerId)}>{k.label}</button>
              ))}
            </div>
          )}

          {/* Wochen als einfache Gruppe mit Überschrift, keine eigene Region: jeder Termin ist schon eine. */}
          {[...weeks.entries()].map(([w, list]) => (
            <div key={w} className={s.block}>
              <h2 className={s.blockTitle}>{weekTitle(w, list[0]!)}</h2>
              <div className={s.events}>
                {list.map((ev) => {
                  const cancelled = ev.status === "cancelled";
                  return (
                    <section key={ev.id} className={s.event} data-cancelled={cancelled || undefined} aria-label={`${title(ev)}, ${dateLabel(ev.startsAt, tz)}`}>
                      <div className={s.head}>
                        <DateBlock iso={ev.startsAt} tz={tz} />
                        <a href={`/events/${ev.id}`} className={s.headText}>
                          <span className={s.title}>{title(ev)}</span>
                          <span className={s.meta}><SrOnly>{dateLabel(ev.startsAt, tz)}, </SrOnly><span className={s.time}>{timeRange(ev.startsAt, ev.endsAt, tz)}</span>, {ev.location}</span>
                          {ev.note && <span className={s.note}>{ev.note}</span>}
                          <SrOnly>{details(ev)}</SrOnly>
                        </a>
                        {cancelled && <StatusPill tone="error">{ta("faelltAus")}</StatusPill>}
                      </div>
                      {players(ev)}
                    </section>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}
      {me && <a href="/konto" className={s.account}><span><b>{t("meinKonto")}</b><span className={s.accountSub}>{t("meinKontoSub")}</span></span><ChevronRight size={18} aria-hidden /></a>}
    </Shell>
  );
}
