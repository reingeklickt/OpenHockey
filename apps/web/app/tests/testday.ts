import { testResult, type TestPick } from "@openhockey/shared";
import { appLocale } from "../../lib/locale";

/** M16 Teil B: Antwort von GET /test-days/:id (Plan docs/M16-Plan.md). */
export interface DayTest {
  key: string; name: string; short: string; unit: string | null; valueType: string; better: "higher" | "lower" | "none";
  attempts: number; pick: TestPick; min: number | null; max: number | null; decimals: number; archived: boolean;
}
export interface DayPlayer { id: string; firstName: string; lastName: string; number: number | null }
export interface DayResult { playerId: string; key: string; attempt: number; value: number; revision: number }
export interface DayResponse {
  day: { id: string; teamId: string; teamName: string; name: string; heldOn: string; closed: boolean; /** Kalendertag des Termins, null ohne Termin (#382). */ eventDay?: string | null };
  tests: DayTest[]; players: DayPlayer[]; results: DayResult[]; cleared?: Omit<DayResult, "value">[]; canManage: boolean; canRecord: boolean;
}

export const cellKey = (playerId: string, key: string, attempt: number) => `${playerId}|${key}|${attempt}`;
export const playerName = (p: DayPlayer) => `${p.firstName} ${p.lastName}`.trim();

/** Zahl mit Dezimalkomma und den Nachkommastellen des Tests. */
export function fmtValue(v: number | null | undefined, t: Pick<DayTest, "decimals" | "valueType">): string {
  if (v === null || v === undefined) return "";
  const d = t.valueType === "count" ? 0 : t.decimals;
  return v.toLocaleString(appLocale(), { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 2), useGrouping: false });
}

/** Eingabe „12,3“ oder „12.3“ -> Zahl; leer -> null; sonst NaN. */
export function parseInput(v: string): number | null {
  const t = v.trim();
  if (t === "") return null;
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : Number.NaN;
}

/** Gezählter Wert eines Spielers in einem Test (eine Quelle mit dem Server: `testResult`). */
export function counted(values: Map<string, { value: number }>, playerId: string, t: DayTest): number | null {
  const vs: number[] = [];
  for (let n = 1; n <= t.attempts; n++) { const v = values.get(cellKey(playerId, t.key, n)); if (v) vs.push(v.value); }
  return testResult(vs, t.pick, t.better);
}

export const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
