"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ImagePlus, Pencil, Trash2 } from "lucide-react";
import { DURATION_MAX, EXERCISE_DESCRIPTION_MAX, EXERCISE_IMAGE_UPLOAD_MAX, EXERCISE_TAGS_MAX, EXERCISE_TITLE_MAX } from "@openhockey/shared";
import { api, upload, useMe } from "../../../../lib/api";
import { ExerciseImage } from "../../../../lib/ExerciseImage";
import { Actions, Button, Field, Loading, Notice, Section, Shell, StatusPill, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../../lib/ui";
import t from "../../training.module.css";
import { tx } from "../../../../lib/locale";

interface Exercise {
  id: string; title: string; description: string; durationMin: number | null; tags: string[]; visibility: "private" | "club";
  hasImage: boolean; imageVersion: number | null; authorName: string; mine: boolean; canEdit: boolean; archived: boolean;
}

/** M13 Teil A: eine Übung lesen, anlegen oder ändern, Bild hochladen, archivieren. */
export default function ExercisePage() {
  const tr = useTranslations("training.uebung");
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
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? tr("uebungNichtGefunden") : e.message); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);

  if (me && !me.modules.includes("training")) return <Shell title={tr("uebung")}><Notice tone="info">{tr("dasModulTrainingIst")}</Notice></Shell>;

  const pickImage = async (f: File | undefined) => {
    if (!f || !ex) return;
    if (f.size > EXERCISE_IMAGE_UPLOAD_MAX) { setError(tr("dasBildIstZu")); return; }
    setBusy(true); setError("");
    try { await upload(`/exercises/${ex.id}/image`, f); toast.show(tr("bildGespeichert")); await load(); }
    catch (e: any) { setError(e.message); }
    setBusy(false);
    if (file.current) file.current.value = "";
  };
  const removeImage = async () => {
    if (!ex || !(await confirm({ title: tr("bildEntfernen"), message: tr("dieUebungBleibtNur"), danger: true, confirm: tr("entfernen") }))) return;
    try { await api(`/exercises/${ex.id}/image`, { method: "DELETE" }); toast.show(tr("bildEntfernt")); await load(); }
    catch (e: any) { setError(e.message); }
  };
  const setArchived = async (archived: boolean) => {
    if (!ex) return;
    try { await api(`/exercises/${ex.id}/archive`, { method: "POST", body: { archived } }); toast.show(archived ? tr("uebungArchiviert") : tr("uebungWiederAktiv")); await load(); }
    catch (e: any) { setError(e.message); }
  };

  return (
    <Shell title={isNew ? tr("neueUebung") : ex?.title ?? tr("uebung")} back={{ href: "/training?ansicht=uebungen", label: tr("uebungskatalog") }}>
      {error && <Notice tone="error">{error}</Notice>}
      {editing ? (
        <ExerciseForm initial={ex} busy={busy} onCancel={() => (isNew ? window.history.back() : setEditing(false))}
          onSaved={async (newId) => { if (isNew) { window.location.href = `/training/uebung/${newId}`; return; } setEditing(false); await load(); }} />
      ) : !ex ? (!error && <Loading lines={4} />) : (
        <>
          <p className={t.meta}>
            {[ex.durationMin ? tx()("allgemein.minuten", { n: ex.durationMin }) : null, ex.mine ? tx()("allgemein.vonDir") : tx()("allgemein.vonPerson", { name: ex.authorName }), ex.visibility === "private" ? tx()("training.uebung.nurFuerDich") : tx()("training.uebung.fuerDenVerein")].filter(Boolean).join(", ")}
            {ex.archived && <> <StatusPill tone="neutral">{tr("archiviert")}</StatusPill></>}
          </p>
          {ex.hasImage && <ExerciseImage exerciseId={ex.id} version={ex.imageVersion} alt={tr("skizzeZu", { title: ex.title })} />}
          {ex.tags.length > 0 && <ul className={t.tags} aria-label={tr("schlagworte")}>{ex.tags.map((x) => <li key={x} className={t.tag}>{x}</li>)}</ul>}
          <Section title={tr("ablauf")}>
            <Surface>{ex.description ? <p className={t.body}>{ex.description}</p> : <p className={t.hint}>{tr("nochKeineBeschreibung")}</p>}</Surface>
          </Section>
          {ex.canEdit && (
            <Section title={tr("bearbeiten")}>
              <Actions>
                <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />{tr("aendern")}</Button>
                <Button onPress={() => file.current?.click()} isDisabled={busy}><ImagePlus size={18} aria-hidden />{ex.hasImage ? tr("bildErsetzen") : tr("bildHinzufuegen")}</Button>
                {ex.hasImage && <Button variant="danger" onPress={removeImage}><Trash2 size={18} aria-hidden />{tr("bildEntfernen2")}</Button>}
                <Button onPress={() => setArchived(!ex.archived)}>{ex.archived ? <><ArchiveRestore size={18} aria-hidden />{tr("wiederAktiv")}</> : <><Archive size={18} aria-hidden />{tr("archivieren")}</>}</Button>
              </Actions>
              <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={tr("bildAuswaehlen")} onChange={(e) => void pickImage(e.target.files?.[0])} />
              <p className={t.hint}>{tr("jpegPngOderWebp")}</p>
            </Section>
          )}
        </>
      )}
      <WhoSees>{tr("uebungenSiehtDerTrainerstab")}</WhoSees>
    </Shell>
  );
}

function ExerciseForm({ initial, busy, onCancel, onSaved }: { initial: Exercise | null; busy: boolean; onCancel: () => void; onSaved: (id: string) => void }) {
  const tr = useTranslations("training.uebung");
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
      const saved = initial ? (await api(`/exercises/${initial.id}`, { method: "PUT", body }), initial.id) : (await api<{ id: string }>("/exercises", { method: "POST", body })).id;
      onSaved(saved); // Gesperrt lassen: Das Formular schließt gleich, eine Eingabe bis dahin ginge verloren (#377).
    } catch (err: any) { setError(err.message); setSaving(false); }
  };

  return (
    <Surface as="form" className={t.form} onSubmit={submit} aria-label={initial ? tr("uebungAendern") : tr("neueUebung")}>
      {error && <Notice tone="error">{error}</Notice>}
      <fieldset className={t.lock} disabled={saving}>
      <Field label={tr("titel")} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={EXERCISE_TITLE_MAX} />
      <div className={t.field}>
        <label htmlFor="ex-desc" className={t.label}>{tr("ablauf")}</label>
        <textarea id="ex-desc" className={t.text} rows={8} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={EXERCISE_DESCRIPTION_MAX} />
      </div>
      <Field label={tr("dauerInMinutenOptional")} type="number" inputMode="numeric" min={1} max={DURATION_MAX} value={duration} onChange={(e) => setDuration(e.target.value)} />
      <Field label={tr("schlagworteOptional")} value={tags} onChange={(e) => setTags(e.target.value)} hint={tr("mitKommaGetrenntHoechstens", { EXERCISE_TAGS_MAX })} />
      <Toggle label={tr("nurFuerMich")} hint={tr("sonstSiehtDerTrainerstab")} checked={priv} onChange={setPriv} />
      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving || busy || !title.trim()}>{saving ? tr("wirdGespeichert") : tr("speichern")}</Button>
        <Button isDisabled={saving} onPress={onCancel}>{tr("abbrechen")}</Button>
      </Actions>
      </fieldset>
    </Surface>
  );
}
