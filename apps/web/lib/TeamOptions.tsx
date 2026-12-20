import { useTranslations } from "next-intl";
/**
 * M14: Optionen einer Teamauswahl, nach Abteilung (im Code: area) gruppiert (optgroup), sobald ein Team eine hat.
 * Erwartet die Teams schon in Vereinsreihenfolge (Abteilung, dann Name), wie `/me` sie liefert.
 */
export function TeamOptions({ teams }: { teams: { id: string; name: string; areaName?: string | null }[] }) {
  const tr = useTranslations("teamAuswahl");
  if (!teams.some((t) => t.areaName)) return <>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</>;
  const groups: { label: string; teams: typeof teams }[] = [];
  for (const t of teams) {
    const label = t.areaName ?? tr("ohneAbteilung");
    const g = groups.find((x) => x.label === label) ?? (groups.push({ label, teams: [] }), groups.at(-1)!);
    g.teams.push(t);
  }
  return <>{groups.map((g) => <optgroup key={g.label} label={g.label}>{g.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}</>;
}
