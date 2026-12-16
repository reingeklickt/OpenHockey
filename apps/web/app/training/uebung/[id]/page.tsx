"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, ImagePlus, Pencil, Trash2 } from "lucide-react";
import { DURATION_MAX, EXERCISE_DESCRIPTION_MAX, EXERCISE_IMAGE_UPLOAD_MAX, EXERCISE_TAGS_MAX, EXERCISE_TITLE_MAX } from "@openhockey/shared";
import { api, upload, useMe } from "../../../../lib/api";
import { ExerciseImage } from "../../../../lib/ExerciseImage";
import { Actions, Button, Field, Loading, Notice, Section, Shell, StatusPill, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../../lib/ui";
import t from "../../training.module.css";

interface Exercise {
  id: string; title: string; description: string; durationMin: number | null; tags: string[]; visibility: "private" | "club";
  hasImage: boolean; imageVersion: number | null; authorName: string; mine: boolean; canEdit: boolean; archived: boolean;
}

/** M13 Teil A: eine Übung lesen, anlegen oder ändern, Bild hochladen, archivieren. */
export default function ExercisePage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "neu";
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const [ex, setEx] = useState<Exercise | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (isNew) return;
    try { setEx(await api<Exercise>(`/exercises/${id}`)); setError(""); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? "Übung nicht gefunden." : e.message); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);

  if (me && !me.modules.includes("training")) return <Shell title="Übung"><Notice tone="info">Das Modul Training ist im Verein ausgeschaltet.</Notice></Shell>;

  const pickImage = async (f: File | undefined) => {
    if (!f || !ex) return;
    if (f.size > EXERCISE_IMAGE_UPLOAD_MAX) { setError("Das Bild ist zu groß (höchstens 5 MB)."); return; }
    setBusy(true); setError("");
    try { await upload(`/exercises/${ex.id}/image`, f); toast.show("Bild gespeichert."); await load(); }
    catch (e: any) { setError(e.message); }
    setBusy(false);
    if (file.current) file.current.value = "";
  };
  const removeImage = async () => {
    if (!ex || !(await confirm({ title: "Bild entfernen?", message: "Die Übung bleibt, nur das Bild wird gelöscht.", danger: true, confirm: "Entfernen" }))) return;
    try { await api(`/exercises/${ex.id}/image`, { method: "DELETE" }); toast.show("Bild entfernt."); await load(); }
    catch (e: any) { setError(e.message); }
  };
  const setArchived = async (archived: boolean) => {
    if (!ex) return;
    try { await api(`/exercises/${ex.id}/archive`, { method: "POST", body: { archived } }); toast.show(archived ? "Übung archiviert." : "Übung wieder aktiv."); await load(); }
    catch (e: any) { setError(e.message); }
  };

  return (
    <Shell title={isNew ? "Neue Übung" : ex?.title ?? "Übung"}>
      <a href="/training?ansicht=uebungen" className={t.back}><ArrowLeft size={18} aria-hidden />Übungskatalog</a>
      {error && <Notice tone="error">{error}</Notice>}
      {editing ? (
        <ExerciseForm initial={ex} busy={busy} onCancel={() => (isNew ? window.history.back() : setEditing(false))}
          onSaved={async (newId) => { if (isNew) { window.location.href = `/training/uebung/${newId}`; return; } setEditing(false); await load(); }} />
      ) : !ex ? (!error && <Loading lines={4} />) : (
        <>
          <p className={t.meta}>
            {[ex.durationMin ? `${ex.durationMin} Min.` : null, ex.mine ? "von dir" : `von ${ex.authorName}`, ex.visibility === "private" ? "nur für dich sichtbar" : "für den Verein"].filter(Boolean).join(" · ")}
            {ex.archived && <> <StatusPill tone="neutral">Archiviert</StatusPill></>}
          </p>
          {ex.hasImage && <ExerciseImage exerciseId={ex.id} version={ex.imageVersion} alt={`Skizze zu ${ex.title}`} />}
          {ex.tags.length > 0 && <ul className={t.tags} aria-label="Schlagworte">{ex.tags.map((x) => <li key={x} className={t.tag}>{x}</li>)}</ul>}
          <Section title="Ablauf">
            <Surface>{ex.description ? <p className={t.body}>{ex.description}</p> : <p className={t.hint}>Noch keine Beschreibung.</p>}</Surface>
          </Section>
          {ex.canEdit && (
            <Section title="Bearbeiten">
              <Actions>
                <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />Ändern</Button>
                <Button onPress={() => file.current?.click()} isDisabled={busy}><ImagePlus size={18} aria-hidden />{ex.hasImage ? "Bild ersetzen" : "Bild hinzufügen"}</Button>
                {ex.hasImage && <Button variant="danger" onPress={removeImage}><Trash2 size={18} aria-hidden />Bild entfernen</Button>}
                <Button onPress={() => setArchived(!ex.archived)}>{ex.archived ? <><ArchiveRestore size={18} aria-hidden />Wieder aktiv</> : <><Archive size={18} aria-hidden />Archivieren</>}</Button>
              </Actions>
              <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Bild auswählen" onChange={(e) => void pickImage(e.target.files?.[0])} />
              <p className={t.hint}>JPEG, PNG oder WebP bis 5 MB. Das Bild wird verkleinert und ohne Kamera- und Ortsdaten gespeichert. Bitte keine Fotos, auf denen Kinder zu erkennen sind, eine Skizze reicht.</p>
            </Section>
          )}
        </>
      )}
      <WhoSees>Übungen sieht der Trainerstab aller Teams im Verein, außer „nur für mich“. Ändern darf, wer sie angelegt hat, oder ein Admin. Archivierte Übungen bleiben in alten Plänen erhalten.</WhoSees>
    </Shell>
  );
}

function ExerciseForm({ initial, busy, onCancel, onSaved }: { initial: Exercise | null; busy: boolean; onCancel: () => void; onSaved: (id: string) => void }) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [duration, setDuration] = useState(initial?.durationMin ? String(initial.durationMin) : "");
  const [tags, setTags] = useState(initial?.tags.join(", ") ?? "");
  const [priv, setPriv] = useState(initial?.visibility === "private");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      title: title.trim(), description: description.trim(), durationMin: duration ? Number(duration) : null,
      tags: tags.split(",").map((x) => x.trim()).filter(Boolean), visibility: priv ? "private" : "club",
    };
    setSaving(true); setError("");
    try {
      if (initial) { await api(`/exercises/${initial.id}`, { method: "PUT", body }); onSaved(initial.id); }
      else { const r = await api<{ id: string }>("/exercises", { method: "POST", body }); onSaved(r.id); }
    } catch (err: any) { setError(err.message); }
    setSaving(false);
  };

  return (
    <Surface as="form" className={t.form} onSubmit={submit} aria-label={initial ? "Übung ändern" : "Neue Übung"}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Titel" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={EXERCISE_TITLE_MAX} />
      <div className={t.field}>
        <label htmlFor="ex-desc" className={t.label}>Ablauf</label>
        <textarea id="ex-desc" className={t.text} rows={8} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={EXERCISE_DESCRIPTION_MAX} />
      </div>
      <Field label="Dauer in Minuten (optional)" type="number" inputMode="numeric" min={1} max={DURATION_MAX} value={duration} onChange={(e) => setDuration(e.target.value)} />
      <Field label="Schlagworte (optional)" value={tags} onChange={(e) => setTags(e.target.value)} hint={`Mit Komma getrennt, höchstens ${EXERCISE_TAGS_MAX}, z. B. „Passen, Torschuss“.`} />
      <Toggle label="Nur für mich" hint="Sonst sieht der Trainerstab aller Teams im Verein die Übung." checked={priv} onChange={setPriv} />
      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving || busy || !title.trim()}>Speichern</Button>
        <Button onPress={onCancel}>Abbrechen</Button>
      </Actions>
    </Surface>
  );
}
