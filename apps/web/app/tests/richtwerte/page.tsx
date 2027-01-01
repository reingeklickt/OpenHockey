"use client";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { TARGET_AGE, TEST_GROUPS, type AgeClass, type TestGroup } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, Field, Loading, LoadError, Notice, Section, Segmented, SelectField, Shell, SrOnly, Surface, Toggle, useToast, WhoSees, TableScroll } from "../../../lib/ui";
import { fmtNumber } from "../../../lib/tests/TestHistory";
import { TEST_GROUP_L } from "../../../lib/labels";
import { TargetsEditor, useTargetDrafts, type CatalogOf, type Target } from "../Targets";
import { Distribution } from "../Distribution";
import { Packages } from "../Packages";
import st from "../tests.module.css";

interface Test { prescribed: boolean; key: string; name: string; short: string; unit: string | null; better: "higher" | "lower"; decimals: number; group: TestGroup | null; archived: boolean; targets: Target[] }
type Catalog = CatalogOf<Test>;
interface ClassDraft { name: string; ageFrom: string; ageTo: string }

const overlaps = (t: { ageFrom: number; ageTo: number }, c: AgeClass) => t.ageFrom <= c.ageTo && c.ageFrom <= t.ageTo;

/**
 * M21 Teil A (docs/M21-Plan.md, 4.3): Übersicht aller Richtwerte als Tabelle Test × Altersklasse, damit man sie findet und vergleicht.
 * Zelle = allgemeiner Richtwert (Ziel, darunter Mindestwert); „+n“ zählt eigene Richtwerte für Position oder Bereich.
 * Pflegen (Tabelle anklicken, Altersbezug, Raster der Altersklassen) darf, wer den Testkatalog pflegt (`metric:manage`).
 */
export default function TargetOverview() {
  const t = useTranslations("leistungstests.uebersichtRichtwerte");
  const tl = useTranslations("leistungstests");
  const tn = useTranslations("nav");
  const me = useMe();
  const toast = useToast();
  const [data, setData] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const [classError, setClassError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [classes, setClasses] = useState<ClassDraft[] | null>(null);
  const [saving, setSaving] = useState(false);
  /** Bereich, dessen Richtwerte die Tabelle zeigt (leer = allgemeine). */
  const [area, setArea] = useState("");
  const [onlyPrescribed, setOnlyPrescribed] = useState(false);
  const drafts = useTargetDrafts();
  const editor = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { setError(""); return api<Catalog>("/tests/catalog").then(setData).catch((e) => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (open) editor.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [open]);

  /** `keepDraft`: Der Altersbezug speichert für sich, offene Änderungen an den Altersklassen bleiben stehen (#260). */
  async function saveSettings(body: { ageBasis: "class" | "day"; ageClasses: AgeClass[] | null }, keepDraft = false) {
    if (saving) return;
    setSaving(true); setError(""); setClassError("");
    try {
      await api("/tests/settings", { method: "PUT", body });
      toast.show(t("gespeichert"));
      if (!keepDraft) setClasses(null);
      // Gleich merken: Scheitert das Nachladen, dürfte „Altersklassen speichern“ sonst den alten Altersbezug zurückschreiben.
      setData((d) => d && { ...d, settings: { ...d.settings, ageBasis: body.ageBasis } });
      await load();
    } catch (e: any) { (classes === null ? setError : setClassError)(e.message); }
    finally { setSaving(false); }
  }

  if (me && !me.modules.includes("tests")) return <Shell title={t("titel")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  const tests = (data?.tests ?? []).filter((x) => !x.archived);
  const ageClasses = data?.settings.ageClasses ?? [];
  const current = tests.find((x) => x.key === open);
  const areas = (data?.areas ?? []).filter((x) => tests.some((y) => y.targets.some((z) => z.areaId === x.id)));
  const shown = tests.filter((x) => !onlyPrescribed || x.prescribed);

  return (
    <Shell title={t("titel")} wide back={{ href: "/tests", label: tn("eintrag.tests") }}>
      <p className={st.lead}>{t("lead")}</p>
      {error && data && <Notice tone="error">{error}</Notice>}
      {!data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />) : (
        <>
          {data.canManage && (
            <Section title={t("einstellungen")}>
              <Surface>
                <Segmented label={t("altersbezug")} value={data.settings.ageBasis}
                  options={[{ id: "class", label: t("jahrgang") }, { id: "day", label: t("testtag") }]}
                  onChange={(v) => saveSettings({ ageBasis: v, ageClasses: data.settings.custom ? data.settings.ageClasses : null }, true)} />
                <p className={st.hint}>{data.settings.ageBasis === "class" ? t("jahrgangHinweis") : t("testtagHinweis")}</p>
                {classes === null ? (
                  <Actions>
                    <Button onPress={() => setClasses(ageClasses.map((c) => ({ name: c.name, ageFrom: String(c.ageFrom), ageTo: String(c.ageTo) })))}>{t("klassenBearbeiten")}</Button>
                  </Actions>
                ) : (
                  <>
                    {classes.map((c, i) => (
                      <div key={i} className={st.inlineForm}>
                        <Field label={t("klasseName")} disabled={saving} maxLength={20} value={c.name} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                        <Field label={t("klasseVon")} disabled={saving} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} value={c.ageFrom} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, ageFrom: e.target.value } : x)))} />
                        <Field label={t("klasseBis")} disabled={saving} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} value={c.ageTo} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, ageTo: e.target.value } : x)))} />
                        <Button variant="plain" isDisabled={saving} aria-label={t("klasseEntfernen", { name: c.name })} onPress={() => setClasses(classes.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>
                      </div>
                    ))}
                    {classError && <Notice tone="error">{classError}</Notice>}
                    <Actions>
                      <Button isDisabled={saving} onPress={() => setClasses([...classes, { name: "", ageFrom: "", ageTo: "" }])}><Plus size={18} aria-hidden />{t("klasseHinzu")}</Button>
                      <Button isDisabled={saving} onPress={() => saveSettings({ ageBasis: data.settings.ageBasis, ageClasses: null })}><RotateCcw size={18} aria-hidden />{t("standardRaster")}</Button>
                      <Button variant="primary" isDisabled={saving} onPress={() => saveSettings({
                        ageBasis: data.settings.ageBasis,
                        ageClasses: classes.map((c) => ({ name: c.name.trim(), ageFrom: Number(c.ageFrom), ageTo: Number(c.ageTo) })),
                      })}>{t("klassenSpeichern")}</Button>
                      <Button variant="plain" isDisabled={saving} onPress={() => { setClasses(null); setClassError(""); }}>{t("abbrechen")}</Button>
                    </Actions>
                  </>
                )}
              </Surface>
            </Section>
          )}
          <Section title={t("tabelleTitel")}>
            <p className={st.hint}>{data.canManage ? t("tabelleHinweisPflege") : t("tabelleHinweis")}</p>
            {(areas.length > 0 || tests.some((x) => x.prescribed)) && (
              <div className={st.filter}>
                {areas.length > 0 && (
                  <SelectField label={t("bereich")} value={area} onChange={(e) => setArea(e.target.value)}>
                    <option value="">{t("allgemein")}</option>
                    {areas.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </SelectField>
                )}
                {tests.some((x) => x.prescribed) && <Toggle label={tl("verband.nurVorgaben")} checked={onlyPrescribed} onChange={setOnlyPrescribed} />}
              </div>
            )}
            <TableScroll className={st.tableWrap}>
              <table className={`${st.table} ${st.overview}`}>
                <caption><SrOnly>{t("tabelleTitel")}</SrOnly></caption>
                <thead>
                  <tr>
                    <th scope="col">{t("test")}</th>
                    {ageClasses.map((c) => <th key={c.name} scope="col">{c.name}<span className={st.tries}>{t("spanne", { von: c.ageFrom, bis: c.ageTo })}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {TEST_GROUPS.flatMap((g) => shown.filter((x) => x.group === g).map((x, i) => {
                    const unit = x.unit ? ` ${x.unit}` : "";
                    return (
                      <tr key={x.key}>
                        <th scope="row">
                          {i === 0 && <span className={st.tries}>{TEST_GROUP_L[g]}</span>}
                          {data.canManage
                            ? <button type="button" className={st.cellButton} aria-label={tl("richtwerte.knopfFuer", { test: x.name })} onClick={() => setOpen(x.key)}>{x.name}</button>
                            : x.name}
                          {x.prescribed && <span className={st.tries}>{tl("verband.kennzeichen")}</span>}
                          {drafts.has(x.key) && <span className={st.tries}>{tl("richtwerte.entwurf")}</span>}
                        </th>
                        {ageClasses.map((c) => {
                          const general = x.targets.filter((y) => y.position === "all" && (y.areaId ?? "") === area && overlaps(y, c));
                          const extra = x.targets.filter((y) => (y.position !== "all" || (y.areaId ?? "") !== area) && overlaps(y, c)).length;
                          return (
                            <td key={c.name}>
                              {general.length ? general.map((g) => (
                                <Fragment key={g.ageFrom}>
                                  {general.length > 1 && <span className={st.tries}>{g.ageFrom === g.ageTo ? t("einJahr", { alter: g.ageFrom }) : t("spanne", { von: g.ageFrom, bis: g.ageTo })}</span>}
                                  <span className={st.cellTarget}>{fmtNumber(g.value, x.decimals)}{unit}</span>
                                  {g.minValue !== null && <span className={st.cellMin}>{tl("richtwerte.mindestKurz", { wert: fmtNumber(g.minValue, x.decimals) })}</span>}
                                </Fragment>
                              )) : <span className={st.empty} aria-label={t("keinWert")}>–</span>}
                              {extra > 0 && <span className={st.cellExtra}>{t("weitere", { n: extra })}</span>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </TableScroll>
          </Section>
          {current && (
            <div ref={editor}>
              <Surface>
                <TargetsEditor key={current.key} test={current} ageClasses={ageClasses} areas={data.areas} {...drafts.of(current.key)}
                  onCancel={() => setOpen(null)} onDone={() => { setOpen((now) => (now === current.key ? null : now)); void load(); }} />
              </Surface>
            </div>
          )}
          {data.canManage && <Packages areas={data.areas.filter((x) => !x.archived)} onImported={load} />}
          {data.canManage && <Distribution tests={tests} settingsKey={JSON.stringify(data.settings)} />}
          <WhoSees>{t("wer")}</WhoSees>
        </>
      )}
    </Shell>
  );
}
