"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Loading, LoadError, Notice, Section, Segmented, Surface, Toggle, useToast, WhoSees } from "../../lib/ui";
import k from "./kader.module.css";

interface Options { teams: { id: string; name: string }[]; fields: { key: string; part: "player" | "staff"; allowed: boolean }[] }

/** Vorauswahl beim ersten Öffnen: was eine Mannschaftsliste meistens braucht. */
const DEFAULT = ["last_name", "first_name", "number", "position", "staff_name", "staff_role"];

/**
 * #95: Kader und Trainerstab eines Teams oder der ganzen Abteilung als CSV. Nur Felder, die die Person sehen darf
 * (entscheidet der Server, nicht verfügbare stehen nicht zur Auswahl). Datei mit „;“ und UTF-8 für Tabellenkalkulationen.
 */
export function KaderExport({ teamId, areaId, areaName }: { teamId: string; areaId: string | null; areaName: string | null }) {
  const tr = useTranslations("kader.export");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"team" | "area">("team");
  const [opts, setOpts] = useState<Options | null>(null);
  const [chosen, setChosen] = useState<string[]>(DEFAULT);
  const [error, setError] = useState("");
  const query = scope === "area" && areaId ? `areaId=${areaId}` : `teamId=${teamId}`;

  useEffect(() => { setScope("team"); }, [teamId]);
  const load = useCallback(() => {
    setOpts(null); setError("");
    api<Options>(`/roster-export/options?${query}`).then(setOpts).catch((e) => setError(e.message));
  }, [query]);
  useEffect(() => { if (open) load(); }, [open, load]);

  const allowed = new Set(opts?.fields.filter((f) => f.allowed).map((f) => f.key) ?? []);
  const fields = chosen.filter((x) => allowed.has(x));
  const toggle = (key: string, on: boolean) => setChosen((c) => (on ? [...c.filter((x) => x !== key), key] : c.filter((x) => x !== key)));

  async function run() {
    setError("");
    try {
      // Reihenfolge der Spalten wie in der Liste unten, nicht in der Reihenfolge des Anklickens.
      const ordered = (opts?.fields ?? []).map((f) => f.key).filter((x) => fields.includes(x));
      const r = await api<{ filename: string; csv: string; rows: number }>(`/roster-export?${query}&fields=${ordered.join(",")}`);
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.show(tr("fertig", { count: r.rows }));
    } catch (e: any) { setError(e.message); }
  }

  if (!open) return <Actions><Button onPress={() => setOpen(true)}><Download size={18} aria-hidden />{tr("oeffnen")}</Button></Actions>;
  const part = (p: "player" | "staff") => (opts?.fields ?? []).filter((f) => f.part === p && f.allowed);
  return (
    <Section title={tr("titel")}>
      {error && (opts ? <Notice tone="error">{error}</Notice> : <LoadError onRetry={load}>{error}</LoadError>)}
      {!opts && !error && <Loading />}
      {areaId && (
        <Segmented<"team" | "area"> label={tr("umfang")} value={scope} onChange={setScope}
          options={[{ id: "team", label: tr("diesesTeam") }, { id: "area", label: tr("ganzeAbteilung", { name: areaName ?? "" }) }]} />
      )}
      {opts && (
        <>
          {scope === "area" && <p className={k.exportHint}>{tr("teamsDerAbteilung", { teams: opts.teams.map((t) => t.name).join(", ") })}</p>}
          <div className={k.exportParts}>
            {(["player", "staff"] as const).map((p) => (
              <Surface key={p}>
                <h3 className={k.exportHead}>{p === "player" ? tr("spieler") : tr("trainerstab")}</h3>
                {part(p).map((f) => <Toggle key={f.key} label={tr(`feld.${f.key as "team"}`)} checked={chosen.includes(f.key)} onChange={(on) => toggle(f.key, on)} />)}
              </Surface>
            ))}
          </div>
        </>
      )}
      <Actions>
        {opts && <Button variant="primary" onPress={run} isDisabled={fields.length === 0}><Download size={18} aria-hidden />{tr("herunterladen")}</Button>}
        <Button onPress={() => setOpen(false)}>{tr("schliessen")}</Button>
      </Actions>
      <WhoSees>{tr("werSieht")}</WhoSees>
    </Section>
  );
}
