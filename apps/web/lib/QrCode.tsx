"use client";
import { useMemo } from "react";
import { encode } from "uqr";
import s from "./settings.module.css";

/** QR-Code als ein Pfad (Bibliothek `uqr`). */
function path(text: string) {
  const q = encode(text, { border: 3 });
  return { size: q.size, d: q.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
}

/** Immer dunkel auf hell, auch im Dunkelmodus: viele Kameras lesen es sonst nicht. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => path(text), [text]);
  return <svg className={s.qr} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><path d={d} /></svg>;
}

/** Derselbe Code als eigene Datei zum Drucken, mit festen Farben und ohne Stilvorlage der Seite. */
export function qrFile(text: string): Blob {
  const { size, d } = path(text);
  return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 12}" height="${size * 12}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}h-${size}z"/><path fill="#000" d="${d}"/></svg>`], { type: "image/svg+xml" });
}
