"use client";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useState, type CSSProperties } from "react";
import { ArrowUpRight, Circle, Eye, Minus, PenLine, Spline, Trash2, Type, Undo2 } from "lucide-react";
import { VIDEO_DRAWING_COLORS, type VideoShape } from "@openhockey/shared";
import { api } from "../api";
import { Button, Field, GroupedList, Row, Section, Surface, useConfirm, useToast, WhoSees } from "../ui";
import { clock } from "./VideoPlayer";
import type { Tool } from "./DrawingCanvas";
import s from "./video.module.css";

/** Konva braucht den Browser: nur im Client laden. */
const DrawingCanvas = dynamic(() => import("./DrawingCanvas"), { ssr: false });

export interface Drawing { id: string; title: string; atMs: number; shapes: VideoShape[]; mine: boolean }

/** Eine Zeichnung erscheint, solange das Video an ihrer Stelle steht (± ein halbes Bild nach dem Springen). */
export const SHOW_WINDOW_MS = 250;
export function drawingAt(drawings: Drawing[], nowMs: number, paused: boolean): Drawing | null {
  if (!paused) return null;
  return drawings.find((d) => Math.abs(d.atMs - nowMs) <= SHOW_WINDOW_MS) ?? null;
}

const TOOLS: { id: Tool; icon: typeof ArrowUpRight }[] = [
  { id: "arrow", icon: ArrowUpRight }, { id: "path", icon: Spline }, { id: "line", icon: Minus }, { id: "circle", icon: Circle }, { id: "text", icon: Type },
];

/** Ebene über dem Bild: angezeigte Zeichnung oder die, an der gerade gezeichnet wird. */
export function DrawingOverlay({ shapes, editor }: { shapes: VideoShape[]; editor?: EditorState | null }) {
  if (editor) return <DrawingCanvas shapes={editor.shapes} tool={editor.tool} color={editor.color} onAdd={editor.add} textFor={editor.textFor} />;
  if (!shapes.length) return null;
  return <DrawingCanvas shapes={shapes} />;
}

export interface EditorState {
  shapes: VideoShape[]; tool: Tool; color: VideoShape["color"]; add: (x: VideoShape) => void; textFor: () => string | null;
}

/**
 * #54 Video II: Zeichnungen eines Videos. Alle mit Zugriff sehen sie (nur an Stellen, die sie sehen dürfen, entscheidet der Server);
 * mit `video:annotate` ein Standbild bezeichnen: anhalten, Werkzeug und Farbe wählen, auf dem Bild zeichnen, speichern.
 */
export function useDrawingEditor() {
  const [shapes, setShapes] = useState<VideoShape[]>([]);
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState<VideoShape["color"]>(VIDEO_DRAWING_COLORS[1]);
  const [label, setLabel] = useState("");
  return {
    state: { shapes, tool, color, add: (x: VideoShape) => setShapes((c) => [...c, x]), textFor: () => (label.trim() ? label.trim().slice(0, 60) : null) } as EditorState,
    setTool, setColor, label, setLabel, undo: () => setShapes((c) => c.slice(0, -1)), reset: () => { setShapes([]); setLabel(""); },
  };
}

export function DrawingPanel({ videoId, drawings, canAnnotate, editing, editor, onStart, onDone, onSeek, onChanged, atMs }: {
  videoId: string; drawings: Drawing[]; canAnnotate: boolean; editing: boolean; editor: ReturnType<typeof useDrawingEditor>;
  onStart: () => void; onDone: () => void; onSeek: (ms: number) => void; onChanged: () => void; atMs: () => number;
}) {
  const t = useTranslations("video.zeichnen");
  const toast = useToast();
  const confirm = useConfirm();
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/videos/${videoId}/drawings`, { method: "POST", body: { title: title.trim(), atMs: Math.round(atMs()), shapes: editor.state.shapes } });
      toast.show(t("gespeichert")); editor.reset(); setTitle(""); onDone(); onChanged();
    } catch (e: any) { toast.show(e?.message ?? t("fehler")); } finally { setSaving(false); }
  }
  async function remove(d: Drawing) {
    if (!(await confirm({ title: t("loeschenTitel"), message: t("loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/video-drawings/${d.id}`, { method: "DELETE" }); toast.show(t("geloescht")); onChanged(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }

  if (!drawings.length && !canAnnotate) return null;
  return (
    <Section title={t("titel")}>
      {editing ? (
        <Surface>
          <p className={s.hint}>{t("anleitung")}</p>
          <div className={s.tools} role="toolbar" aria-label={t("werkzeuge")}>
            {TOOLS.map(({ id, icon: Icon }) => (
              <Button key={id} variant={editor.state.tool === id ? "primary" : "secondary"} aria-pressed={editor.state.tool === id} onPress={() => editor.setTool(id)}>
                <Icon size={18} aria-hidden />{t(`werkzeug.${id}`)}
              </Button>
            ))}
          </div>
          <div className={s.tools} role="group" aria-label={t("farbe")}>
            {VIDEO_DRAWING_COLORS.map((c, i) => (
              <button key={c} type="button" className={s.swatch} style={{ "--swatch": c } as CSSProperties} aria-pressed={editor.state.color === c}
                aria-label={t(`farben.${i as 0}`)} onClick={() => editor.setColor(c)} />
            ))}
          </div>
          {editor.state.tool === "text" && <Field label={t("beschriftung")} value={editor.label} maxLength={60} onChange={(e) => editor.setLabel(e.target.value)} hint={t("beschriftungHinweis")} />}
          <Field label={t("titelFeld")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          <div className={s.controls}>
            <Button variant="primary" onPress={save} isDisabled={saving || editor.state.shapes.length === 0}>{t("speichern", { zeit: clock(atMs()) })}</Button>
            <Button variant="secondary" onPress={editor.undo} isDisabled={editor.state.shapes.length === 0}><Undo2 size={18} aria-hidden />{t("rueckgaengig")}</Button>
            <Button variant="secondary" onPress={() => { editor.reset(); onDone(); }}>{t("abbrechen")}</Button>
          </div>
        </Surface>
      ) : canAnnotate && (
        <div className={s.controls}><Button variant="secondary" onPress={onStart}><PenLine size={18} aria-hidden />{t("standbildZeichnen")}</Button></div>
      )}
      {drawings.length > 0 && (
        <GroupedList title={t("liste")}>
          {drawings.map((d) => (
            <Row key={d.id} sub={clock(d.atMs)}
              value={<>
                <Button variant="plain" aria-label={t("zeigenFuer", { name: d.title || clock(d.atMs) })} onPress={() => onSeek(d.atMs)}><Eye size={18} aria-hidden /></Button>
                {canAnnotate && <Button variant="plain" aria-label={t("loeschenFuer", { name: d.title || clock(d.atMs) })} onPress={() => remove(d)}><Trash2 size={18} aria-hidden /></Button>}
              </>}>
              {d.title || t("ohneTitel")}
            </Row>
          ))}
        </GroupedList>
      )}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Section>
  );
}
