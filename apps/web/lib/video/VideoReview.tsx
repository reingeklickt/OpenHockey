"use client";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { api } from "../api";
import { appLocale } from "../locale";
import { Button, GroupedList, Notice, Row, Section, Surface, useConfirm, useToast } from "../ui";
import { VideoUpload } from "./VideoUpload";
import s from "./video.module.css";

export interface Review { playerId: string; /** null: Daten des Kindes sind gelöscht. */ name: string | null; dueAt: string }

/**
 * #49: Die Einwilligung für ein Kind, das beim Dreh unter 14 war, ist weggefallen. Wer Videos verwaltet, entscheidet je Kind:
 * nicht zu erkennen, geschnittene Fassung hochladen oder (unten auf der Seite) das Video löschen. Nach der Frist ist es gesperrt.
 */
export function VideoReview({ video, teamId, reviews, locked, onChanged }: { video: { id: string; title: string }; teamId: string; reviews: Review[]; locked: boolean; onChanged: () => void }) {
  const t = useTranslations("video");
  const toast = useToast();
  const confirm = useConfirm();
  const nothing = useCallback(() => {}, []);
  const date = new Date(reviews[0]!.dueAt).toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric" });

  const nameOf = (r: Review) => r.name ?? t("pruefungGeloescht");
  const names = new Intl.ListFormat(appLocale(), { type: "conjunction" }).format(reviews.map(nameOf));

  async function notVisible(r: Review) {
    if (!(await confirm({ title: t("pruefungBestaetigen", { name: nameOf(r) }), message: t("pruefungBestaetigenText"), confirm: t("pruefungNichtZuErkennen") }))) return;
    try { await api(`/videos/${video.id}/reviews/${r.playerId}`, { method: "PUT" }); toast.show(t("pruefungFertig")); onChanged(); }
    catch (e) { toast.show(e instanceof Error ? e.message : t("fehler")); }
  }

  return (
    <Section title={t("pruefungTitel")}>
      <Notice tone={locked ? "error" : "warning"}>{t(locked ? "pruefungGesperrt" : "pruefungText", { date })}</Notice>
      <GroupedList>
        {reviews.map((r) => <Row key={r.playerId} value={<Button variant="secondary" aria-label={`${nameOf(r)}: ${t("pruefungNichtZuErkennen")}`} onPress={() => notVisible(r)}>{t("pruefungNichtZuErkennen")}</Button>}>{nameOf(r)}</Row>)}
      </GroupedList>
      <Surface>
        <p className={s.hint}>{t("pruefungErsetzen", { names })}</p>
        <VideoUpload teamId={teamId} games={[]} replaces={{ ...video, cutOut: reviews.map((r) => r.playerId) }} onDone={nothing} onActive={nothing} />
      </Surface>
    </Section>
  );
}
