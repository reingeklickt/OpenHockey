"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Trash2 } from "lucide-react";
import { api, fmt, useMe } from "../../../lib/api";
import { Actions, Button, Loading, Notice, Section, Shell, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { splitLinks } from "../../../lib/links";
import m from "../mitteilungen.module.css";
import { serverText } from "../../../lib/locale";

interface Voter { key: string; label: string; self?: boolean; firstName?: string | null; voted: boolean; optionIds: string[] | null; canChange: boolean }
interface Poll {
  question: string; multi: boolean; anonymous: boolean; closesAt: string | null; closed: boolean; ballots: number; showResults: boolean;
  resultsHiddenUntil: number | null; options: { id: string; label: string; count: number | null; names: string[] | null }[]; voters: Voter[];
}
interface Detail {
  id: string; title: string; body: string; createdAt: string; authorName: string | null; mine: boolean; targetLabel: string;
  canWithdraw: boolean; reads: { read: number; total: number } | null; poll: Poll | null;
}
interface Readers { read: { userId: string; name: string }[]; unread: { userId: string; name: string }[] }

/** M12: eine Mitteilung. Öffnen gilt als gelesen. Abstimmen je Spieler (Team) oder für sich selbst. */
export default function Mitteilung() {
  const t = useTranslations("mitteilungen.detail");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [readers, setReaders] = useState<Readers | null>(null);

  const load = useCallback(async () => {
    try { setD(await api<Detail>(`/announcements/${id}`)); setError(""); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? t("mitteilungNichtGefundenVielleicht") : e.message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const withdraw = async () => {
    const ok = await confirm({
      title: t("mitteilungZurueckziehen"), danger: true, confirm: t("zurueckziehen"),
      message: t("sieVerschwindetFuerAlle"),
    });
    if (!ok) return;
    try { await api(`/announcements/${id}`, { method: "DELETE" }); window.location.href = "/mitteilungen"; }
    catch (e: any) { setError(e.message); }
  };

  const back = <a href="/mitteilungen" className={m.back}><ArrowLeft size={18} aria-hidden />{" "}{t("alleMitteilungen")}</a>;
  if (error && !d) return <Shell title={t("mitteilung")}><Notice tone="error">{error}</Notice><p>{back}</p></Shell>;
  if (!d) return <Shell title={t("mitteilung")}><Loading lines={5} /></Shell>;

  return (
    <Shell title={d.title} back={{ href: "/mitteilungen", label: t("alleMitteilungen") }}>
      <p className={m.meta}>{d.mine ? t("vonDir") : t("von2", { v1: d.authorName ?? t("geloeschtesKonto") })}{" "}{t("an", { targetLabel: serverText(d.targetLabel), v2: fmt(d.createdAt, tz) })}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <Surface><p className={m.body}><LinkedText text={d.body} /></p></Surface>

      {d.poll && <PollBox id={d.id} poll={d.poll} tz={tz} onVoted={async (msg) => { toast.show(msg); await load(); }} onError={setError} />}

      {d.reads && (
        <Section title={t("gelesen")}>
          <Surface>
            <p className={m.readers}>{t("von", { read: d.reads.read, total: d.reads.total })} {d.reads.total === 1 ? t("personHat") : t("personenHaben")}{" "}{t("dieMitteilungInDer")}</p>
            {!readers ? (
              <Actions><Button onPress={() => api<Readers>(`/announcements/${id}/reads`).then(setReaders).catch((e) => setError(e.message))}>{t("namenZeigen")}</Button></Actions>
            ) : (
              <>
                <NameList label={t("geoeffnet")} names={readers.read.map((r) => r.name)} empty={t("nochNiemand")} />
                <NameList label={t("nochNicht")} names={readers.unread.map((r) => r.name)} empty={t("niemand")} />
              </>
            )}
          </Surface>
          <WhoSees>{t("werDieMitteilungGeoeffnet")}</WhoSees>
        </Section>
      )}

      {d.canWithdraw && <Actions><Button variant="danger" onPress={withdraw}><Trash2 size={18} aria-hidden />{t("zurueckziehen")}</Button></Actions>}
    </Shell>
  );
}

/** Ab so vielen Namen ist die Liste eingeklappt (z. B. Mitteilung an den ganzen Verein). */
const COLLAPSE_AT = 20;

/** Namen als Fließtext; lange Listen eingeklappt mit Anzahl und als Liste, damit 300 Namen die Seite nicht füllen. */
function NameList({ label, names, empty }: { label: string; names: string[]; empty: string }) {
  const t = useTranslations("mitteilungen.detail");
  if (names.length <= COLLAPSE_AT) return <p className={m.names}><b>{label}</b> {names.join(", ") || empty}</p>;
  return (
    <details className={m.nameDetails}>
      <summary><b>{label}</b> {t("anzahlPersonen", { count: names.length })}</summary>
      <ul className={m.nameList}>{names.map((n, i) => <li key={i}>{n}</li>)}</ul>
    </details>
  );
}

/** Reiner Text, erkannte Links (http/https/mailto) klickbar; fremde Seiten in neuem Tab ohne Referrer. */
function LinkedText({ text }: { text: string }) {
  return <>{splitLinks(text).map((p, i) => (p.href
    ? <a key={i} href={p.href} {...(p.href.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer nofollow" })}>{p.text}</a>
    : <span key={i}>{p.text}</span>))}</>;
}

function PollBox({ id, poll, tz, onVoted, onError }: { id: string; poll: Poll; tz: string; onVoted: (msg: string) => void; onError: (msg: string) => void }) {
  const t = useTranslations("mitteilungen.detail");
  const total = poll.options.reduce((n, o) => n + (o.count ?? 0), 0);
  return (
    <Section title={poll.anonymous ? t("anonymeAbstimmung") : t("abstimmung")}>
      <Surface>
        <p className={m.question}>{poll.question}</p>
        <p className={m.hint}>
          {poll.closed ? t("beendet") : poll.closesAt ? t("abstimmenBis", { v1: fmt(poll.closesAt, tz) }) : t("ohneFrist")}
          {poll.multi && ` ${t("mehrereAntworten")}`}
          {poll.anonymous && ` ${t("anonymHinweis")}`}
        </p>
        {poll.voters.map((v) => <VoteForm key={v.key} id={id} poll={poll} voter={v} single={poll.voters.length === 1 && v.self === true} onVoted={onVoted} onError={onError} />)}
      </Surface>

      {poll.showResults ? (
        <Surface>
          <ul className={m.results} aria-label={t("ergebnis")}>
            {poll.options.map((o) => (
              <li key={o.id}>
                <div className={m.resultHead}><span>{o.label}</span><span className={m.resultCount}>{o.count ?? 0}</span></div>
                <div className={m.bar} aria-hidden><span className={m.barFill} style={{ ["--share" as string]: `${total ? ((o.count ?? 0) / total) * 100 : 0}%` }} /></div>
                {o.names && o.names.length > 0 && <p className={m.names}>{o.names.join(", ")}</p>}
              </li>
            ))}
          </ul>
          <p className={m.hint}>{t("stimmen", { count: poll.ballots })} abgegeben.</p>
        </Surface>
      ) : (
        <p className={m.hint}>
          {poll.resultsHiddenUntil ? t("dasErgebnisErscheintAb", { resultsHiddenUntil: poll.resultsHiddenUntil, ballots: poll.ballots })
            : t("dasErgebnisSiehstDu")}
        </p>
      )}
    </Section>
  );
}

function VoteForm({ id, poll, voter, single, onVoted, onError }: { id: string; poll: Poll; voter: Voter; single: boolean; onVoted: (msg: string) => void; onError: (msg: string) => void }) {
  const t = useTranslations("mitteilungen.detail");
  const [picked, setPicked] = useState<string[]>(voter.optionIds ?? []);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPicked(voter.optionIds ?? []); }, [voter.optionIds]);
  const playerId = voter.key.startsWith("p:") ? voter.key.slice(2) : undefined;
  const name = `vote-${voter.key}`;
  const voterLabel = voter.self ? t("deineStimme") : voter.firstName ? t("fuer", { name: voter.firstName }) : voter.label;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!picked.length) { onError(t("bitteEineAntwortWaehlen")); return; }
    setBusy(true);
    try {
      await api(`/announcements/${id}/vote`, { method: "POST", body: { ...(playerId ? { playerId } : {}), optionIds: picked } });
      onVoted(voter.voted ? t("stimmeGeaendert") : t("stimmeGespeichert"));
    } catch (err: any) { onError(err.message); }
    setBusy(false);
  };

  return (
    <form className={m.voter} onSubmit={submit} aria-label={single ? t("abstimmen") : voterLabel}>
      {!single && <p className={m.voterName}>{voterLabel}</p>}
      {voter.voted && !voter.canChange ? (
        <StatusPill tone="success">{t("abgestimmt")}</StatusPill>
      ) : !voter.canChange ? (
        <StatusPill tone="neutral">{t("nichtAbgestimmt")}</StatusPill>
      ) : (
        <>
          <fieldset className={m.choices}>
            <legend className={m.srOnly}>{poll.question}</legend>
            {poll.options.map((o) => (
              <label key={o.id} className={m.choice}>
                <input type={poll.multi ? "checkbox" : "radio"} name={name} value={o.id} checked={picked.includes(o.id)}
                  onChange={(e) => setPicked((cur) => (poll.multi ? (e.target.checked ? [...cur, o.id] : cur.filter((x) => x !== o.id)) : [o.id]))} />
                {o.label}
              </label>
            ))}
          </fieldset>
          <Actions>
            <Button variant="primary" type="submit" isDisabled={busy || !picked.length}>{voter.voted ? t("stimmeAendern") : t("abstimmen")}</Button>
            {voter.voted && <StatusPill tone="success">{t("abgestimmt")}</StatusPill>}
          </Actions>
        </>
      )}
    </form>
  );
}
