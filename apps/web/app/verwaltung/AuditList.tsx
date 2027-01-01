"use client";
import { useTranslations } from "next-intl";
import { auditObjectMissing, isModuleId, MODULES, type AdminAuditEntry } from "@openhockey/shared";
import { fmt } from "../../lib/api";
import { GroupedList, Row } from "../../lib/ui";
import { ROLE_L } from "../../lib/labels";
import { serverText } from "../../lib/locale";

const ROLES = ROLE_L as Readonly<Record<string, string>>;

/** Einträge des Protokolls: was geschah, darunter wer und wann. Vorgänge ohne eigenen Satz heißen wie ihr Bereich. `ofPerson`: auf der Seite der Person, ihr Name steht dort schon. */
export function AuditList({ title, entries, tz, ofPerson }: { title?: string; entries: AdminAuditEntry[]; tz: string; ofPerson?: boolean }) {
  const t = useTranslations("protokoll");
  const ti = useTranslations("datenimport");
  const text = (e: AdminAuditEntry) => {
    // Punkte und Doppelpunkte trennen in Sprachdateien Ebenen bzw. sind dort unüblich: „club-role:add“ → „club_role_add“.
    const key = (x: string) => x.replace(/[^a-z]+/gi, "_");
    const own = `vorgang.${key(e.action)}_${key(e.op ?? "")}`, general = `aktion.${key(e.action)}`;
    const values = {
      role: (e.role && ROLES[e.role]) || e.role || "", on: String(e.enabled), count: e.count ?? 0,
      module: e.module && isModuleId(e.module) ? serverText(MODULES[e.module].name) : e.module ?? "",
    };
    // Schlüssel entstehen aus dem Eintrag; `has` prüft, ob es einen Satz dafür gibt.
    const say = t as unknown as ((k: string, v: object) => string) & { has: (k: string) => boolean };
    return say.has(own) ? say(own, values) : say(general, values);
  };
  return (
    <GroupedList title={title}>
      {entries.map((e) => {
        const object = e.op === "data_import" && e.object ? ti(`arten.${e.object as "teams"}.name`) : e.object;
        const about = [!ofPerson && e.person?.name, e.player, object, e.team, e.group].filter(Boolean).join(", ") || (auditObjectMissing(e) ? t("ohneAngabe") : "");
        return <Row key={e.id} sub={t("werWann", { who: e.actor ?? t("system"), when: fmt(e.at, tz) })}>{text(e)}{about && `: ${about}`}</Row>;
      })}
    </GroupedList>
  );
}
