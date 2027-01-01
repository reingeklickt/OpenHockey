"use client";
import { loadMinAcute } from "@openhockey/shared";
import { useTranslations } from "next-intl";
import { fmtNumber } from "./tests/TestHistory";
import { TableScroll } from "./ui";
import t2 from "./tests/tests.module.css";
import u from "../app/umfragen/umfragen.module.css";

type Zone = "low" | "normal" | "high" | "very_high";
export interface PlayerLoad { playerId: string; name: string; enough: boolean; known: number; rest: number; knownAcute: number; week: number; acute: number | null; chronic: number | null; ratio: number | null; zone: Zone | null }

/** Belastung des Teams als Tabelle mit Legende. Beide Mindestzahlen kommen aus derselben Regel wie die Rechnung der API (#349). */
export function LoadTable({ players, minDays }: { players: PlayerLoad[]; minDays: number }) {
  const t = useTranslations("belastung");
  const minAcute = loadMinAcute(minDays);
  const zoneCls = (z: Zone | null) => (z === "high" || z === "very_high" ? u.unusual : undefined);
  const why = (p: PlayerLoad) => {
    if (p.enough) return p.zone ? t(`zone.${p.zone}`) : t("nurNull");
    return p.known >= minDays ? t("zuWenigWoche", { tage: minAcute }) : t("zuWenigMonat", { tage: minDays });
  };
  return (
    <>
      {/* Nicht als <caption>: Am Handy rollt die Tabelle seitlich, der Text wäre abgeschnitten. */}
      <p id="belastung-legende" className={u.hint}>{t("legende", { tage: minDays, akut: minAcute })} {t("nulltage")}</p>
      <TableScroll className={t2.tableWrap}>
        <table className={t2.table} aria-describedby="belastung-legende">
          <thead><tr>
            <th scope="col">{t("spieler")}</th><th scope="col">{t("verhaeltnisKurz")}</th><th scope="col">{t("erfasstKurz")}</th><th scope="col">{t("woche")}</th><th scope="col">{t("akut")}</th>
            <th scope="col">{t("chronisch")}</th>
          </tr></thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.playerId}>
                <th scope="row">{p.name}</th>
                <td className={p.enough ? zoneCls(p.zone) : t2.muted}>
                  {p.enough && p.ratio !== null ? fmtNumber(p.ratio, 2) : "–"}
                  <span className={`${t2.small} ${t2.wrap}`}>{why(p)}</span>
                </td>
                <td>{t("vonTagen", { tage: p.known })}<span className={t2.small}>{t("davonNull", { tage: p.rest })}</span></td>
                <td>{fmtNumber(p.week, 0)}<span className={t2.small}>{t("vonWoche", { tage: p.knownAcute })}</span></td>
                <td>{p.acute !== null ? fmtNumber(p.acute, 0) : "–"}</td>
                <td>{p.chronic !== null ? fmtNumber(p.chronic, 0) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}
