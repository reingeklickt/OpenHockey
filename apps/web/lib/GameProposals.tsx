"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { localDate, type ApplyProposal, type ProposalField, type ProposalKind, type RemoteGame } from "@openhockey/shared";
import { scoreText } from "../app/spiele/events";
import { api, ApiError, fmt } from "./api";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Field, Notice, Section, StatusPill, useToast } from "./ui";
import { ConflictWarning, venueConflictOf, type VenueWarning } from "./Venue";
import { numericDay } from "./views";
import s from "./GameProposals.module.css";

interface OwnGame { gameId: string; eventId: string; startsAt: string; opponent: string; home: boolean | null; location: string; competition: string | null }
interface Proposal {
  id: string; state: string; kind: ProposalKind; connection: string; game: OwnGame | null; remote: RemoteGame | null;
  changes: { field: ProposalField; manual: boolean }[]; candidates: OwnGame[];
}
interface Info { canCreate: boolean; canUpdateEvent: boolean; proposals: Proposal[] }
/** Ohne die Vorgabe `separate`, die der Server ergänzt. */
type Item = ApplyProposal extends infer A ? A extends { separate: boolean } ? Omit<A, "separate"> & { separate?: boolean } : A : never;

/** M23 Teil B: neue, geänderte und abgesagte Spiele aus einem Anschluss. Nichts davon gilt, bevor es hier jemand übernimmt. */
export function GameProposals({ teamId, tz, onChange }: { teamId: string; tz: string; onChange: () => void }) {
  const t = useTranslations("anschluesse");
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [conflict, setConflict] = useState<{ item: Item; data: VenueWarning } | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>(`/teams/${teamId}/game-proposals`).then(setInfo).catch(fail), [teamId, fail]);
  useEffect(() => { void load(); }, [load]);

  const title = (g: { home: boolean | null; opponent: string }) => (g.home === false ? t("bei", { gegner: g.opponent }) : t("gegen", { gegner: g.opponent }));
  const when = (r: RemoteGame) => (r.timeConfirmed ? fmt(r.startsAt, tz) : t("uhrzeitOffen", { datum: numericDay(localDate(new Date(r.startsAt), tz)) }));

  async function run(call: () => Promise<string>) {
    setBusy(true); setError(""); setSkipped([]); setConflict(null);
    try { toast.show(await call()); await load(); onChange(); }
    catch (e) {
      setError((e as Error).message);
      // Inzwischen geändert: gleich den neuen Stand zeigen.
      if (e instanceof ApiError && e.status === 409) await load();
    } finally { setBusy(false); }
  }
  const apply = (items: Item[], allowConflict = false) => run(async () => {
    try {
      const names = new Map((info?.proposals ?? []).map((p) => [p.id, title(p.remote ?? p.game!)]));
      const r = await api<{ applied: number; skipped: { id: string; message: string }[] }>("/game-proposals/apply", { method: "POST", body: { items, allowConflict } });
      setSkipped(r.skipped.map((x) => `${names.get(x.id) ?? ""}: ${x.message}`));
      return items[0]?.action === "link" ? t("verknuepft") : t("uebernommen", { count: r.applied });
    } catch (e) {
      const data = venueConflictOf(e);
      if (data && items[0]) setConflict({ item: items[0], data });
      throw e;
    }
  });
  const dismiss = (p: Proposal) => run(async () => {
    await api("/game-proposals/dismiss", { method: "POST", body: { items: [{ id: p.id, state: p.state }] } });
    return t("abgelehnt");
  });

  if (loading.error) return <SectionLoadError title={t("vorschlaege")} load={loading} retry={load} />;
  if (!info || (!info.proposals.length && !error && !skipped.length)) return null;
  const fresh = info.canCreate ? info.proposals.filter((p) => p.kind === "new" && !p.candidates.length && p.remote!.timeConfirmed) : [];
  return (
    <Section title={t("vorschlaege")}>
      {info.proposals.length > 0 && (
        <div className={s.bar}>
          <p className={s.sub}>{t("anzahl", { count: info.proposals.length })}</p>
          {fresh.length > 1 && <Button variant="primary" isDisabled={busy} onPress={() => apply(fresh.map((p) => ({ id: p.id, state: p.state, action: "create" })))}>{t("alleNeuen", { count: fresh.length })}</Button>}
        </div>
      )}
      {error && !conflict && <Notice tone="error">{error}</Notice>}
      {skipped.length > 0 && <Notice tone="warning">{t("uebersprungen")}{skipped.map((x) => <span key={x}><br />{x}</span>)}</Notice>}
      {info.proposals.length > 0 && (
        <ul className={s.list}>
          {info.proposals.map((p) => (
            <Item key={`${p.id}-${p.state}`} p={p} info={info} tz={tz} busy={busy} title={title} when={when} apply={apply} dismiss={dismiss} onEdit={() => { if (conflict) { setConflict(null); setError(""); } }}
              conflict={conflict?.item.id === p.id ? conflict : null} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function Item({ p, info, tz, busy, title, when, apply, dismiss, onEdit, conflict }: {
  p: Proposal; info: Info; tz: string; busy: boolean; title: (g: { home: boolean | null; opponent: string }) => string; when: (r: RemoteGame) => string;
  apply: (items: Item[], allowConflict?: boolean) => Promise<void>; dismiss: (p: Proposal) => Promise<void>;
  /** Andere Auswahl oder Uhrzeit: Eine Hallenwarnung gilt nicht mehr, die Halle wird neu geprüft. */
  onEdit: () => void; conflict: { item: Item; data: VenueWarning } | null;
}) {
  const t = useTranslations("anschluesse");
  const r = p.remote;
  const open = !!r && !r.timeConfirmed;
  const allowed = (f: ProposalField) => info.canUpdateEvent || (f !== "time" && f !== "location");
  // Vorgewählt ist, was niemand von Hand geändert hat und was ohne Eingabe übernommen werden kann.
  const [chosen, setChosen] = useState<ProposalField[]>(p.changes.filter((c) => !c.manual && allowed(c.field) && !(c.field === "time" && open)).map((c) => c.field));
  const [time, setTime] = useState("");
  const name = title(r ?? p.game!);
  const ref = { id: p.id, state: p.state };
  const place = (h: boolean | null) => t(h === null ? "ort.neutral" : h ? "ort.heim" : "ort.auswaerts");
  const next = (f: ProposalField) => ({
    time: () => when(r!), opponent: () => r!.opponent, home: () => place(r!.home), location: () => r!.location, competition: () => r!.competition, result: () => scoreText(r!.score),
  })[f]();
  const now = (f: ProposalField) => ({
    time: () => fmt(p.game!.startsAt, tz), opponent: () => p.game!.opponent, home: () => place(p.game!.home), location: () => p.game!.location, competition: () => p.game!.competition, result: () => null,
  })[f]() ?? t("keinWert");
  const withTime = open && time ? { time } : {};
  const needsTime = open && !time && (p.kind === "new" || chosen.includes("time"));
  const label = (action: string) => t("namentlich", { aktion: action, spiel: name });
  const pill = { new: ["info", "neuesSpiel"], changed: ["warning", "geaendert"], cancelled: ["error", "abgesagt"], missing: ["error", "fehlt"] } as const;
  const [tone, kind] = pill[p.kind];
  return (
    <li className={s.item} aria-label={name}>
      <div className={s.head}>
        <h3 className={s.title}>{name}</h3>
        <StatusPill tone={tone}>{t(kind)}</StatusPill>
      </div>
      <p className={s.sub}>{(p.kind === "new" ? [when(r!), r!.location, r!.competition, r!.score && scoreText(r!.score), p.connection] : [fmt(p.game!.startsAt, tz), p.connection]).filter(Boolean).join(", ")}</p>
      {p.kind === "changed" && (
        <fieldset className={s.fields} aria-label={label(t("geaendert"))}>
          {p.changes.map((c) => (
            <label key={c.field} className={s.field}>
              <input type="checkbox" checked={chosen.includes(c.field)} disabled={busy || !allowed(c.field)}
                onChange={(e) => { setChosen(e.target.checked ? [...chosen, c.field] : chosen.filter((x) => x !== c.field)); onEdit(); }} />
              <span>{t(`feld.${c.field}`)}: <strong>{next(c.field)}</strong><span className={s.old}>{t("vorher", { wert: now(c.field) })}{c.manual ? `, ${t("vonHand")}` : ""}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {(p.kind === "cancelled" || p.kind === "missing") && <p className={s.sub}>{t(p.kind === "cancelled" ? "abgesagtText" : "fehltText")}</p>}
      {open && ((p.kind === "new" && info.canCreate) || chosen.includes("time")) && (
        <div className={s.time}><Field label={t("uhrzeit")} type="time" value={time} disabled={busy} hint={t("uhrzeitHinweis")} onChange={(e) => { setTime(e.target.value); onEdit(); }} /></div>
      )}
      {p.candidates.length > 0 && (<>
        <p className={s.sub}>{t("vielleichtDa")}</p>
        <Actions>
          {p.candidates.map((c) => (
            <Button key={c.gameId} isDisabled={busy} onPress={() => apply([{ ...ref, action: "link", gameId: c.gameId }])}>{t("verknuepfenMit", { spiel: `${title(c)}, ${fmt(c.startsAt, tz)}` })}</Button>
          ))}
        </Actions>
      </>)}
      {conflict && <ConflictWarning data={conflict.data} tz={tz} action={t("trotzdem")} />}
      <Actions>
        {conflict ? <Button variant="primary" isDisabled={busy} onPress={() => apply([conflict.item], true)}>{t("trotzdem")}</Button>
          : p.kind === "new" ? info.canCreate && (
            <Button variant={p.candidates.length ? "secondary" : "primary"} aria-label={label(p.candidates.length ? t("eigenes") : t("uebernehmen"))} isDisabled={busy || needsTime}
              onPress={() => apply([{ ...ref, action: "create", ...withTime, ...(p.candidates.length ? { separate: true } : {}) }])}>{p.candidates.length ? t("eigenes") : t("uebernehmen")}</Button>
          ) : p.kind === "changed" ? (
            <Button variant="primary" aria-label={label(t("uebernehmen"))} isDisabled={busy || needsTime || !chosen.length} onPress={() => apply([{ ...ref, action: "update", fields: chosen, ...withTime }])}>{t("uebernehmen")}</Button>
          ) : <a href={`/events/${p.game!.eventId}`}>{t("terminOeffnen")}</a>}
        <Button variant="plain" aria-label={label(p.kind === "new" || p.kind === "changed" ? t("ablehnen") : t("ausblenden"))} isDisabled={busy} onPress={() => dismiss(p)}>{p.kind === "new" || p.kind === "changed" ? t("ablehnen") : t("ausblenden")}</Button>
      </Actions>
    </li>
  );
}
