"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Plus } from "lucide-react";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, Field, GroupedList, Loading, LoadError, Notice, Row, Section, SelectField, Segmented, Shell, Surface, useToast, WhoSees } from "../../../lib/ui";
import st from "../statistik.module.css";
import { localizedAt } from "../../../lib/labels";

interface Metric { key: string; name: string; short: string; unit: string | null; valueType: string; scope: string; origin: string; standard: boolean; archived: boolean }
type Scope = "player" | "goalie" | "team";
const ORIGIN_DE = localizedAt("statistik.katalog.originDe", ["event", "computed", "recorded", "adapter"] as const) as Readonly<Record<string, string>>;

/** Schlüssel aus dem Namen: Kleinbuchstaben, Umlaute ausgeschrieben, sonst _ (wie die API es verlangt). */
function keyFrom(name: string) {
  const k = name.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `v_${k}`.slice(0, 40).replace(/_+$/, "");
}

/**
 * M15 Teil C: Wertekatalog des Vereins (`metric:manage`). Standardwerte (übliche Eishockey-Statistik) nur umbenennen oder ausblenden,
 * eigene Werte anlegen: ein eigener Knopf für die Live-Erfassung oder ein erfasster Wert.
 */
export default function Katalog() {
  const t = useTranslations("statistik.katalog");
  const me = useMe();
  const toast = useToast();
  const [list, setList] = useState<Metric[] | null>(null);
  const [scope, setScope] = useState<Scope>("player");
  const [edit, setEdit] = useState<Record<string, { name: string; short: string }>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<{ metrics: Metric[] }>("/metrics").then((d) => setList(d.metrics)).catch((e) => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);

  async function patch(m: Metric, body: object, done: string) {
    setError("");
    try { await api(`/metrics/${m.key}`, { method: "PATCH", body }); toast.show(done); setEdit((x) => { const n = { ...x }; delete n[m.key]; return n; }); await load(); } catch (e: any) { setError(e.message); }
  }

  const back = <a href="/statistik" className={st.back}><ChevronLeft size={18} aria-hidden />{t("zurStatistik")}</a>;
  if (me && !me.canManageMetrics) return <Shell title={t("werteDerStatistik")}>{back}<Notice tone="info">{t("denWertekatalogPflegtDer")}</Notice></Shell>;
  const shown = list?.filter((m) => m.scope === scope) ?? [];

  return (
    <Shell title={t("werteDerStatistik")}>
      {back}
      <p className={st.lead}>{t("dieUeblichenWerteIm")}</p>
      {error && list && <Notice tone="error">{error}</Notice>}
      <div className={st.toolbar}><Segmented label={t("bereich")} options={(["player", "goalie", "team"] as const).map((id) => ({ id, label: t(`scopeDe.${id}`) }))} value={scope} onChange={setScope} /></div>
      {!list ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />) : (
        <GroupedList title={t(`scopeDe.${scope}`)}>
          {shown.map((m) => {
            const e = edit[m.key];
            return (
              <Row key={m.key} sub={`${m.short}, ${m.standard ? t("standard") : t("eigenerWert")}, ${ORIGIN_DE[m.origin] ?? m.origin}${m.archived ? t("ausgeblendet") : ""}`}
                value={!e ? (
                  <Actions>
                    <Button variant="plain" aria-label={t("umbenennen2", { name: m.name })} onPress={() => setEdit({ ...edit, [m.key]: { name: m.name, short: m.short } })}>{t("umbenennen")}</Button>
                    <Button variant="plain" aria-label={t(m.archived ? "einblendenName" : "ausblendenName", { name: m.name })} onPress={() => patch(m, { archived: !m.archived }, m.archived ? t("wertWiederEingeblendet") : t("wertAusgeblendet"))}>{m.archived ? t("einblenden") : t("ausblenden")}</Button>
                  </Actions>
                ) : undefined}>
                {e ? (
                  <div className={st.inlineForm}>
                    <Field label={t("name")} value={e.name} maxLength={80} onChange={(x) => setEdit({ ...edit, [m.key]: { ...e, name: x.target.value } })} />
                    <Field label={t("kuerzel")} value={e.short} maxLength={8} onChange={(x) => setEdit({ ...edit, [m.key]: { ...e, short: x.target.value } })} />
                    <Actions>
                      <Button variant="primary" isDisabled={!e.name.trim() || !e.short.trim()} onPress={() => patch(m, { name: e.name.trim(), short: e.short.trim() }, t("gespeichert"))}>{t("speichern")}</Button>
                      <Button variant="plain" onPress={() => setEdit((x) => { const n = { ...x }; delete n[m.key]; return n; })}>{t("abbrechen")}</Button>
                    </Actions>
                  </div>
                ) : m.name}
              </Row>
            );
          })}
        </GroupedList>
      )}
      <NewMetric onCreated={load} />
      <WhoSees>{t("denKatalogPflegtDer")}</WhoSees>
    </Shell>
  );
}

function NewMetric({ onCreated }: { onCreated: () => void }) {
  const t = useTranslations("statistik.katalog");
  const toast = useToast();
  const [kind, setKind] = useState<"tally" | "recorded">("tally");
  const [name, setName] = useState("");
  const [short, setShort] = useState("");
  const [scope, setScope] = useState<"player" | "goalie" | "team">("player");
  const [valueType, setValueType] = useState<"count" | "number" | "time">("count");
  const [agg, setAgg] = useState<"sum" | "avg">("sum");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const key = keyFrom(name);
    if (key.length < 3) { setError(t("bitteEinenNamenMit")); return; }
    const definition = kind === "tally"
      ? (scope === "team" ? { kind: "event_count", type: "tally", tallyKey: key } : { kind: "event_count", type: "tally", role: ["actor"], tallyKey: key })
      : { kind: "recorded", agg };
    setSaving(true); setError("");
    try {
      await api("/metrics", { method: "POST", body: { key, name: name.trim(), short: short.trim(), valueType: kind === "tally" ? "count" : valueType, scope, definition, unit: kind === "recorded" && valueType === "time" ? "min" : null } });
      toast.show(t("wertAngelegt"));
      setName(""); setShort("");
      onCreated();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <Section title={t("eigenenWertAnlegen")}>
      <Surface as="form" onSubmit={submit} aria-label={t("eigenenWertAnlegen")}>
        {error && <Notice tone="error">{error}</Notice>}
        <Segmented label={t("art")} fill value={kind} onChange={setKind} options={[{ id: "tally", label: t("eigenerKnopf") }, { id: "recorded", label: t("erfassterWert") }]} />
        <p className={st.hint}>{kind === "tally" ? t("einKnopfAufDer") : t("einWertDerJe")}</p>
        <Field label={t("name")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
        <Field label={t("kuerzel")} hint={t("spaltenkopfInDerTabelle")} value={short} maxLength={8} onChange={(e) => setShort(e.target.value)} required />
        <SelectField label={t("fuer")} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
          <option value="player">{t("feldspieler")}</option><option value="goalie">{t("torhueter")}</option>{kind === "tally" && <option value="team">{t("team")}</option>}
        </SelectField>
        {kind === "recorded" && <>
          <SelectField label={t("wert")} value={valueType} onChange={(e) => setValueType(e.target.value as typeof valueType)}>
            <option value="count">{t("anzahl")}</option><option value="number">{t("zahl")}</option><option value="time">{t("zeitMinuten")}</option>
          </SelectField>
          <SelectField label={t("ueberMehrereSpiele")} value={agg} onChange={(e) => setAgg(e.target.value as typeof agg)}>
            <option value="sum">{t("summe")}</option><option value="avg">{t("durchschnitt")}</option>
          </SelectField>
        </>}
        <Actions><Button type="submit" variant="primary" isDisabled={saving || !name.trim() || !short.trim()}><Plus size={18} aria-hidden />{t("anlegen")}</Button></Actions>
      </Surface>
    </Section>
  );
}
