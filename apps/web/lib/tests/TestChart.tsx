"use client";
import { useEffect, useRef } from "react";
import "uplot/dist/uPlot.min.css";
import { appLocale } from "../locale";
import { onThemeChange } from "../theme";
import s from "./tests.module.css";

/** Farbe aus den Design-Tokens (hell/dunkel folgt dem System, siehe tokens.css). */
const token = (name: string, el: Element) => getComputedStyle(el).getPropertyValue(name).trim() || "currentColor";

/**
 * M16 Teil C: Verlauf eines Tests als Liniendiagramm mit uPlot (MIT). Nur Bild: die Werte stehen immer in der Tabelle daneben
 * (Bildschirmleser, Druck). x = Testtag (Mittag UTC), y = gezählter Wert; Zielwert als gestrichelte Linie, Mindestwert (M21) als gepunktete Linie, wenn es sie gibt.
 */
export function TestChart({ points, target, minTarget = null, decimals, label }: {
  points: { heldOn: string; value: number }[]; target: number | null; minTarget?: number | null; decimals: number; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Neu zeichnen nur, wenn sich die Werte ändern (nicht bei jedem Rendern der Seite).
  const sig = JSON.stringify(points);
  useEffect(() => {
    const el = box.current;
    if (!el || points.length < 2) return;
    let plot: { destroy: () => void; redraw: (paths?: boolean) => void; setSize: (s: { width: number; height: number }) => void } | null = null;
    let gone = false;
    const xs = points.map((p) => Date.parse(`${p.heldOn}T12:00:00Z`) / 1000);
    const ys = points.map((p) => p.value);
    const fmt = new Intl.NumberFormat(appLocale(), { maximumFractionDigits: decimals });
    const day = new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
    void import("uplot").then(({ default: UPlot }) => {
      if (gone) return;
      // Als Funktion statt als Wert: uPlot fragt die Farbe bei jedem Zeichnen neu ab, ein `redraw` übernimmt so das neue Schema (#323).
      const line = () => token("--c-link", el);
      const muted = () => token("--c-muted", el);
      const grid = () => token("--c-separator", el);
      const lines = [target, minTarget].filter((v): v is number => v !== null);
      const data = [xs, ys, ...lines.map((v) => xs.map(() => v))];
      plot = new UPlot({
        width: el.clientWidth, height: 180, legend: { show: false }, cursor: { show: false },
        scales: { x: { time: true }, y: { auto: true, range: (_u, min, max) => { const pad = (max - min) * 0.15 || Math.abs(max) * 0.05 || 1; return [min - pad, max + pad]; } } },
        axes: [
          { stroke: muted, space: 90, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((t) => day.format(new Date(t * 1000))) },
          { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((n) => fmt.format(n)), size: 56 },
        ],
        series: [
          {},
          { stroke: line, width: 2, points: { size: 7, fill: line, stroke: line } },
          ...(target === null ? [] : [{ stroke: muted, width: 1, dash: [6, 4], points: { show: false } }]),
          ...(minTarget === null ? [] : [{ stroke: muted, width: 1, dash: [2, 4], points: { show: false } }]),
        ],
      }, data as any, el);
    });
    const resize = new ResizeObserver(() => plot?.setSize({ width: el.clientWidth, height: 180 }));
    resize.observe(el);
    const stopTheme = onThemeChange(() => plot?.redraw(false));
    return () => { gone = true; resize.disconnect(); stopTheme(); plot?.destroy(); };
  }, [sig, target, minTarget, decimals]);
  if (points.length < 2) return null;
  return <div ref={box} className={s.chart} role="img" aria-label={label} />;
}
