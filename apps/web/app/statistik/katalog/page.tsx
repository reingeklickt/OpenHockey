"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Plus } from "lucide-react";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, Field, GroupedList, Loading, Notice, Row, Section, SelectField, Segmented, Shell, Surface, useToast, WhoSees } from "../../../lib/ui";
import st from "../statistik.module.css";

interface Metric { key: string; name: string; short: string; unit: string | null; valueType: string; scope: string; origin: string; standard: boolean; archived: boolean }
type Scope = "player" | "goalie" | "team";
const SCOPE_DE: Record<Scope, string> = { player: "Feldspieler", goalie: "Torhüter", team: "Team" };
const ORIGIN_DE: Record<string, string> = { event: "aus Ereignissen", computed: "berechnet", recorded: "erfasst", adapter: "von außen" };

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
  const me = useMe();
  const toast = useToast();
  const [list, setList] = useState<Metric[] | null>(null);
  const [scope, setScope] = useState<Scope>("player");
  const [edit, setEdit] = useState<Record<string, { name: string; short: string }>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ metrics: Metric[] }>("/metrics").then((d) => setList(d.metrics)).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function patch(m: Metric, body: object, done: string) {
    setError("");
    try { await api(`/metrics/${m.key}`, { method: "PATCH", body }); toast.show(done); setEdit((x) => { const n = { ...x }; delete n[m.key]; return n; }); await load(); } catch (e: any) { setError(e.message); }
  }

  const back = <a href="/statistik" className={st.back}><ChevronLeft size={18} aria-hidden />Zur Statistik</a>;
  if (me && !me.canManageMetrics) return <Shell title="Werte der Statistik">{back}<Notice tone="info">Den Wertekatalog pflegt der Admin des Vereins.</Notice></Shell>;
  const shown = list?.filter((m) => m.scope === scope) ?? [];

  return (
    <Shell title="Werte der Statistik">
      {back}
      <p className={st.lead}>Die üblichen Werte im Eishockey sind fest; du kannst sie umbenennen oder ausblenden. Eigene Werte legst du unten an.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className={st.toolbar}><Segmented label="Bereich" options={(["player", "goalie", "team"] as const).map((id) => ({ id, label: SCOPE_DE[id] }))} value={scope} onChange={setScope} /></div>
      {!list ? <Loading lines={6} /> : (
        <GroupedList title={SCOPE_DE[scope]}>
          {shown.map((m) => {
            const e = edit[m.key];
            return (
              <Row key={m.key} sub={`${m.short} · ${m.standard ? "Standard" : "eigener Wert"} · ${ORIGIN_DE[m.origin] ?? m.origin}${m.archived ? " · ausgeblendet" : ""}`}
                value={!e ? (
                  <Actions>
                    <Button variant="plain" aria-label={`${m.name} umbenennen`} onPress={() => setEdit({ ...edit, [m.key]: { name: m.name, short: m.short } })}>Umbenennen</Button>
                    <Button variant="plain" aria-label={`${m.name} ${m.archived ? "einblenden" : "ausblenden"}`} onPress={() => patch(m, { archived: !m.archived }, m.archived ? "Wert wieder eingeblendet." : "Wert ausgeblendet.")}>{m.archived ? "Einblenden" : "Ausblenden"}</Button>
                  </Actions>
                ) : undefined}>
                {e ? (
                  <div className={st.inlineForm}>
                    <Field label="Name" value={e.name} maxLength={80} onChange={(x) => setEdit({ ...edit, [m.key]: { ...e, name: x.target.value } })} />
                    <Field label="Kürzel" value={e.short} maxLength={8} onChange={(x) => setEdit({ ...edit, [m.key]: { ...e, short: x.target.value } })} />
                    <Actions>
                      <Button variant="primary" isDisabled={!e.name.trim() || !e.short.trim()} onPress={() => patch(m, { name: e.name.trim(), short: e.short.trim() }, "Gespeichert.")}>Speichern</Button>
                      <Button variant="plain" onPress={() => setEdit((x) => { const n = { ...x }; delete n[m.key]; return n; })}>Abbrechen</Button>
                    </Actions>
                  </div>
                ) : m.name}
              </Row>
            );
          })}
        </GroupedList>
      )}
      <NewMetric onCreated={load} />
      <WhoSees>Den Katalog pflegt der Admin (oder eine Gruppe mit diesem Recht). Ausgeblendete Werte zählen weiter, damit alte Zahlen stimmen; sie stehen nur nicht mehr zur Auswahl.</WhoSees>
    </Shell>
  );
}

function NewMetric({ onCreated }: { onCreated: () => void }) {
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
    if (key.length < 3) { setError("Bitte einen Namen mit Buchstaben angeben."); return; }
    const definition = kind === "tally"
      ? (scope === "team" ? { kind: "event_count", type: "tally", tallyKey: key } : { kind: "event_count", type: "tally", role: ["actor"], tallyKey: key })
      : { kind: "recorded", agg };
    setSaving(true); setError("");
    try {
      await api("/metrics", { method: "POST", body: { key, name: name.trim(), short: short.trim(), valueType: kind === "tally" ? "count" : valueType, scope, definition, unit: kind === "recorded" && valueType === "time" ? "min" : null } });
      toast.show("Wert angelegt.");
      setName(""); setShort("");
      onCreated();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <Section title="Eigenen Wert anlegen">
      <Surface as="form" onSubmit={submit} aria-label="Eigenen Wert anlegen">
        {error && <Notice tone="error">{error}</Notice>}
        <Segmented label="Art" fill value={kind} onChange={setKind} options={[{ id: "tally", label: "Eigener Knopf" }, { id: "recorded", label: "Erfasster Wert" }]} />
        <p className={st.hint}>{kind === "tally" ? "Ein Knopf auf der Live-Seite, der mitzählt (z. B. Checks). Je Team in den Einstellungen der Statistik einschalten." : "Ein Wert, der je Spiel eingetragen wird (z. B. Eiszeit von außen)."}</p>
        <Field label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
        <Field label="Kürzel" hint="Spaltenkopf in der Tabelle, höchstens 8 Zeichen" value={short} maxLength={8} onChange={(e) => setShort(e.target.value)} required />
        <SelectField label="Für" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
          <option value="player">Feldspieler</option><option value="goalie">Torhüter</option>{kind === "tally" && <option value="team">Team</option>}
        </SelectField>
        {kind === "recorded" && <>
          <SelectField label="Wert" value={valueType} onChange={(e) => setValueType(e.target.value as typeof valueType)}>
            <option value="count">Anzahl</option><option value="number">Zahl</option><option value="time">Zeit (Minuten)</option>
          </SelectField>
          <SelectField label="Über mehrere Spiele" value={agg} onChange={(e) => setAgg(e.target.value as typeof agg)}>
            <option value="sum">Summe</option><option value="avg">Durchschnitt</option>
          </SelectField>
        </>}
        <Actions><Button type="submit" variant="primary" isDisabled={saving || !name.trim() || !short.trim()}><Plus size={18} aria-hidden />Anlegen</Button></Actions>
      </Surface>
    </Section>
  );
}
