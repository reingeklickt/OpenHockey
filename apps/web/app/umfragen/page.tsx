"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardCheck, Plus } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { getParam, setParams } from "../../lib/views";
import { Actions, Button, EmptyState, GroupedList, Loading, LoadError, Notice, Row, SelectField, Shell, StatusPill, WhoSees } from "../../lib/ui";
import { TeamOptions } from "../../lib/TeamOptions";
import type { ListItem, MineItem } from "./types";
import u from "./umfragen.module.css";

/**
 * v0.9.0 Teil D: Fragebögen. Oben, was für mich und meine Kinder offen ist; darunter (Trainerstab) die Fragebögen des Teams.
 * Der Server entscheidet, wer gefragt ist und wer Ergebnisse sieht.
 */
export default function Umfragen() {
  const t = useTranslations("umfragen");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [mine, setMine] = useState<MineItem[] | null>(null);
  const [error, setError] = useState("");
  const staffTeams = (me?.teams ?? []).filter((x) => x.canViewSurveys && !x.archived);
  const [teamId, setTeamId] = useState("");
  const [list, setList] = useState<{ canManage: boolean; items: ListItem[] } | null>(null);
  const on = !!me?.modules.includes("surveys");

  useEffect(() => {
    if (!on) return;
    api<{ items: MineItem[] }>("/me/surveys").then((r) => setMine(r.items)).catch((e) => setError(e.message));
  }, [on]);
  useEffect(() => { if (!teamId && staffTeams[0]) setTeamId((staffTeams.find((x) => x.id === getParam("team")) ?? staffTeams[0]).id); }, [staffTeams, teamId]);
  const [listError, setListError] = useState("");
  /** Nur die Antwort auf die letzte Anfrage zählt (schneller Teamwechsel). */
  const latestList = useRef(0);
  const loadList = useCallback(() => {
    if (!teamId) return;
    const n = ++latestList.current;
    setParams({ team: teamId });
    setList(null); setListError("");
    api<{ canManage: boolean; items: ListItem[] }>(`/teams/${teamId}/surveys`)
      .then((d) => { if (n === latestList.current) setList(d); }).catch((e) => { if (n === latestList.current) setListError(e.message); });
  }, [teamId]);
  useEffect(() => { loadList(); }, [loadList]);

  if (me && !on) return <Shell title={t("titel")} area="mitteilungen"><Notice tone="info">{t("modulAus")}</Notice></Shell>;

  return (
    <Shell title={t("titel")} area="mitteilungen">
      <p className={u.lead}>{t("einleitung")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!mine ? (!error && <Loading lines={2} />) : mine.length === 0 ? (
        staffTeams.length === 0 && <EmptyState icon={ClipboardCheck}>{t("nichtsOffen")}</EmptyState>
      ) : (
        <GroupedList title={t("offenFuerDich")}>
          {mine.map((i) => {
            const open = i.players.filter((p) => !p.answered);
            return (
              <Row key={i.roundId} href={`/umfragen/runde/${i.roundId}`}
                sub={<>{i.event && <>{t("zumTermin", { art: t(`terminart.${i.event.type as "training"}`), zeit: fmt(i.event.startsAt, tz) })}{", "}</>}{t("offenBis", { zeit: fmt(i.closesAt, tz) })}{", "}{i.players.map((p) => (p.self ? t("du") : p.firstName)).join(", ")}</>}
                value={open.length ? <StatusPill tone="info">{t("offen")}</StatusPill> : <StatusPill tone="success">{t("beantwortet")}</StatusPill>}>
                {i.title}
              </Row>
            );
          })}
        </GroupedList>
      )}

      {staffTeams.length > 0 && (
        <>
          <h2 className={u.subtitle}>{t("fragebogenDesTeams")}</h2>
          {staffTeams.length > 1 && (
            <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={staffTeams} /></SelectField>
          )}
          {list?.canManage && <Actions><Button variant="primary" onPress={() => { window.location.href = `/umfragen/neu?team=${encodeURIComponent(teamId)}`; }}><Plus size={18} aria-hidden />{t("neuerFragebogen")}</Button></Actions>}
          {!list ? (listError ? <LoadError onRetry={loadList}>{listError}</LoadError> : <Loading lines={3} />) : list.items.length === 0 ? <EmptyState icon={ClipboardCheck}>{t("nochKeine")}</EmptyState> : (
            <GroupedList>
              {list.items.map((i) => (
                <Row key={i.id} href={`/umfragen/${i.id}`}
                  sub={<>{t(`zeitplan.${i.schedule as "once"}`)}{i.subgroupName ? `, ${i.subgroupName}` : ""}{", "}{t("durchgaenge", { count: i.rounds })}</>}
                  value={i.archived ? <StatusPill tone="neutral">{t("archiviert")}</StatusPill> : i.anonymous ? <StatusPill tone="neutral">{t("anonym")}</StatusPill> : undefined}>
                  {i.title}
                </Row>
              ))}
            </GroupedList>
          )}
          {(me?.modules.includes("wellness") || me?.modules.includes("load")) && teamId && (
            <p className={u.hint}>{t.rich("einrichtenUnterLeistung", { a: (c) => <a href={`/leistung?team=${encodeURIComponent(teamId)}`}>{c}</a> })}</p>
          )}
        </>
      )}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
