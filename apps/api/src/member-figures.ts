import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { create } from "xmlbuilder2";
import { figuresOn, FIGURES_OPEN_DAYS, FIGURES_OPEN_UNTIL, flowOf, hideSmall, hideSmallGroup, localDate, type FigurePerson, type ReportLine } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/** M27 Teil E: Personen mit ihren Zeiträumen, Grundlage aller Zahlen. Organisationen zählen nicht, auch nicht als Fördermitglied. */
export async function figurePeople(q: Db | Tx, clubId: string): Promise<FigurePerson[]> {
  const e = s.addressEntries, v = s.addressEntryPeople, m = s.clubMemberships, a = s.membershipAreas;
  const [people, memberships, areas] = [
    await q.select({ id: e.id, name: v.name, birthDate: v.birthDate, gender: e.gender }).from(e).innerJoin(v, eq(v.id, e.id))
      .where(and(eq(e.clubId, clubId), eq(e.kind, "person"), sql`exists (select 1 from club_memberships x where x.entry_id = ${e.id})`)).orderBy(asc(v.sortName), asc(e.id)),
    await q.select({ entryId: m.entryId, typeId: m.typeId, from: m.validFrom, to: m.validTo }).from(m).where(eq(m.clubId, clubId)),
    await q.select({ entryId: a.entryId, areaId: a.areaId, from: a.validFrom, to: a.validTo }).from(a).where(eq(a.clubId, clubId)),
  ];
  const byId = new Map<string, FigurePerson>(people.map((p) => [p.id, { ...p, memberships: [], areas: [] }]));
  for (const { entryId, ...x } of memberships) byId.get(entryId)?.memberships.push(x);
  for (const { entryId, ...x } of areas) byId.get(entryId)?.areas.push(x);
  return [...byId.values()];
}

/**
 * Hält die Zahlen zum 1. Januar fest (Löschlauf, stündlich), denn nach dem Löschen alter Einträge ließen sie sich nicht mehr rechnen (F15).
 * Bis 31. März wird neu gerechnet, danach bleibt der Stand. Geht das Modul erst später an, entsteht er dann und bleibt 90 Tage offen, damit der
 * Verein seine Kartei einlesen kann. Ohne ein einziges Mitglied entsteht kein Stand.
 * Ergebnis: Zahl der Vereine, deren Stand geschrieben wurde.
 */
export async function recordFigures(db: Db, now: Date): Promise<number> {
  const f = s.memberFigures;
  const clubs = await db.select({ id: s.clubs.id, timezone: s.clubs.timezone }).from(s.clubs)
    .where(sql`(select count(*) from club_modules cm where cm.club_id = ${s.clubs.id} and cm.module_id in ('members', 'member_reports') and cm.enabled) = 2`);
  let written = 0;
  for (const club of clubs) {
    const today = localDate(now, club.timezone), year = Number(today.slice(0, 4));
    written += await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from clubs where id = ${club.id} for update`);
      const old = await tx.select().from(f).where(and(eq(f.clubId, club.id), eq(f.year, year)));
      const firstRecordedAt = old[0]?.firstRecordedAt ?? now;
      if (old.length && today.slice(5) > FIGURES_OPEN_UNTIL && +now - +firstRecordedAt > FIGURES_OPEN_DAYS * 86_400_000) return 0;
      const people = await figurePeople(tx, club.id), x = figuresOn(people, `${year}-01-01`);
      if (!old.length && !x.total) return 0;
      const types = new Map((await tx.select({ id: s.membershipTypes.id, name: s.membershipTypes.name }).from(s.membershipTypes).where(eq(s.membershipTypes.clubId, club.id))).map((r) => [r.id, r.name]));
      const areas = new Map((await tx.select({ id: s.areas.id, name: s.areas.name }).from(s.areas).where(eq(s.areas.clubId, club.id))).map((r) => [r.id, r.name]));
      const row = (dimension: typeof f.$inferInsert["dimension"], key: string, n: number | null, label: string | null = null) => ({ clubId: club.id, year, dimension, key, label, count: n, firstRecordedAt });
      const group = (dimension: Parameters<typeof row>[0], of: Record<string, number>, names?: Map<string, string>) => Object.entries(hideSmallGroup(of)).map(([k, n]) => row(dimension, k, n, names?.get(k) ?? null));
      const rows = [row("total", "all", hideSmall(x.total)), ...group("age", x.age), ...group("gender", x.gender), ...group("type", x.type, types), ...group("area", x.area, areas)];
      // Ein- und Austritte des Vorjahrs: Wer im Februar ging, ist im März schon gelöscht. Deshalb beginnt die Zählung nur im Januar, und ein Wert sinkt nicht mehr.
      const before = new Map(old.filter((r) => r.dimension === "flow").map((r) => [r.key, r.count ?? 1]));
      if (before.size || today.slice(5, 7) === "01") for (const [k, n] of Object.entries(flowOf(people, year - 1))) rows.push(row("flow", k, hideSmall(Math.max(n, before.get(k) ?? 0))));
      await tx.delete(f).where(and(eq(f.clubId, club.id), eq(f.year, year)));
      await tx.insert(f).values(rows);
      return 1;
    });
  }
  return written;
}

/** Nummer des Fachverbands je Abteilung. */
export async function federationCodes(q: Db | Tx, clubId: string): Promise<Map<string, string>> {
  const rows = await q.select({ id: s.areas.id, code: s.areas.federationCode }).from(s.areas).where(and(eq(s.areas.clubId, clubId), sql`${s.areas.federationCode} is not null`));
  return new Map(rows.map((r) => [r.id, r.code!]));
}

/** Nummern der Fachverbände speichern; fremde Abteilungen ergeben `false`. */
export async function saveFederationCodes(tx: Tx, clubId: string, codes: { areaId: string; code: string | null }[]): Promise<boolean> {
  const ids = codes.map((x) => x.areaId);
  const own = ids.length ? await tx.select({ id: s.areas.id }).from(s.areas).where(and(eq(s.areas.clubId, clubId), inArray(s.areas.id, ids))) : [];
  if (own.length !== ids.length) return false;
  for (const x of codes) await tx.update(s.areas).set({ federationCode: x.code }).where(eq(s.areas.id, x.areaId));
  return true;
}

/**
 * Bestandsdaten eines Vereins an den Landessportbund, „SV-LSB“ der amtlichen Beschreibung in Version 1.3 vom 04.12.2023: je Jahrgang eine
 * Zeile A, je Fachverband und Jahrgang eine Zeile B. Version 1.3 kennt „ohne Angabe“ (`AnzahlO`).
 */
export function stockXml(x: { number: string; name: string; contact: string; lines: readonly ReportLine[] }): string {
  const root = create({ version: "1.0", encoding: "UTF-8", invalidCharReplacement: "" }).ele("Mitglieder");
  root.ele("Software").ele("Schluessel").txt("OpenHockey");
  const club = root.ele("Verein");
  for (const [tag, text] of [["Nummer", x.number], ["Bezeichnung", x.name], ["Ansprechpartner", x.contact]] as const) club.ele(tag).txt(text);
  for (const l of x.lines) {
    const line = root.ele("Zahlen");
    for (const [tag, text] of [["Typ", l.kind], ["Fachverband", l.code], ["Jahrgang", l.year], ["AnzahlM", l.m], ["AnzahlW", l.w], ["AnzahlD", l.d], ["AnzahlO", l.o]] as const) line.ele(tag).txt(String(text));
  }
  return root.end({ prettyPrint: true, allowEmptyTags: true });
}
