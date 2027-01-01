"use client";
import { useEffect, useRef } from "react";
import "uplot/dist/uPlot.min.css";
import { appLocale } from "../locale";
import { onThemeChange } from "../theme";
import { chartData, type ChartPoint } from "./chart-data";
import s from "./tests.module.css";

/** Farbe aus den Design-Tokens (hell/dunkel folgt dem System, siehe tokens.css). */
const token = (name: string, el: Element) => getComputedStyle(el).getPropertyValue(name).trim() || "currentColor";

/**
 * M16 Teil C: Verlauf eines Tests als Liniendiagramm mit uPlot (MIT). Nur Bild: die Werte stehen immer in der Tabelle daneben
 * (Bildschirmleser, Druck). x = Testtag (Mittag UTC), y = gezählter Wert; Zielwert gestrichelt, Mindestwert (M21)
 * gepunktet, jeweils so, wie sie am Testtag galten, mit Lücken bei Wechsel oder ohne Richtwert (#320, chart-data.ts).
 */
export function TestChart({ points, decimals, label }: { points: ChartPoint[]; decimals: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  // Neu zeichnen nur, wenn sich die Werte ändern (nicht bei jedem Rendern der Seite).
  const sig = JSON.stringify(points.map((p) => [p.heldOn, p.value, p.target ?? null, p.minTarget ?? null]));
  useEffect(() => {
    const el = box.current;
    if (!el || points.length < 2) return;
    let plot: { destroy: () => void; redraw: (paths?: boolean) => void; setSize: (s: { width: number; height: number }) => void } | null = null;
    let gone = false;
    const { xs, values, targets, mins, days } = chartData(points);
    const fmt = new Intl.NumberFormat(appLocale(), { maximumFractionDigits: decimals });
    const day = new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
    void import("uplot").then(({ default: UPlot }) => {
      if (gone) return;
      // Als Funktion statt als Wert: uPlot fragt die Farbe bei jedem Zeichnen neu ab, ein `redraw` übernimmt so das neue Schema (#323).
      const line = () => token("--c-link", el);
      const muted = () => token("--c-muted", el);
      const grid = () => token("--c-separator", el);
      const back = () => token("--c-group", el);
      const data = [xs, values, ...(targets ? [targets] : []), ...(mins ? [mins] : [])];
      // Punkte nur an Testtagen, nicht an den Zwischenstellen. Ohne sie wäre ein Richtwert, der nur an einem Testtag galt, unsichtbar.
      const onDays = (u: { data: ArrayLike<ArrayLike<number | null | undefined>> }, i: number) => xs.flatMap((x, k) => (days.has(x) && typeof u.data[i]?.[k] === "number" ? [k] : []));
      plot = new UPlot({
        width: el.clientWidth, height: 180, legend: { show: false }, cursor: { show: false },
        scales: { x: { time: true }, y: { auto: true, range: (_u, min, max) => { const pad = (max - min) * 0.15 || Math.abs(max) * 0.05 || 1; return [min - pad, max + pad]; } } },
        axes: [
          { stroke: muted, space: 90, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((t) => day.format(new Date(t * 1000))) },
          { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((n) => fmt.format(n)), size: 56 },
        ],
        series: [
          {},
          { stroke: line, width: 2, spanGaps: true, points: { size: 7, fill: line, stroke: line } },
          ...(targets ? [{ stroke: muted, width: 1, dash: [6, 4], points: { show: true, filter: onDays, size: 5, fill: muted, stroke: muted } }] : []),
          ...(mins ? [{ stroke: muted, width: 1, dash: [2, 4], points: { show: true, filter: onDays, size: 5, fill: back, stroke: muted } }] : []),
        ],
      }, data as any, el);
    });
    const resize = new ResizeObserver(() => plot?.setSize({ width: el.clientWidth, height: 180 }));
    resize.observe(el);
    const stopTheme = onThemeChange(() => plot?.redraw(false));
    return () => { gone = true; resize.disconnect(); stopTheme(); plot?.destroy(); };
  }, [sig, decimals]);
  if (points.length < 2) return null;
  return <div ref={box} className={s.chart} role="img" aria-label={label} />;
}
