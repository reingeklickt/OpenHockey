"use client";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusPill, Surface } from "../ui";
import { numericDay } from "../views";
import type { Assessment } from "./types";
import s from "./assessments.module.css";

/** Eine Einschätzung zum Lesen: Datum, Punkte je Kriterium (Zahl und Balken), Stärken, Ziele. `actions` nur für den Trainerstab. */
export function AssessmentView({ item, staff, actions }: { item: Assessment; staff: boolean; actions?: ReactNode }) {
  const t = useTranslations("einschaetzungen");
  return (
    <Surface className={s.item}>
      <div className={s.head}>
        <div>
          <h2 className={s.date}>{numericDay(item.heldOn)}</h2>
          <p className={s.meta}>{[item.team, item.author].filter(Boolean).join(", ")}</p>
        </div>
        {staff && <StatusPill tone={item.shared ? "success" : "neutral"}>{item.shared ? t("freigegeben") : t("nurTrainerstab")}</StatusPill>}
      </div>
      {item.scores.length > 0 && (
        <dl className={s.scores}>
          {item.scores.map((x) => (
            <div key={x.criterionId} className={s.score}>
              <dt>{x.name}</dt>
              <dd>
                <span className={s.bar} aria-hidden><span className={s.fill} style={{ ["--share" as string]: `${(x.value / x.scaleMax) * 100}%` }} /></span>
                <span className={s.value}>{t("vonMax", { wert: x.value, max: x.scaleMax })}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {item.strengths && <><h3 className={s.label}>{t("staerken")}</h3><p className={s.text}>{item.strengths}</p></>}
      {item.goals && <><h3 className={s.label}>{t("ziele")}</h3><p className={s.text}>{item.goals}</p></>}
      {staff && item.staffNote && <><h3 className={s.label}>{t("notizTrainerstab")}</h3><p className={s.text}>{item.staffNote}</p></>}
      {actions && <div className={s.actions}>{actions}</div>}
    </Surface>
  );
}
