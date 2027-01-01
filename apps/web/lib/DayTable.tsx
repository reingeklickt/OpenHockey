"use client";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { More, useMore } from "./CsvErrors";
import { appLocale } from "./locale";
import { TableScroll } from "./ui";
import { fmtNumber } from "./tests/TestHistory";
import s from "./tests/tests.module.css";

/** So viele Tage zeigt die Tabelle zuerst; „Mehr anzeigen“ legt jeweils ebenso viele nach. */
export const DAY_ROWS = 14;

/**
 * Tageswerte als Tabelle neben dem Diagramm, neueste zuerst: Alles, was im Bild steht, ist hier lesbar (#351, #352).
 * Tage ohne Wert fehlen, 0 steht als 0 da. Bei neuem Zeitraum neu einhängen (`key`), damit der Ausschnitt vorn beginnt.
 */
export function DayTable({ points, column, decimals, hint }: { points: { day: string; value: number }[]; column: string; decimals: number; hint?: string }) {
  const t = useTranslations("wellness");
  const id = useId();
  const rows = useMore(DAY_ROWS);
  if (!points.length) return null;
  return (
    <>
      <TableScroll className={s.tableWrap}>
        <table className={s.table} aria-describedby={hint ? id : undefined}>
          <thead><tr><th scope="col">{t("tag")}</th><th scope="col">{column}</th></tr></thead>
          <tbody>
            {[...points].reverse().slice(0, rows.count).map((p, i) => (
              <tr key={p.day}>
                <th scope="row" {...rows.entry<HTMLTableCellElement>(i)}>{new Date(`${p.day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" })}</th>
                <td>{fmtNumber(p.value, decimals)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {hint && <p id={id} className={s.muted}>{hint}</p>}
      <More shown={rows.count} total={points.length} text={t("tageSichtbar", { sichtbar: rows.count, gesamt: points.length })} onMore={rows.more} />
    </>
  );
}
