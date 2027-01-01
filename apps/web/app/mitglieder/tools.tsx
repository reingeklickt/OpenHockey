"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { ADDRESS_EXPORT_FIELDS, type BulkChange, type EntryStatus } from "@openhockey/shared";
import { api, ApiError, saveFile } from "../../lib/api";
import { Actions, Button, Field, Notice, Section, SelectField, Surface, useConfirm, useToast } from "../../lib/ui";
import { textOf } from "../partner/parts";
import { extraBody, ExtraFields, open, type MemberSettings } from "./parts";
import v from "../verwaltung.module.css";
import m from "./mitglieder.module.css";

export interface ListFilter { q: string; status: EntryStatus; typeId: string; areaId: string; labelId: string }
export interface SavedList { id: string; name: string; filter: Partial<Omit<ListFilter, "q">>; fields: string[] }
/** Filter für den Server: leere Angaben fehlen. */
const body = ({ q, status, typeId, areaId, labelId }: ListFilter, withSearch = true) =>
  ({ status, ...(typeId ? { typeId } : {}), ...(areaId ? { areaId } : {}), ...(labelId ? { labelId } : {}), ...(withSearch && q.trim() ? { q: q.trim() } : {}) });

export function useSavedLists(on: boolean) {
  const [lists, setLists] = useState<SavedList[]>([]);
  // Ohne die Listen bleibt die Seite benutzbar, deshalb keine eigene Fehlermeldung.
  const load = useCallback(() => api<SavedList[]>("/entry-lists").then(setLists).catch(() => {}), []);
  useEffect(() => { if (on) void load(); }, [on, load]);
  return { lists, load };
}

/** Vorauswahl: was eine Mitgliederliste meistens braucht. */
const DEFAULT = ["member_number", "last_name", "first_name", "birth_date", "street", "postal_code", "city", "email", "phone", "type", "joined"];

/** Gezeigte Auswahl als CSV herunterladen oder mit ihren Spalten als Liste speichern. */
export function ExportPanel({ filter, total, settings, list, canExport, canManage, onClose, onSaved }: {
  filter: ListFilter; total: number; settings: MemberSettings; list: SavedList | null; canExport: boolean; canManage: boolean; onClose: () => void; onSaved: (id: string) => Promise<void>;
}) {
  const t = useTranslations("mitglieder");
  const toast = useToast();
  const confirm = useConfirm();
  const all = [...ADDRESS_EXPORT_FIELDS.map((key) => ({ key: key as string, name: t(`listen.feld.${key}`) })), ...open(settings.fields).map((x) => ({ key: `field:${x.id}`, name: x.name }))];
  const [chosen, setChosen] = useState<string[]>(list?.fields ?? DEFAULT);
  const [name, setName] = useState(list?.name ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Reihenfolge der Spalten wie in der Auswahl, nicht wie angeklickt.
  const fields = all.map((x) => x.key).filter((k) => chosen.includes(k));
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError((e as Error).message); } setBusy(false); };

  const save = () => run(async () => {
    const input = { name, filter: body(filter, false), fields };
    // Gleicher Name wie die gewählte Liste: dieselbe ändern, sonst eine neue.
    const same = list && list.name.toLowerCase() === name.trim().toLowerCase();
    const id = same ? list.id : (await api<{ id: string }>("/entry-lists", { method: "POST", body: input })).id;
    if (same) await api(`/entry-lists/${id}`, { method: "PUT", body: input });
    toast.show(t("gespeichert"));
    await onSaved(id);
  });
  const remove = async () => {
    if (!list || !(await confirm({ title: t("listen.loeschenFrage", { name: list.name }), message: t("listen.loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    await run(async () => { await api(`/entry-lists/${list.id}`, { method: "DELETE" }); toast.show(t("geloescht")); await onSaved(""); });
  };
  return (
    <Section title={t("listen.titel")}>
      <Surface className={v.form}>
        {error && <Notice tone="error">{error}</Notice>}
        <fieldset className={`${m.choices} ${m.columns}`}>
          <legend>{t("listen.spalten")}</legend>
          {all.map((x) => (
            <label key={x.key} className={m.check}>
              <input type="checkbox" checked={chosen.includes(x.key)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, x.key] : c.filter((k) => k !== x.key)))} /><span>{x.name}</span>
            </label>
          ))}
        </fieldset>
        {canExport && (
          <>
            <p className={v.lead}>{t("listen.hinweis")}</p>
            <Actions>
              <Button variant="primary" isDisabled={busy || !fields.length || !total} onPress={() => run(async () => {
                const r = await api<{ filename: string; csv: string; rows: number }>("/address-entries/export", { method: "POST", body: { filter: body(filter), fields } });
                saveFile(r.filename, r.csv);
                toast.show(t("listen.fertig", { n: r.rows }));
              })}><Download size={18} aria-hidden />{t("listen.herunterladen", { n: total })}</Button>
            </Actions>
          </>
        )}
        {canManage && (
          <div className={m.add}>
            <Field label={t("listen.name")} hint={t(filter.q.trim() ? "listen.nameHinweisSuche" : "listen.nameHinweis")} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            <Actions>
              <Button isDisabled={busy || !name.trim() || !fields.length} onPress={save}>{t("listen.speichern")}</Button>
              {list && <Button variant="plain" isDisabled={busy} onPress={remove}>{t("listen.loeschen")}</Button>}
            </Actions>
          </div>
        )}
        <div className={m.add}><Actions><Button onPress={onClose}>{t("schliessen")}</Button></Actions></div>
      </Surface>
    </Section>
  );
}

const KINDS = ["type", "area-add", "area-end", "label-add", "label-remove", "field"] as const;
interface BulkResult { applied: boolean; selected: number; count: number; checksum: string }

/** Eine Änderung für alle Einträge der Auswahl. Erst die Vorschau zeigt, wie viele es betrifft; ihre Prüfsumme gehört zum Übernehmen. */
export function BulkPanel({ filter, settings, today, onClose, onDone }: { filter: ListFilter; settings: MemberSettings; today: string; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("mitglieder");
  const toast = useToast();
  const items = { type: open(settings.types), area: open(settings.areas), label: open(settings.labels), field: open(settings.fields) };
  const kinds = KINDS.filter((k) => items[k.split("-")[0] as keyof typeof items].length > 0);
  const [kind, setKind] = useState<(typeof KINDS)[number]>(kinds[0] ?? "type");
  const [fieldId, setFieldId] = useState(items.field[0]?.id ?? "");
  const [preview, setPreview] = useState<{ result: BulkResult; change: BulkChange } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const what = kind.split("-")[0] as keyof typeof items;
  const chosen = JSON.stringify(body(filter));
  // Andere Auswahl oder andere Angaben: Die Vorschau gilt nicht mehr, auch keine, die noch unterwegs ist.
  const run = useRef(0);
  const reset = useCallback(() => { run.current++; setPreview(null); }, []);
  useEffect(reset, [chosen, reset]);

  function change(f: FormData): BulkChange {
    const id = String(f.get("id"));
    switch (kind) {
      case "type": return { kind, typeId: id, validFrom: String(f.get("day")) };
      case "area-add": return { kind, areaId: id, validFrom: String(f.get("day")) };
      case "area-end": return { kind, areaId: id, validTo: String(f.get("day")) };
      case "label-add": return { kind, labelId: id, until: textOf(f, "day") };
      case "label-remove": return { kind, labelId: id };
      case "field": return { kind, fieldId: id, value: extraBody(f, settings.fields.filter((x) => x.id === id), {})[id] ?? null };
    }
  }
  async function send(c: BulkChange, checksum?: string) {
    setBusy(true); setError("");
    const mine = run.current;
    try {
      const result = await api<BulkResult>("/address-entries/bulk", { method: "POST", body: { filter: body(filter), change: c, ...(checksum ? { checksum } : {}) } });
      if (result.applied) { toast.show(t("sammeln.fertig", { n: result.count })); onDone(); onClose(); } else if (mine === run.current) setPreview({ result, change: c });
    } catch (e) { if (e instanceof ApiError && e.status === 409) setPreview(null); setError((e as Error).message); }
    setBusy(false);
  }
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void send(change(new FormData(e.currentTarget))); };
  const dated = kind !== "label-remove" && kind !== "field";
  return (
    <Section title={t("sammeln.titel")}>
      <p className={v.lead}>{t("sammeln.text")}</p>
      <Surface as="form" className={v.form} onSubmit={submit} onChange={reset} aria-label={t("sammeln.titel")}>
        <SelectField label={t("sammeln.was")} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {kinds.map((k) => <option key={k} value={k}>{t(`sammeln.art.${k}`)}</option>)}
        </SelectField>
        <div className={v.two}>
          <SelectField key={`id-${what}`} label={t(({ type: "mitgliedsart", area: "abteilung", label: "kennzeichen", field: "sammeln.feld" } as const)[what])} name="id" {...(what === "field" ? { value: fieldId, onChange: (e) => setFieldId(e.target.value) } : {})}>
            {items[what].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </SelectField>
          {dated && <Field key={`day-${kind}`} label={t(kind === "area-end" ? "letzterTag" : kind === "label-add" ? "feld.ende" : "sammeln.beginn")} name="day" type="date" required={kind !== "label-add"} defaultValue={kind === "label-add" ? "" : today} />}
          {kind === "field" && <ExtraFields key={`value-${fieldId}`} fields={settings.fields.filter((x) => x.id === fieldId)} values={{}} />}
        </div>
        <p className={v.lead}>{t(`sammeln.hinweis.${kind}`)}</p>
        {error && <Notice tone="error">{error}</Notice>}
        <div aria-live="polite">{preview && <Notice tone={preview.result.count ? "warning" : "info"}>{t("sammeln.vorschau", { n: preview.result.count, von: preview.result.selected })}</Notice>}</div>
        <Actions>
          {preview?.result.count ? <Button variant="primary" isDisabled={busy} onPress={() => void send(preview.change, preview.result.checksum)}>{t("sammeln.uebernehmen", { n: preview.result.count })}</Button>
            : <Button variant="primary" type="submit" isDisabled={busy}>{t("sammeln.pruefen")}</Button>}
          <Button onPress={onClose}>{t("schliessen")}</Button>
        </Actions>
      </Surface>
    </Section>
  );
}
