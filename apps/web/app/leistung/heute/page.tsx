"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { UsersRound } from "lucide-react";
import type { FitnessStatus, LoadSettings } from "@openhockey/shared";
import { api, ApiError, fmt, useMe } from "../../../lib/api";
import { StatusBadge } from "../../../lib/health/HealthDetail";
import { TYPE_L } from "../../../lib/labels";
import { LoadBasis } from "../../../lib/LoadBasis";
import { EmptyState, GroupedList, Loading, LoadError, Row, SelectField, Shell, StatusPill, TableScroll, WhoSees } from "../../../lib/ui";
import { TeamOptions } from "../../../lib/TeamOptions";
import { getParam, setParams, shortDay, todayIn, type Overview } from "../../../lib/views";
import t2 from "../../../lib/tests/tests.module.css";
import h from "./heute.module.css";

type Zone = "low" | "normal" | "high" | "very_high";
interface Health { players: { playerId: string; name: string; status: FitnessStatus | null; until: string | null }[] }
interface Wellness { players: { playerId: string; name: string; answered: boolean; values: Record<string, { baseline: boolean; deviation: "worse" | "better" | "unusual" | null } | null> }[] }
interface Load { settings: LoadSettings; players: { playerId: string; name: string; enough: boolean; ratio: number | null; zone: Zone | null }[] }
interface Data { overview: Overview | null; health: Health | null; wellness: Wellness | null; load: Load | null; failed: string }

/**
 * „Heute im Team“: vor dem Training auf einen Blick, wer da ist und bei wem man hinschauen sollte. Die Seite setzt nur zusammen,
 * was die Person auf den einzelnen Seiten ohnehin sieht; jede Spalte kommt aus ihrer eigenen Abfrage mit eigenen Rechten und
 * Einwilligungen und fehlt, wenn es sie nicht gibt. Keine Gesamtnote, sortiert nach Namen.
 */
export default function HeuteImTeam() {
  const t = useTranslations("heuteImTeam");
  const tn = useTranslations("nav");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = (me?.teams ?? []).filter((x) => !x.archived && (x.canViewNames || x.canViewHealthStatus || x.canViewWellness || x.canViewLoad));
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [again, setAgain] = useState(0);
  const team = teams.find((x) => x.id === teamId);
  useEffect(() => { if (!teamId && teams[0]) setTeamId((teams.find((x) => x.id === getParam("team")) ?? teams[0]).id); }, [teams, teamId]);

  const load = useCallback(async (isStale: () => boolean) => {
    if (!team || !me) return;
    setData(null);
    let failed = "";
    // 403 und 404 heißen: kein Recht oder Bereich aus, die Spalte fehlt. Alles andere sagt die Seite.
    const get = async <T,>(on: boolean | undefined, path: string): Promise<T | null> => {
      if (!on) return null;
      try { return await api<T>(path); } catch (e: any) { if (!(e instanceof ApiError && (e.status === 403 || e.status === 404))) failed = e.message; return null; }
    };
    const on = (m: string) => me.modules.includes(m);
    const [overview, health, wellness, l] = await Promise.all([
      get<Overview>(team.canViewNames, `/teams/${team.id}/overview`),
      get<Health>(on("health") && team.canViewHealthStatus, `/teams/${team.id}/health?view=status`),
      get<Wellness>(on("wellness") && team.canViewWellness, `/teams/${team.id}/wellness/day`),
      get<Load>(on("load") && team.canViewLoad, `/teams/${team.id}/load`),
    ]);
    if (!isStale()) setData({ overview, health, wellness, load: l, failed });
  }, [team?.id, me?.club?.id]);
  useEffect(() => {
    if (!teamId) return;
    setParams({ team: teamId });
    let stale = false;
    void load(() => stale);
    return () => { stale = true; };
  }, [teamId, load, again]);

  const today = todayIn(tz);
  const names = new Map<string, string>();
  if (data) {
    for (const p of data.overview?.players ?? []) names.set(p.id, `${p.firstName} ${p.lastName}`.trim());
    for (const src of [data.health, data.wellness, data.load]) for (const p of src?.players ?? []) if (!names.has(p.playerId)) names.set(p.playerId, p.name);
  }
  const rows = [...names].sort((a, b) => a[1].localeCompare(b[1], "de"));
  // Spalten ohne einen einzigen Wert machen die Tabelle nur breit; sie stehen als ein Satz darunter.
  const has = {
    health: !!data?.health?.players.some((p) => p.status), wellness: !!data?.wellness?.players.length, load: !!data?.load?.players.some((p) => p.enough && p.zone),
  };
  const empty = data ? [data.health && !has.health && t("spielfaehigkeit"), data.wellness && !has.wellness && t("wellness"), data.load && !has.load && t("belastung")].filter(Boolean) : [];
  const next = data?.overview?.upcoming.find((e) => e.status !== "cancelled");
  const none = <span className={t2.muted}>–</span>;

  const available = (id: string): ReactNode => {
    // Aus einer anderen Quelle, aber nicht (mehr) im Kader: Dazu gibt es keine Angabe.
    const p = data?.overview?.players.find((x) => x.id === id);
    if (!p) return none;
    const until = p.unavailableUntil;
    return until ? <StatusPill tone="error">{t("fehltBis", { datum: shortDay(until, today) })}</StatusPill> : t("da");
  };
  const fitness = (id: string): ReactNode => {
    const p = data?.health?.players.find((x) => x.playerId === id);
    return p?.status ? <StatusBadge status={p.status} until={p.until} /> : none;
  };
  const wellness = (id: string): ReactNode => {
    const p = data?.wellness?.players.find((x) => x.playerId === id);
    if (!p) return none;
    if (!p.answered) return <span className={t2.muted}>{t("keineAntwort")}</span>;
    const given = Object.values(p.values).filter((x) => x !== null);
    const n = given.filter((x) => x.deviation === "worse" || x.deviation === "unusual").length;
    if (n) return <StatusPill tone="warning">{t("abweichungen", { n })}</StatusPill>;
    // Zu wenige frühere Antworten: Einen Vergleich gibt es noch nicht.
    return given.some((x) => x.baseline) ? t("wieSonst") : <span className={t2.muted}>{t("beantwortet")}</span>;
  };
  const strain = (id: string): ReactNode => {
    const p = data?.load?.players.find((x) => x.playerId === id);
    if (!p?.enough || !p.zone) return none;
    return p.zone === "normal" ? t("zone.normal") : <StatusPill tone={p.zone === "low" ? "info" : "warning"}>{t(`zone.${p.zone}`)}</StatusPill>;
  };

  return (
    <Shell title={t("titel")} wide back={{ href: `/leistung${teamId ? `?team=${encodeURIComponent(teamId)}` : ""}`, label: tn("eintrag.leistung") }}>
      {!me && <Loading lines={6} />}
      {me && teams.length === 0 && <EmptyState icon={UsersRound}>{t("keinTeam")}</EmptyState>}
      {teams.length > 1 && <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={teams} /></SelectField>}
      {teamId && !data && <Loading lines={6} />}
      {data?.failed && <LoadError onRetry={() => setAgain((n) => n + 1)}>{t("teilFehlt", { grund: data.failed })}</LoadError>}
      {data && next && (
        <GroupedList title={t("naechsterTermin")}>
          <Row href={`/events/${next.id}`} sub={t("zusagen", { ja: next.counts.yes, offen: next.counts.open })}>{TYPE_L[next.type]}, {fmt(next.startsAt, tz)}</Row>
        </GroupedList>
      )}
      {data && rows.length === 0 && !data.failed && <EmptyState icon={UsersRound}>{t("keineSpieler")}</EmptyState>}
      {data && rows.length > 0 && (
        <TableScroll className={`${t2.tableWrap} ${h.wrap}`}>
          <table role="table" className={`${t2.table} ${h.table}`}>
            <thead role="rowgroup"><tr role="row">
              <th role="columnheader" scope="col">{t("spieler")}</th>
              {data.overview && <th role="columnheader" scope="col">{t("verfuegbar")}</th>}
              {has.health && <th role="columnheader" scope="col">{t("spielfaehigkeit")}</th>}
              {has.wellness && <th role="columnheader" scope="col">{t("wellness")}</th>}
              {has.load && <th role="columnheader" scope="col">{t("belastung")}</th>}
            </tr></thead>
            <tbody role="rowgroup">
              {rows.map(([id, name]) => (
                <tr role="row" key={id}>
                  <th role="rowheader" scope="row">{data.overview ? <a href={`/spieler/${id}`} className={h.name}>{name}</a> : name}</th>
                  {data.overview && <td role="cell" data-label={t("verfuegbar")}>{available(id)}</td>}
                  {has.health && <td role="cell" data-label={t("spielfaehigkeit")}>{fitness(id)}</td>}
                  {has.wellness && <td role="cell" data-label={t("wellness")}>{wellness(id)}</td>}
                  {has.load && <td role="cell" data-label={t("belastung")}>{strain(id)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {has.load && data?.load && team && <div className={h.note}><strong>{t("belastung")}</strong><LoadBasis team={team.name} settings={data.load.settings} minimum /></div>}
      {empty.length > 0 && <p className={h.note}>{t("ohneWerte", { spalten: empty.join(", ") })}</p>}
      {data && <WhoSees>{t("werSieht")}</WhoSees>}
    </Shell>
  );
}
