"use client";
import { useTranslations } from "next-intl";
import { BarChart3, CircleUserRound, ClipboardList, Contact, Film, MessageSquareText, Network, UsersRound } from "lucide-react";
import { useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Row, Shell, WhoSees } from "../../lib/ui";
import { hasKader, seesContacts } from "../../lib/shell/nav";
import a from "../ansichten.module.css";

/**
 * „Team“ für Eltern, Spieler und alle ohne Trainer-Arbeitsplatz (Vereinfachung 21.12.2026): statt fünf eigener Menüpunkte
 * (Kontakte, Statistik, Tests, Video, Wer ist wer) eine Seite. Jede Zeile führt auf die bestehende Seite; was der Verein
 * nicht nutzt oder die Person nicht sehen darf, erscheint nicht.
 */
export default function TeamBereich() {
  const t = useTranslations("teamBereich");
  const me = useMe();
  if (!me) return <Shell title={t("titel")}><Loading lines={4} /></Shell>;
  const teams = me.teams.filter((x) => !x.archived);
  const games = me.modules.includes("games") && teams.length > 0;
  const tests = me.modules.includes("tests") && teams.length > 0;
  const video = me.modules.includes("video") && teams.length > 0;
  const kids = me.modules.includes("assessments") ? me.kids : [];
  const kader = hasKader(me);
  const contacts = seesContacts(me);
  const org = me.canViewOrg;
  const any = games || tests || video || kids.length > 0 || kader || contacts || org;
  return (
    <Shell title={t("titel")}>
      {teams.length > 0 && <p className={a.lead}>{teams.map((x) => x.name).join(", ")}</p>}
      {!any ? <EmptyState icon={UsersRound}>{t("leer")}</EmptyState> : (
        <>
          {(games || tests) && (
            <GroupedList title={t("werte")}>
              {games && <Row href="/statistik" leading={<BarChart3 size={20} aria-hidden />} sub={t("statistikSub")}>{t("statistik")}</Row>}
              {tests && <Row href="/tests/vergleich" leading={<ClipboardList size={20} aria-hidden />} sub={t("testsSub")}>{t("tests")}</Row>}
            </GroupedList>
          )}
          {(video || kids.length > 0) && (
            <GroupedList title={t("geteilt")}>
              {video && <Row href="/video" leading={<Film size={20} aria-hidden />} sub={t("videoSub")}>{t("video")}</Row>}
              {kids.map((k) => <Row key={k.id} href={`/einschaetzungen/spieler/${k.id}`} leading={<MessageSquareText size={20} aria-hidden />} sub={t("einschaetzungenSub")}>{t("einschaetzungenFuer", { name: k.firstName })}</Row>)}
            </GroupedList>
          )}
          {(kader || contacts || org) && (
            <GroupedList title={t("leute")}>
              {kader && <Row href="/kader" leading={<UsersRound size={20} aria-hidden />} sub={t("kaderSub")}>{t("kader")}</Row>}
              {contacts && <Row href="/kontakte" leading={<Contact size={20} aria-hidden />} sub={t("kontakteSub")}>{t("kontakte")}</Row>}
              {org && <Row href="/verein" leading={<Network size={20} aria-hidden />} sub={t("werIstWerSub")}>{t("werIstWer")}</Row>}
            </GroupedList>
          )}
          <WhoSees>{t("werSieht")}</WhoSees>
        </>
      )}
      {/* Plan-Design-Review D9: „Mein Konto“ auch hier, damit Eltern Benachrichtigungen und Kalender-Abo ohne Menü finden. */}
      <GroupedList title={t("deinKonto")}>
        <Row href="/konto" leading={<CircleUserRound size={20} aria-hidden />} sub={t("kontoSub")}>{t("konto")}</Row>
      </GroupedList>
    </Shell>
  );
}
