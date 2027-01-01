"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Megaphone, Plus, Trash2, Vote } from "lucide-react";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX, localToUtc, POLL_OPTIONS_MAX } from "@openhockey/shared";
import { api, ApiError, fmt, offlineText, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, Notice, Row, Section, Shell, StatusPill, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../lib/ui";
import m from "./mitteilungen.module.css";
import { serverText } from "../../lib/locale";

interface Item { id: string; title: string; createdAt: string; authorName: string | null; mine: boolean; read: boolean; targetLabel: string; hasPoll: boolean; pollOpen: boolean }
interface Targets { club: boolean; teams: { id: string; name: string }[]; groups: { id: string; name: string }[]; subgroups?: { id: string; teamId: string; name: string }[] }
/** Was unter der Kennung des Formulars wirklich gesendet wurde (409 `changed`). */
interface Sent { id: string; title: string; body: string; targetLabel: string; createdAt: string }
type Target = { teamId: string } | { groupId: string } | { subgroupId: string } | { club: true };

const keyOf = (t: Target) => ("teamId" in t ? `t:${t.teamId}` : "groupId" in t ? `g:${t.groupId}` : "subgroupId" in t ? `s:${t.subgroupId}` : "club");
const targetOf = (k: string): Target => (k === "club" ? { club: true } : k.startsWith("t:") ? { teamId: k.slice(2) } : k.startsWith("s:") ? { subgroupId: k.slice(2) } : { groupId: k.slice(2) });

/**
 * M12 Teil A/B: Mitteilungen an Teams, Gruppen oder den ganzen Verein, optional mit Abstimmung.
 * Wer was sieht, entscheidet der Server beim Öffnen (Ziele, nicht Empfängerliste).
 */
export default function Mitteilungen() {
  const tr = useTranslations("mitteilungen");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [items, setItems] = useState<Item[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: Item[]; next: string | null }>("/announcements");
      setItems(r.items); setNext(r.next); setError("");
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => {
    if (!me?.modules.includes("announcements")) return;
    void load();
    api<Targets>("/announcements/targets").then(setTargets).catch(() => setTargets(null));
  }, [me, load]);

  if (me && !me.modules.includes("announcements")) return <Shell title={tr("mitteilungen")} area="mitteilungen"><Notice tone="info">{tr("mitteilungenSindImVerein")}</Notice></Shell>;

  const more = async () => {
    if (!next) return;
    try {
      const r = await api<{ items: Item[]; next: string | null }>(`/announcements?before=${encodeURIComponent(next)}`);
      setItems((cur) => [...(cur ?? []), ...r.items]); setNext(r.next);
    } catch (e: any) { setError(e.message); }
  };
  const canSend = !!targets && (targets.club || targets.teams.length > 0 || targets.groups.length > 0);

  return (
    <Shell title={tr("mitteilungen")} area="mitteilungen">
      <p className={m.lead}>{tr("nachrichtenDesVereinsDeiner")}{" "}<a href="/konto/benachrichtigungen">{tr("benachrichtigungen")}</a>.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {canSend && !writing && <Actions><Button variant="primary" onPress={() => setWriting(true)}><Plus size={18} aria-hidden />{tr("neueMitteilung")}</Button></Actions>}
      {canSend && writing && <Compose targets={targets!} tz={tz} reload={load} onDone={async (changed) => { setWriting(false); if (changed) await load(); }} />}

      {!items ? (!error && <Loading lines={4} />) : items.length === 0 ? (
        <EmptyState icon={Megaphone}>{tr("nochKeineMitteilungen")}</EmptyState>
      ) : (
        <GroupedList title={tr("neuesteZuerst")}>
          {items.map((i) => (
            <Row key={i.id} href={`/mitteilungen/${i.id}`}
              sub={<>{i.mine ? tr("vonDir") : tr("von", { v1: i.authorName ?? tr("geloeschtesKonto") })}{" "}{tr("an", { targetLabel: serverText(i.targetLabel), v2: fmt(i.createdAt, tz) })}</>}
              value={!i.read ? <StatusPill tone="info">{tr("neu")}</StatusPill> : i.hasPoll && i.pollOpen ? <StatusPill tone="neutral" icon={Vote}>{tr("abstimmung")}</StatusPill> : undefined}>
              <span className={i.read ? undefined : m.unread}>{i.title}</span>
            </Row>
          ))}
        </GroupedList>
      )}
      {next && <div className={m.more}><Button onPress={more}>{tr("aeltereLaden")}</Button></div>}
      <WhoSees>{tr("eineMitteilungSehenNur")}</WhoSees>
    </Shell>
  );
}

/** So lange wartet das gesperrte Formular auf die Antwort. Danach ist der Ausgang ungewiss, und der Entwurf lässt sich wieder bearbeiten. */
const SEND_WAIT_MS = 30_000;
function sendAnnouncement(body: object) {
  // Abbrechen statt nur nicht mehr warten: sonst hinge der nächste Versuch an derselben toten Anfrage (`pending` in lib/api.ts).
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SEND_WAIT_MS);
  return api<{ id: string; recipients?: number }>("/announcements", { method: "POST", body, signal: stop.signal }).finally(() => clearTimeout(timer));
}

/** Formular „Neue Mitteilung“: Ziele, Text, optional Abstimmung. Vorschau zählt die Empfänger, bevor gesendet wird. */
function Compose({ targets, tz, reload, onDone }: { targets: Targets; tz: string; reload: () => Promise<void>; onDone: (changed: boolean) => void }) {
  const tr = useTranslations("mitteilungen");
  const toast = useToast();
  const confirm = useConfirm();
  // Eine Kennung je Versand: ein zweiter Klick auf „Senden“ liefert dieselbe Mitteilung statt einer zweiten. Ist unter ihr schon eine
  // andere Fassung gesendet, sagt der Server das; eine neue Kennung gibt es nur, wenn die Person ausdrücklich noch einmal sendet (#433).
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [sent, setSent] = useState<Sent | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [withPoll, setWithPoll] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [closes, setCloses] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCount(null);
    if (!chosen.length) return;
    const t = setTimeout(() => {
      api<{ recipients: number }>("/announcements/preview", { method: "POST", body: { targets: chosen.map(targetOf) } }).then((r) => setCount(r.recipients)).catch(() => setCount(null));
    }, 250);
    return () => clearTimeout(t);
  }, [chosen]);

  const toggle = (k: string, on: boolean) => setChosen((cur) => (on ? [...cur, k] : cur.filter((x) => x !== k)));
  const mixed = withPoll && chosen.some((k) => k.startsWith("t:")) && chosen.some((k) => !k.startsWith("t:"));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen.length) { setError(tr("bitteMindestensEinenEmpfaenger")); return; }
    if (mixed) { setError(tr("eineAbstimmungGehtEntweder")); return; }
    let closesAt: string | null = null;
    if (withPoll && closes) {
      const d = localToUtc(closes, tz);
      if (isNaN(d.getTime()) || d <= new Date()) { setError(tr("dieFristMussIn")); return; }
      closesAt = d.toISOString();
    }
    let sendId = clientId;
    if (sent) {
      if (!await confirm({ title: tr("alsNeueSendenFrage"), message: tr("beideFassungen"), confirm: tr("alsNeueSenden") })) return;
      sendId = crypto.randomUUID();
      setClientId(sendId); setSent(null); setUncertain(false);
    }
    setBusy(true); setError("");
    try {
      const r = await sendAnnouncement({
        targets: chosen.map(targetOf), title: title.trim(), body: body.trim(), clientId: sendId,
        ...(withPoll ? { poll: { question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean), multi, anonymous, closesAt } } : {}),
      });
      toast.show(r.recipients !== undefined ? tr("mitteilungAnGesendet", { v1: tr("personen", { count: r.recipients }) }) : tr("mitteilungGesendet"));
      onDone(true);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (err instanceof ApiError && status === 409 && err.body?.code === "changed") {
        setSent(err.body.sent); setUncertain(false);
        void reload();
      } else {
        // Ohne lesbare Antwort oder bei einem Serverfehler kann die Mitteilung trotzdem gespeichert sein.
        if (status === 0 || status >= 500) setUncertain(true);
        setError(err instanceof ApiError ? err.message : offlineText());
      }
    }
    setBusy(false);
  };

  const cancel = async () => {
    if (title.trim() || body.trim() || question.trim() || options.some((o) => o.trim())) {
      const message = uncertain ? tr("verwerfenUngewiss") : sent ? tr("verwerfenGesendet") : tr("verwerfenText");
      if (!await confirm({ title: tr("entwurfVerwerfen"), message, confirm: tr("verwerfen"), cancel: tr("weiterSchreiben"), danger: true })) return;
    }
    onDone(uncertain);
  };

  const all: { key: string; label: string }[] = [
    ...(targets.club ? [{ key: keyOf({ club: true }), label: tr("ganzerVerein") }] : []),
    ...targets.teams.map((t) => ({ key: keyOf({ teamId: t.id }), label: t.name })),
    ...targets.groups.map((g) => ({ key: keyOf({ groupId: g.id }), label: tr("gruppe", { name: g.name }) })),
    // M14: Teilgruppen der Teams, an die man senden darf (z. B. „U11: Torhüter“).
    ...(targets.subgroups ?? []).map((g) => ({ key: keyOf({ subgroupId: g.id }), label: tr("teilgruppe", { name: g.name }) })),
  ];

  return (
    <Section title={tr("neueMitteilung")}>
      <Surface as="form" className={m.form} onSubmit={submit} aria-label={tr("neueMitteilung")}>
        {/* Während des Sendens gesperrt: die Antwort gehört genau zu dieser Fassung. */}
        <fieldset className={m.draft} disabled={busy}>
          <fieldset className={m.targets}>
            <legend className={m.legend}>{tr("an2")}</legend>
            <ul className={m.targetList}>
              {all.map((t) => (
                <li key={t.key}>
                  <label className={m.target}><input type="checkbox" checked={chosen.includes(t.key)} onChange={(e) => toggle(t.key, e.target.checked)} />{t.label}</label>
                </li>
              ))}
            </ul>
            <p className={m.hint} aria-live="polite">{chosen.length === 0 ? tr("nochKeinEmpfaengerGewaehlt") : count === null ? tr("empfaengerWerdenGezaehlt") : count === 1 ? tr("gehtAn1Person") : tr("gehtAnPersonen", { count })}</p>
          </fieldset>
          <Field label={tr("titel")} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={ANNOUNCEMENT_TITLE_MAX} />
          <div className={m.field}>
            <label htmlFor="ann-body" className={m.label}>{tr("text")}</label>
            <textarea id="ann-body" className={m.text} rows={6} value={body} onChange={(e) => setBody(e.target.value)} required maxLength={ANNOUNCEMENT_BODY_MAX} aria-describedby="ann-body-hint" />
            <span id="ann-body-hint" className={m.hint}>{tr("derTextStehtAuch")}</span>
          </div>
          <Toggle label={tr("mitAbstimmung")} hint={tr("zumBeispielEinTermin")} checked={withPoll} onChange={setWithPoll} />
          {withPoll && (
            <div className={m.poll}>
              <Field label={tr("frage")} value={question} onChange={(e) => setQuestion(e.target.value)} required maxLength={200} />
              {options.map((o, i) => (
                <div key={i} className={m.option}>
                  <Field label={tr("antwort", { v1: i + 1 })} value={o} onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))} required={i < 2} maxLength={80} />
                  {options.length > 2 && <Button variant="plain" aria-label={tr("antwortEntfernen", { v1: i + 1 })} onPress={() => setOptions((cur) => cur.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>}
                </div>
              ))}
              {options.length < POLL_OPTIONS_MAX && <div><Button onPress={() => setOptions((cur) => [...cur, ""])}><Plus size={18} aria-hidden />{tr("antwortHinzufuegen")}</Button></div>}
              <Toggle label={tr("mehrereAntwortenErlaubt")} checked={multi} onChange={setMulti} />
              <Toggle label={tr("anonym")} hint={tr("niemandSiehtWerWas")} checked={anonymous} onChange={setAnonymous} />
              <Field label={tr("fristOptional")} type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} hint={tr("n24StundenVorherBekommt")} />
              {chosen.some((k) => k.startsWith("t:")) && !mixed && <p className={m.hint}>{tr("anTeamsEineStimme")}</p>}
              {mixed && <Notice tone="warning">{tr("eineAbstimmungGehtEntweder")}</Notice>}
            </div>
          )}
        </fieldset>
        {error && <Notice tone="error">{error}{uncertain && <> {tr("ausgangUngewiss")}</>}</Notice>}
        {sent && (
          <div role="alert" className={m.sent}>
            <Notice tone="warning">{tr("andereFassungGesendet")}</Notice>
            <p className={m.sentTitle}>{sent.title}</p>
            <p className={m.hint}>{tr("gesendetAn", { targetLabel: serverText(sent.targetLabel), v1: fmt(sent.createdAt, tz) })}</p>
            <p className={m.sentBody}>{sent.body}</p>
            <p className={m.hint}><a href={`/mitteilungen/${encodeURIComponent(sent.id)}`} target="_blank" rel="noreferrer">{tr("gesendeteOeffnen")}</a> {tr("dortZurueckziehen")}</p>
          </div>
        )}
        <Actions>
          <Button variant="primary" type="submit" isDisabled={busy || !chosen.length || !title.trim() || !body.trim() || mixed}>{busy ? tr("wirdGesendet") : sent ? tr("alsNeueSenden") : tr("senden")}</Button>
          <Button isDisabled={busy} onPress={cancel}>{tr("abbrechen")}</Button>
        </Actions>
      </Surface>
    </Section>
  );
}
