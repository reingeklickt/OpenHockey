import { z } from "zod";
import { ageOn } from "./permissions";
import { daySchema } from "./schemas";
import type { Gender } from "./members";

/** M27 Teil E: Mitgliederzahlen und Bestandsmeldung (docs/Mitglieder-Plan.md, Abschnitt 7). Gezählt werden Personen mit laufender Mitgliedschaft, keine Organisationen. */
export const AGE_GROUPS = ["0-6", "7-14", "15-18", "19-26", "27-40", "41-60", "61+"] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];
/** Werte darunter hält OpenHockey nicht fest, damit niemand erkennbar bleibt. */
const FIGURES_MIN = 3;
/** `null` = 1 oder 2. */
export const hideSmall = (n: number) => (n > 0 && n < FIGURES_MIN ? null : n);
/**
 * Dasselbe für alle Werte eines Merkmals. Weil sie zusammen den Bestand ergeben, ließe sich ein einzelner verdeckter Wert ausrechnen. Deshalb
 * verdeckt OpenHockey weitere, vom kleinsten an, bis mindestens zwei fehlen und ihre Summe mehrere Aufteilungen zulässt.
 * Reicht auch das Verdecken aller Werte nicht (fünf Mitglieder in fünf Altersgruppen), fehlt das Merkmal ganz.
 */
export function hideSmallGroup(of: Readonly<Record<string, number>>): Record<string, number | null> {
  const sorted = Object.entries(of).sort((a, b) => a[1] - b[1]);
  const open = (n: number) => n >= 2 && sorted.slice(0, n).reduce((sum, [, x]) => sum + x, 0) > n + 1;
  let hidden = sorted.filter(([, n]) => hideSmall(n) === null).length;
  if (hidden) while (hidden < sorted.length && !open(hidden)) hidden++;
  if (hidden && !open(hidden)) return {};
  return Object.fromEntries(sorted.map(([k, n], i) => [k, i < hidden ? null : n]));
}
/** Bis zu diesem Tag (MM-TT) werden die Zahlen zum 1. Januar neu gerechnet, weil die Geschäftsstelle im Januar nachträgt. */
export const FIGURES_OPEN_UNTIL = "03-31";
/** Entsteht der Stand erst später im Jahr, bleibt er so viele Tage offen, damit der Verein seine Kartei einlesen kann. */
export const FIGURES_OPEN_DAYS = 90;
/** „Nicht angegeben“ bei Alter, Geschlecht und Abteilung. */
export const NONE = "none";
export const FIGURE_DIMENSIONS = ["total", "age", "gender", "type", "area", "flow"] as const;
export type FigureDimension = (typeof FIGURE_DIMENSIONS)[number];

interface Period { from: string; to: string | null }
export interface FigurePerson {
  id: string; name: string; birthDate: string | null; gender: Gender | null;
  memberships: (Period & { typeId: string })[]; areas: (Period & { areaId: string })[];
}
/** Der letzte Tag zählt noch mit. */
const covers = (p: Period, day: string) => p.from <= day && (p.to === null || p.to >= day);
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
export const memberOn = (p: FigurePerson, day: string) => p.memberships.some((m) => covers(m, day));

export function ageGroup(birthDate: string, on: string): AgeGroup {
  const age = ageOn(new Date(birthDate), new Date(on));
  return AGE_GROUPS[[6, 14, 18, 26, 40, 60].findIndex((max) => age <= max)] ?? "61+";
}

export interface Figures { total: number; age: Record<string, number>; gender: Record<string, number>; type: Record<string, number>; area: Record<string, number> }
/** Zahlen zu einem Tag. Wer in mehreren Abteilungen ist, zählt in jeder. */
export function figuresOn(people: readonly FigurePerson[], on: string): Figures {
  const out: Figures = { total: 0, age: {}, gender: {}, type: {}, area: {} };
  const add = (of: Record<string, number>, key: string) => { of[key] = (of[key] ?? 0) + 1; };
  for (const p of people) {
    const m = p.memberships.find((x) => covers(x, on));
    if (!m) continue;
    out.total++;
    add(out.age, p.birthDate ? ageGroup(p.birthDate, on) : NONE);
    add(out.gender, p.gender ?? NONE);
    add(out.type, m.typeId);
    const areas = new Set(p.areas.filter((x) => covers(x, on)).map((x) => x.areaId));
    for (const a of areas.size ? areas : [NONE]) add(out.area, a);
  }
  return out;
}

/** Ein- und Austritte eines Kalenderjahrs, in Personen. Ein Wechsel der Mitgliedsart ohne Lücke ist weder das eine noch das andere. */
export function flowOf(people: readonly FigurePerson[], year: number): { joined: number; left: number } {
  const inYear = (day: string) => day.startsWith(`${year}-`);
  let joined = 0, left = 0;
  for (const p of people) {
    if (p.memberships.some((m) => inYear(m.from) && !memberOn(p, shift(m.from, -1)))) joined++;
    if (p.memberships.some((m) => m.to !== null && m.to < "9999-12-31" && inYear(m.to) && !memberOn(p, shift(m.to, 1)))) left++;
  }
  return { joined, left };
}

export const JUBILEES: readonly number[] = [10, 20, 25, 30, 40, 50, 60, 70, 75, 80];
const roundAge = (age: number) => age === 18 || (age >= 20 && age % 10 === 0) || (age >= 65 && age % 5 === 0);
export interface Anniversary { id: string; name: string; on: string; years: number }
/** Jahrestag in einem Jahr. Wer am 29. Februar geboren oder eingetreten ist, steht außerhalb von Schaltjahren am 1. März. */
const anniversary = (day: string, year: number) => {
  const d = new Date(`${year}-${day.slice(5)}T00:00:00Z`);
  return Number.isNaN(+d) ? `${year}-03-01` : d.toISOString().slice(0, 10);
};
/** Runde Geburtstage ab 18 und Jubiläen eines Jahres, nur wer an dem Tag Mitglied ist. Jubiläen zählen ab dem ersten Eintritt; `gap`: dazwischen war die Mitgliedschaft unterbrochen. */
export function anniversariesIn(people: readonly FigurePerson[], year: number): { birthdays: Anniversary[]; jubilees: (Anniversary & { gap: boolean })[] } {
  const birthdays: Anniversary[] = [], jubilees: (Anniversary & { gap: boolean })[] = [];
  for (const p of people) {
    const age = p.birthDate ? year - Number(p.birthDate.slice(0, 4)) : 0;
    if (p.birthDate && roundAge(age)) { const on = anniversary(p.birthDate, year); if (memberOn(p, on)) birthdays.push({ id: p.id, name: p.name, on, years: age }); }
    const spans = [...p.memberships].sort((a, b) => a.from.localeCompare(b.from)), first = spans[0]?.from;
    const years = first ? year - Number(first.slice(0, 4)) : 0;
    if (first && JUBILEES.includes(years)) {
      const on = anniversary(first, year);
      if (memberOn(p, on)) jubilees.push({ id: p.id, name: p.name, on, years, gap: spans.some((m) => m.from > first && m.from <= on && !memberOn(p, shift(m.from, -1))) });
    }
  }
  const byDay = (a: Anniversary, b: Anniversary) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name, "de");
  return { birthdays: birthdays.sort(byDay), jubilees: jubilees.sort(byDay) };
}

// ---------- Bestandsmeldung ----------

/** Eine Zeile der Meldung: A = jede Person einmal, B = je Fachverband. */
export interface ReportLine { kind: "A" | "B"; code: string; year: number; m: number; w: number; d: number; o: number }
export interface ReportGaps { birthDate: { id: string; name: string }[]; gender: { id: string; name: string }[]; federation: { id: string; name: string }[] }
/**
 * Bestand zum Stichtag je Geburtsjahrgang. `codes`: Nummer des Fachverbands je Abteilung. Ohne Geburtsdatum gibt es keinen Jahrgang, die Person
 * fehlt dann in der Meldung; ohne Geschlecht zählt sie als „ohne Angabe“. `gaps` nennt beide und alle ohne Abteilung mit Fachverband.
 */
export function stockReport(people: readonly FigurePerson[], on: string, codes: ReadonlyMap<string, string>): { lines: ReportLine[]; gaps: ReportGaps } {
  const lines = new Map<string, ReportLine>(), gaps: ReportGaps = { birthDate: [], gender: [], federation: [] };
  const column = { m: "m", f: "w", d: "d" } as const;
  for (const p of people) {
    if (!memberOn(p, on)) continue;
    const who = { id: p.id, name: p.name }, mine = new Set(p.areas.filter((a) => covers(a, on)).flatMap((a) => codes.get(a.areaId) ?? []));
    if (!p.birthDate) gaps.birthDate.push(who);
    if (!p.gender) gaps.gender.push(who);
    if (!mine.size) gaps.federation.push(who);
    if (!p.birthDate) continue;
    const year = Number(p.birthDate.slice(0, 4));
    for (const [kind, code] of [["A", ""], ...[...mine].map((c) => ["B", c])] as ["A" | "B", string][]) {
      const key = `${kind}|${code}|${year}`, line = lines.get(key) ?? { kind, code, year, m: 0, w: 0, d: 0, o: 0 };
      line[p.gender ? column[p.gender] : "o"]++;
      lines.set(key, line);
    }
  }
  return { lines: [...lines.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code, "de", { numeric: true }) || a.year - b.year), gaps };
}

export const REPORT_FORMATS = ["xml", "csv"] as const;
/** Spalten der CSV-Tabelle in dieser Reihenfolge. */
export const REPORT_HEADERS: Readonly<Record<"de" | "en", Readonly<Record<keyof ReportLine, string>>>> = {
  de: { kind: "Typ", code: "Fachverband", year: "Jahrgang", m: "männlich", w: "weiblich", d: "divers", o: "ohne Angabe" },
  en: { kind: "Type", code: "Federation", year: "Birth year", m: "Male", w: "Female", d: "Diverse", o: "Not stated" },
};
/** Stichtag: so weit zurück, wie ein Verein sinnvoll fragt, und höchstens bis zum Ende des nächsten Jahres. */
const figureDaySchema = daySchema.refine((d) => d >= "2000-01-01" && Number(d.slice(0, 4)) <= new Date().getUTCFullYear() + 1, "Bitte einen Tag zwischen 2000 und dem Ende des nächsten Jahres wählen");
export const figuresQuerySchema = z.object({ on: figureDaySchema.optional() });
/** `checked`: Die Person hat die Lücken gesehen und will die Datei trotzdem. */
export const reportExportSchema = z.object({ on: figureDaySchema, format: z.enum(REPORT_FORMATS), contact: z.string().trim().max(100).default(""), checked: z.boolean().default(false) }).strict();
const code = z.string().trim().regex(/^[A-Za-z0-9]{1,10}$/, "Nummer aus höchstens 10 Ziffern oder Buchstaben");
export const reportSettingsSchema = z.object({ associationNumber: z.string().trim().regex(/^[A-Za-z0-9 ./-]{1,30}$/, "Nummer aus höchstens 30 Ziffern oder Buchstaben").nullable(), codes: z.array(z.object({ areaId: z.uuid(), code: code.nullable() }).strict()).max(200) }).strict();
