"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Field, GroupedList, LoadError, Loading, Notice, Row, Section, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../lib/ui";
import st from "./tests.module.css";

export interface Program { id: string; name: string; ageFrom: number; ageTo: number; keys: string[]; template: boolean; prescribed: boolean }
interface Draft { id: string | null; name: string; ageFrom: string; ageTo: string; keys: string[]; prescribed: boolean }

/**
 * M21 Teil B (docs/M21-Plan.md, 4.6): Testprogramme je Altersklasse. Beim neuen Testtag schlägt OpenHockey das Programm
 * passend zu den Altern im Team vor. Pflegen wie Katalog und Richtwerte (`metric:manage`). Im Katalog ausgeblendete Tests bleiben im
 * Testset, bis jemand sie hier bewusst abwählt (#369). `onChanged`: nach jeder Änderung, damit die Auswahl beim Testtag stimmt.
 */
export function Programs({ tests, onChanged }: { tests: { key: string; name: string; prescribed: boolean; archived: boolean }[]; onChanged: () => void }) {
  const t = useTranslations("leistungstests.programme");
  const tl = useTranslations("leistungstests");
  const toast = useToast();
  const confirm = useConfirm();
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  /** Fehler beim Laden der Liste, getrennt von dem beim Speichern: Nur er bekommt „Erneut versuchen“. */
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const load = useCallback(() => { setLoadError(""); return api<{ programs: Program[] }>("/tests/programs").then((r) => setPrograms(r.programs)).catch((e) => setLoadError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!programs) return <Section title={t("titel")}>{loadError ? <LoadError onRetry={load}>{loadError}</LoadError> : <Loading />}</Section>;
  const known = new Map(tests.map((x) => [x.key, x]));
  const label = (k: string) => { const x = known.get(k); return x && (x.archived ? t("ausgeblendeterTest", { test: x.name }) : x.name); };
  const names = (p: Program) => p.keys.map(label).filter(Boolean).join(", ");
  const allHidden = (p: Program) => p.keys.every((k) => known.get(k)?.archived ?? true);
  /** Im Formular: alle sichtbaren Tests, dazu die ausgeblendeten, die schon im Testset stehen. */
  const original = programs.find((p) => p.id === draft?.id)?.keys ?? [];
  const choices = tests.filter((x) => !x.archived || original.includes(x.key));

  async function save(d: Draft) {
    if (busy.current) return; // zweites Enter, bevor der Knopf gesperrt ist
    busy.current = true; setSaving(true); setError("");
    const body = { name: d.name.trim(), ageFrom: Number(d.ageFrom), ageTo: Number(d.ageTo), prescribed: d.prescribed, keys: d.keys.filter((k) => known.has(k)) };
    try {
      await api(d.id ? `/tests/programs/${d.id}` : "/tests/programs", { method: d.id ? "PUT" : "POST", body });
      toast.show(t("gespeichert"));
      setDraft(null);
      onChanged();
      void load();
    } catch (e: any) { setError(e.message); } finally { busy.current = false; setSaving(false); }
  }

  async function remove(p: Program) {
    if (!(await confirm({ title: t("loeschenTitel", { name: p.name }), message: t("loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/tests/programs/${p.id}`, { method: "DELETE" }); toast.show(t("geloescht")); onChanged(); void load(); }
    catch (e: any) { setError(e.message); }
  }

  return (
    <Section title={t("titel")}>
      <p className={st.hint}>{t("hinweis")}</p>
      {error && !draft && <Notice tone="error">{error}</Notice>}
      {loadError && <LoadError onRetry={load}>{loadError}</LoadError>}
      <GroupedList footer={<WhoSees>{t("werSieht")}</WhoSees>}>
        {programs.map((p) => (
          <Row key={p.id} sub={`${p.prescribed ? `${tl("verband.kennzeichen")}, ` : ""}${t("zeile", { von: p.ageFrom, bis: p.ageTo, tests: names(p) })}${allHidden(p) ? `. ${t("alleAusgeblendet")}` : ""}`} value={!draft ? (
            <Actions>
              <Button variant="plain" aria-label={t("bearbeitenFuer", { name: p.name })} onPress={() => { setError(""); setDraft({ id: p.id, name: p.name, ageFrom: String(p.ageFrom), ageTo: String(p.ageTo), keys: p.keys, prescribed: p.prescribed }); }}>{t("bearbeiten")}</Button>
              <Button variant="plain" aria-label={t("loeschenFuer", { name: p.name })} onPress={() => remove(p)}>{t("loeschen")}</Button>
            </Actions>
          ) : undefined}>{p.name}</Row>
        ))}
      </GroupedList>
      {!draft && <Actions><Button onPress={() => { setError(""); setDraft({ id: null, name: "", ageFrom: "9", ageTo: "10", keys: [], prescribed: false }); }}><Plus size={18} aria-hidden />{t("neu")}</Button></Actions>}
      {draft && (
        <Surface as="form" aria-label={draft.id ? t("bearbeiten") : t("neu")} onSubmit={(ev: React.FormEvent<HTMLFormElement>) => { ev.preventDefault(); void save(draft); }}>
          <h3 className={st.formTitle}>{draft.id ? t("bearbeitenFuer", { name: draft.name }) : t("neu")}</h3>
          <div className={st.grid}>
            <Field label={t("name")} value={draft.name} maxLength={80} required disabled={saving} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <Field label={t("alterVon")} type="number" inputMode="numeric" min={3} max={99} required disabled={saving} value={draft.ageFrom} onChange={(e) => setDraft({ ...draft, ageFrom: e.target.value })} />
            <Field label={t("alterBis")} type="number" inputMode="numeric" min={3} max={99} required disabled={saving} value={draft.ageTo} onChange={(e) => setDraft({ ...draft, ageTo: e.target.value })} />
          </div>
          <Toggle label={tl("verband.vorgegeben")} hint={tl("verband.vorgegebenHinweis")} checked={draft.prescribed} disabled={saving} onChange={(on) => setDraft({ ...draft, prescribed: on })} />
          <div className={st.picker}>
            {choices.map((x) => (
              <Toggle key={x.key} label={x.name} disabled={saving} checked={draft.keys.includes(x.key)}
                hint={[x.archived ? t("imKatalogAusgeblendet") : "", x.prescribed ? tl("verband.kennzeichen") : ""].filter(Boolean).join(", ") || undefined}
                onChange={(on) => setDraft({ ...draft, keys: on ? [...draft.keys, x.key] : draft.keys.filter((k) => k !== x.key) })} />
            ))}
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions>
            <Button type="submit" variant="primary" isDisabled={saving || !draft.name.trim() || !draft.keys.length}>{saving ? t("speichertGerade") : t("speichern")}</Button>
            <Button variant="plain" isDisabled={saving} onPress={() => { setError(""); setDraft(null); }}>{t("abbrechen")}</Button>
          </Actions>
        </Surface>
      )}
    </Section>
  );
}
