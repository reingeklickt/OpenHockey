"use client";
import { useEffect, useRef, useState } from "react";
import { Arrow, Circle, Layer, Line, Stage, Text } from "react-konva";
import type { KonvaEventObject } from "konva/lib/Node";
import type { VideoShape } from "@openhockey/shared";
import s from "./video.module.css";

export type Tool = "arrow" | "line" | "circle" | "path" | "text";
type Pt = [number, number];

/** Abstand zweier Punkte in Bildanteilen (für den Kreis). */
const dist = (a: Pt, b: Pt, w: number, h: number) => Math.hypot((a[0] - b[0]) * w, (a[1] - b[1]) * h);
/** Laufweg ausdünnen: höchstens 200 Punkte, kein Punkt näher als ~4 px am vorigen. */
function thin(points: Pt[], w: number, h: number): Pt[] {
  const out: Pt[] = [];
  for (const p of points) if (!out.length || dist(out[out.length - 1]!, p, w, h) > 4) out.push(p);
  if (out.length <= 200) return out;
  const step = out.length / 200;
  return Array.from({ length: 200 }, (_, i) => out[Math.min(out.length - 1, Math.round(i * step))]!);
}
const round = (v: number) => Math.min(1, Math.max(0, Math.round(v * 10_000) / 10_000));

/**
 * #54 Video II: Zeichenfläche über dem Standbild (Konva, MIT). Formen in Bildanteilen 0 bis 1, die Fläche misst sich selbst
 * (ResizeObserver), damit die Zeichnung bei jeder Größe an derselben Stelle liegt. Ohne `tool` nur anzeigen (Klicks gehen ans Video).
 */
export default function DrawingCanvas({ shapes, tool, color, onAdd, textFor }: {
  shapes: VideoShape[]; tool?: Tool | null; color?: VideoShape["color"]; onAdd?: (s: VideoShape) => void;
  /** Fragt den Text für eine Beschriftung ab (eigenes Eingabefeld der Seite). */
  textFor?: () => string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [draft, setDraft] = useState<Pt[] | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const { w, h } = size;
  const at = (e: KonvaEventObject<PointerEvent>): Pt | null => {
    const p = e.target.getStage()?.getPointerPosition();
    return p && w && h ? [round(p.x / w), round(p.y / h)] : null;
  };
  const stroke = Math.max(3, w / 220);

  function down(e: KonvaEventObject<PointerEvent>) {
    const p = at(e);
    if (!tool || !p || !color || !onAdd) return;
    if (tool === "text") {
      const text = textFor?.();
      if (text) onAdd({ kind: "text", at: p, text, color });
      return;
    }
    setDraft([p]);
  }
  function move(e: KonvaEventObject<PointerEvent>) {
    if (!draft) return;
    const p = at(e);
    if (!p) return;
    setDraft(tool === "path" ? [...draft, p] : [draft[0]!, p]);
  }
  function up() {
    if (!draft || !tool || !color || !onAdd) return setDraft(null);
    const [a, b] = [draft[0]!, draft[draft.length - 1]!];
    if (tool === "path") { const pts = thin(draft, w, h); if (pts.length >= 2) onAdd({ kind: "path", points: pts, arrow: true, color }); }
    else if (dist(a, b, w, h) >= 8) {
      if (tool === "circle") onAdd({ kind: "circle", center: a, edge: b, color });
      else if (tool === "line") onAdd({ kind: "line", from: a, to: b, dashed: true, color });
      else onAdd({ kind: "arrow", from: a, to: b, color });
    }
    setDraft(null);
  }

  const live: VideoShape | null = draft && tool && color && draft.length > 1
    ? tool === "path" ? { kind: "path", points: draft, arrow: true, color }
      : tool === "circle" ? { kind: "circle", center: draft[0]!, edge: draft[draft.length - 1]!, color }
        : tool === "line" ? { kind: "line", from: draft[0]!, to: draft[draft.length - 1]!, dashed: true, color }
          : { kind: "arrow", from: draft[0]!, to: draft[draft.length - 1]!, color }
    : null;

  return (
    <div ref={box} className={s.drawing} data-editing={tool ? "" : undefined} aria-hidden={!tool}>
      {w > 0 && (
        <Stage width={w} height={h} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}>
          <Layer listening={!!tool}>
            {[...shapes, ...(live ? [live] : [])].map((x, i) => <ShapeView key={i} shape={x} w={w} h={h} stroke={stroke} />)}
          </Layer>
        </Stage>
      )}
    </div>
  );
}

function ShapeView({ shape: x, w, h, stroke }: { shape: VideoShape; w: number; h: number; stroke: number }) {
  // Dunkler Rand unter jeder Form, damit sie auf hellem Eis wie auf dunklem Publikum lesbar bleibt.
  const shadow = { shadowColor: "#000", shadowBlur: 4, shadowOpacity: 0.8, shadowOffset: { x: 0, y: 1 } };
  const P = (p: [number, number]) => [p[0] * w, p[1] * h];
  switch (x.kind) {
    case "arrow": return <Arrow points={[...P(x.from), ...P(x.to)]} stroke={x.color} fill={x.color} strokeWidth={stroke} pointerLength={stroke * 4} pointerWidth={stroke * 4} lineCap="round" {...shadow} />;
    case "line": return <Line points={[...P(x.from), ...P(x.to)]} stroke={x.color} strokeWidth={stroke} dash={x.dashed ? [stroke * 3, stroke * 2] : undefined} lineCap="round" {...shadow} />;
    case "circle": {
      const [cx, cy] = P(x.center);
      const r = Math.hypot((x.edge[0] - x.center[0]) * w, (x.edge[1] - x.center[1]) * h);
      return <Circle x={cx} y={cy} radius={r} stroke={x.color} strokeWidth={stroke} {...shadow} />;
    }
    case "path": {
      const pts = x.points.flatMap(P);
      return x.arrow
        ? <Arrow points={pts} stroke={x.color} fill={x.color} strokeWidth={stroke} tension={0.4} pointerLength={stroke * 4} pointerWidth={stroke * 4} lineCap="round" lineJoin="round" {...shadow} />
        : <Line points={pts} stroke={x.color} strokeWidth={stroke} tension={0.4} lineCap="round" lineJoin="round" {...shadow} />;
    }
    case "text": {
      const [tx, ty] = P(x.at);
      return <Text x={tx} y={ty} text={x.text} fill={x.color} fontSize={Math.max(16, w / 40)} fontStyle="bold" {...shadow} />;
    }
  }
}
