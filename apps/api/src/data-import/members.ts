import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { ADDRESS_RETENTION_DAYS, addressEntrySchema, entryFieldValue, localDate, type Gender } from "@openhockey/shared";
import { schema as s, type Tx } from "@openhockey/db";
import { assignNumber } from "../address-write";
import { parseDay, parseDecimal } from "../csv-import";
import { parse } from "../http";
import { columnKey, dotted, nameKey, RowError, sameName, type ImportContext, type ImportKind, type ImportRow } from "./framework";
import { SAMPLES } from "./samples";

const e = s.addressEntries, v = s.addressEntryPeople;
const FIELD = "feld:";
const GENDER: Readonly<Record<string, Gender>> = { w: "f", weiblich: "f", f: "f", female: "f", m: "m", "männlich": "m", maennlich: "m", male: "m", d: "d", divers: "d", "non-binary": "d" };
const list = (row: ImportRow, column: string) => [...new Set(row.get(column).split("|").map((x) => x.trim()).filter(Boolean))];
const clean = (x: string) => x || null;

function grouped<T>(items: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of items) { const k = key(x), g = out.get(k); if (g) g.push(x); else out.set(k, [x]); }
  return out;
}

/** Vorhandener Eintrag, so weit der Import ihn zum Erkennen und Ergänzen braucht. */
interface Known {
  id: string; name: string; key: string; birthDate: string | null; memberNumber: string | null; familyId: string | null;
  street: string | null; postalCode: string | null; city: string | null; email: string | null; phone: string | null; gender: Gender | null;
  extra: Record<string, string | number | boolean>;
}

/**
 * M27 Teil B: Mitglieder und Adressen aus der alten Kartei, eine Zeile je Person (docs/Datenimport.md). Erkannt wird über die Nummer, sonst
 * über Name und Geburtsdatum. Überschreibt nichts und gibt niemandem Zugang. Wer länger als die Löschfrist ausgetreten ist, bleibt draußen.
 */
export const members: ImportKind = {
  id: "members", sample: SAMPLES.members, action: "member:manage", module: "members", prefix: FIELD,
  columns: [
    { key: "mitgliedsnummer" }, { key: "vorname", required: true }, { key: "nachname", required: true }, { key: "geburtsdatum" }, { key: "geschlecht" }, { key: "strasse" }, { key: "plz" }, { key: "ort" }, { key: "land" },
    { key: "email" }, { key: "telefon", phone: true }, { key: "mitgliedsart" }, { key: "eintritt" }, { key: "austritt" }, { key: "abteilungen" }, { key: "familie" }, { key: "kennzeichen" },
  ],
  async run(ctx, rows) {
    const { clubId } = ctx.actor, tx = ctx.tx;
    const today = localDate(ctx.now, ctx.tz);
    const oldest = new Date(Date.parse(today) - ADDRESS_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
    const open = <T extends typeof s.membershipTypes | typeof s.addressLabels | typeof s.areas>(t: T) =>
      tx.select({ id: t.id, name: t.name }).from(t as typeof s.areas).where(and(eq(t.clubId, clubId), isNull(t.archivedAt)));
    const [types, labels, areas] = [await open(s.membershipTypes), await open(s.addressLabels), await open(s.areas)];
    const pick = (column: string, name: string, from: { id: string; name: string }[]) => from.find((x) => sameName(x.name, name))
      ?? (() => { throw new RowError(`Spalte ${column}: „${name.slice(0, 60)}“ gibt es nicht. Vorhanden: ${from.map((x) => x.name).join(", ").slice(0, 200) || "nichts"}`); })();

    // Eigene Felder: Eine unbekannte Spalte ist ein Fehler der Datei, nicht jeder Zeile.
    const catalog = await tx.select().from(s.entryFields).where(and(eq(s.entryFields.clubId, clubId), isNull(s.entryFields.archivedAt)));
    const fields = (rows[0]?.columns ?? []).filter((c) => c.startsWith(FIELD)).map((column) => ({ column, field: catalog.find((f) => columnKey(`${FIELD}${f.name}`) === column) }));
    const unknown = fields.filter((f) => !f.field).map((f) => f.column);
    if (unknown.length) { ctx.errors.push({ line: 1, message: `Eigene Felder gibt es nicht: ${unknown.join(", ").slice(0, 200)}` }); return; }

    const known: Known[] = (await tx.select({
      id: e.id, name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, memberNumber: e.memberNumber, familyId: e.familyId,
      street: e.street, postalCode: e.postalCode, city: e.city, email: e.email, phone: e.phone, gender: e.gender, extra: e.extra,
    }).from(e).innerJoin(v, eq(v.id, e.id)).where(and(eq(e.clubId, clubId), eq(e.kind, "person")))).map(({ firstName, lastName, ...x }) => ({ ...x, key: nameKey(firstName!, lastName!) }));
    const byNumber = new Map(known.filter((x) => x.memberNumber).map((x) => [x.memberNumber!, x]));
    const byName = grouped(known, (x) => x.key);
    const taken = new Set((await tx.select({ id: e.playerId }).from(e).where(and(eq(e.clubId, clubId), sql`${e.playerId} is not null`))).map((x) => x.id));
    const players = grouped((await ctx.allPlayers()).filter((p) => !taken.has(p.id)), (p) => `${nameKey(p.firstName, p.lastName)}|${p.birthDate}`);

    const seen = new Map<string, number>();
    const once = (row: ImportRow, key: string) => {
      if (seen.has(key)) throw new RowError(`Doppelt in der Datei (wie Zeile ${seen.get(key)})`);
      seen.set(key, row.line);
    };
    const parsed = new Map(ctx.check(rows, (row) => {
      const value = read(ctx, row, { types, labels, areas, pick, fields });
      once(row, value.number ? `#${value.number}` : value.key);
      if (value.number && value.birthDate) once(row, value.key);
      return [row, value] as const;
    }));
    if (ctx.errors.length) return;

    /** Familien gelten je Datei: gleicher Text, gleiche Familie. */
    const families = new Map<string, { row: ImportRow; entryId: string; familyId: string | null; result: "new" | "updated" | "exists" }[]>();
    // Erst die Zeilen mit Nummer, damit eine neu vergebene keine aus der Datei belegt.
    const ordered = [...parsed.keys()].sort((a, b) => Number(!parsed.get(a)!.number) - Number(!parsed.get(b)!.number));
    await ctx.each(ordered, async (row, tx) => {
      const x = parsed.get(row)!;
      const { match, sure } = find(row, x);
      if (!match && !x.labels.length) {
        if (!x.membership) throw new RowError("Ohne Mitgliedschaft und ohne Kennzeichen gibt es keinen Grund, die Adresse zu speichern");
        if (x.membership.to && x.membership.to < oldest) {
          ctx.warn(row, `${x.name} ist seit ${dotted(x.membership.to)} ausgetreten und wird übersprungen: Nach einem Jahr müssten die Daten gelöscht sein`);
          return "skipped";
        }
      }
      if (match && !sure) {
        ctx.warn(row, `${x.name}: Einen Eintrag mit diesem Namen gibt es schon. Ohne Geburtsdatum und Mitgliedsnummer bleibt er unverändert`);
        return "exists";
      }
      const result = match ? await complete(tx, row, match, x) : await insert(tx, x);
      if (x.family) {
        const group = families.get(x.family.toLowerCase()) ?? [];
        families.set(x.family.toLowerCase(), [...group, { row, entryId: result.id, familyId: match?.familyId ?? null, result: result.is }]);
      }
      return result.is;
    });
    if (ctx.errors.length) return;

    for (const group of families.values()) {
      const have = [...new Set(group.map((g) => g.familyId).filter((x) => x !== null))];
      const join = group.filter((g) => !g.familyId);
      if (!join.length) continue;
      const row = join[0]!.row;
      if (group.length < 2) { ctx.warn(row, `Familie ${row.get("familie").slice(0, 60)}: nur eine Person in der Datei, keine Familie angelegt`); continue; }
      if (have.length > 1) { ctx.warn(row, `Familie ${row.get("familie").slice(0, 60)}: Die Personen gehören schon zu verschiedenen Familien, das bleibt so`); continue; }
      const familyId = have[0] ?? (await tx.insert(s.families).values({ clubId, name: row.get("familie") }).returning({ id: s.families.id }))[0]!.id;
      await tx.update(e).set({ familyId }).where(and(inArray(e.id, join.map((g) => g.entryId)), isNull(e.familyId)));
      for (const g of join) if (g.result === "exists") { ctx.counts.exists--; ctx.counts.updated++; }
    }

    /** Passender Eintrag. `sure`: über Nummer oder Name mit Geburtsdatum erkannt; sonst nur gleicher Name. */
    function find(row: ImportRow, x: MemberRow): { match?: Known; sure?: boolean } {
      const number = x.number ? byNumber.get(x.number) : undefined;
      if (number) {
        if (number.key !== nameKey(x.firstName, x.lastName)) throw new RowError(`Mitgliedsnummer ${x.number} gehört schon zu ${number.name}`);
        if (x.birthDate && number.birthDate && x.birthDate !== number.birthDate) throw new RowError(`Mitgliedsnummer ${x.number}: Das Geburtsdatum passt nicht zum vorhandenen Eintrag`);
        return { match: number, sure: true };
      }
      const same = byName.get(nameKey(x.firstName, x.lastName)) ?? [];
      const exact = x.birthDate ? same.filter((k) => k.birthDate === x.birthDate) : [];
      if (exact.length > 1) throw new RowError(`${x.name} gibt es mehrmals. Bitte zuerst die doppelten Einträge zusammenführen`);
      if (exact.length) return { match: exact[0], sure: true };
      if (!x.birthDate && !x.number && same.length) return { match: same[0], sure: false };
      if (same.some((k) => !k.birthDate || !x.birthDate)) ctx.warn(row, `${x.name}: Einen Eintrag mit diesem Namen gibt es schon. Bitte prüfen, ob es dieselbe Person ist`);
      if (x.birthDate && players.get(`${nameKey(x.firstName, x.lastName)}|${x.birthDate}`)?.length === 1) ctx.warn(row, `${x.name} steht auch im Kader. Verknüpfen kannst du nach dem Import unter „Aus dem Kader übernehmen“`);
      return {};
    }

    async function insert(tx: Tx, x: MemberRow): Promise<{ id: string; is: "new" }> {
      const [row] = await tx.insert(e).values({
        clubId, kind: "person", firstName: x.firstName, lastName: x.lastName, birthDate: x.birthDate, gender: x.gender, memberNumber: x.number,
        ...x.address, country: x.country, email: x.email, phone: x.phone, extra: x.extra,
      }).returning({ id: e.id });
      await attach(tx, row!.id, x, x.labels);
      if (x.membership && !x.number) await assignNumber(tx, ctx.actor, row!.id);
      return { id: row!.id, is: "new" };
    }

    async function attach(tx: Tx, entryId: string, x: MemberRow, labelIds: string[]) {
      if (x.membership) {
        const { from: validFrom, to: validTo, typeId } = x.membership;
        await tx.insert(s.clubMemberships).values({ clubId, entryId, typeId, validFrom, validTo });
        if (x.areas.length) await tx.insert(s.membershipAreas).values(x.areas.map((areaId) => ({ clubId, entryId, areaId, validFrom, validTo })));
      }
      if (labelIds.length) await tx.insert(s.entryLabels).values(labelIds.map((labelId) => ({ clubId, entryId, labelId })));
    }

    /** Nur leere Angaben füllen. Die Anschrift gehört zusammen: Eine halbe aus zwei Quellen wäre falsch. */
    async function complete(tx: Tx, row: ImportRow, found: Known, x: MemberRow): Promise<{ id: string; is: "updated" | "exists" }> {
      // Gesperrt neu lesen: Seit dem Einlesen kann jemand den Eintrag geändert haben oder eine frühere Zeile ihn ergänzt.
      const [now] = await tx.select({
        birthDate: e.birthDate, playerId: e.playerId, memberNumber: e.memberNumber, street: e.street, postalCode: e.postalCode, city: e.city, email: e.email, phone: e.phone, gender: e.gender, extra: e.extra,
      }).from(e).where(eq(e.id, found.id)).for("update");
      if (!now) throw new RowError("Inzwischen hat sich etwas geändert. Bitte die Vorschau neu laden.");
      const k = { ...found, ...now, birthDate: now.playerId ? found.birthDate : now.birthDate };
      const extra = Object.fromEntries(Object.entries(x.extra).filter(([id]) => k.extra[id] === undefined));
      const set: Partial<typeof e.$inferInsert> = {
        ...(!k.street && !k.postalCode && !k.city && (x.address.street || x.address.postalCode || x.address.city) ? { ...x.address, country: x.country } : {}),
        ...(!k.email && x.email ? { email: x.email } : {}), ...(!k.phone && x.phone ? { phone: x.phone } : {}), ...(!k.gender && x.gender ? { gender: x.gender } : {}),
        ...(!k.memberNumber && x.number ? { memberNumber: x.number } : {}), ...(Object.keys(extra).length ? { extra: { ...k.extra, ...extra } } : {}),
        // Ein verknüpfter Spieler hat immer ein Geburtsdatum, hier geht es also um die eigene Spalte.
        ...(!k.birthDate && x.birthDate ? { birthDate: x.birthDate } : {}),
      };
      if (x.number && k.memberNumber && x.number !== k.memberNumber) ctx.warn(row, `${x.name} hat schon die Mitgliedsnummer ${k.memberNumber}, sie bleibt`);
      const have = await tx.select({ typeId: s.clubMemberships.typeId, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships).where(eq(s.clubMemberships.entryId, k.id));
      const m = x.membership;
      const overlap = m ? have.filter((h) => (!m.to || h.from <= m.to) && (!h.to || h.to >= m.from)) : [];
      const add = m && !overlap.length ? x : { ...x, membership: null };
      if (m && overlap.length && !overlap.some((h) => h.typeId === m.typeId && h.from === m.from && h.to === m.to)) ctx.warn(row, `${x.name}: Die Mitgliedschaft in der Datei weicht von der eingetragenen ab, die eingetragene bleibt`);
      const labelled = new Set((await tx.select({ id: s.entryLabels.labelId }).from(s.entryLabels).where(eq(s.entryLabels.entryId, k.id))).map((l) => l.id));
      const newLabels = x.labels.filter((l) => !labelled.has(l));
      await attach(tx, k.id, add, newLabels);
      if (Object.keys(set).length) await tx.update(e).set({ ...set, updatedAt: new Date(), updatedBySelf: false }).where(eq(e.id, k.id));
      if (add.membership && !k.memberNumber && !x.number) await assignNumber(tx, ctx.actor, k.id);
      return { id: k.id, is: Object.keys(set).length || add.membership || newLabels.length ? "updated" : "exists" };
    }
  },
};

type MemberRow = ReturnType<typeof read>;
type Named = { id: string; name: string };
/** Eine Zeile prüfen und umrechnen, ohne zu schreiben. Die Grenzen sind dieselben wie im Formular. */
function read(ctx: ImportContext, row: ImportRow, c: {
  types: Named[]; labels: Named[]; areas: Named[]; pick: (column: string, name: string, from: Named[]) => Named; fields: { column: string; field?: typeof s.entryFields.$inferSelect }[];
}) {
  const typeName = row.get("mitgliedsart"), from = ctx.day(row, "eintritt"), to = ctx.day(row, "austritt");
  if (typeName && !from) throw new RowError("Spalte eintritt ist leer, zur Mitgliedsart gehört ein Eintritt");
  if (!typeName && (from || to)) throw new RowError("Spalte mitgliedsart ist leer, zu Eintritt und Austritt gehört eine Mitgliedsart");
  if (from && to && to < from) throw new RowError("Der Austritt liegt vor dem Eintritt");
  const membership = typeName ? { typeId: c.pick("mitgliedsart", typeName, c.types).id, from: from!, to } : null;
  const areas = list(row, "abteilungen").map((n) => c.pick("abteilungen", n, c.areas).id);
  if (areas.length && !membership) throw new RowError("Abteilungen gehören zu einer Mitgliedschaft");
  const extra: Record<string, string | number | boolean> = {};
  for (const { column, field } of c.fields) {
    const raw = row.get(column);
    if (!raw) continue;
    const option = field!.type === "choice" ? field!.options.find((o) => sameName(o, raw)) : undefined;
    const given = field!.type === "boolean" ? ({ ja: true, nein: false, yes: true, no: false } as Record<string, boolean>)[raw.toLowerCase()] : field!.type === "number" ? parseDecimal(raw) ?? undefined : field!.type === "date" ? parseDay(raw) ?? undefined : option ?? raw;
    const value = given === undefined ? undefined : entryFieldValue(field!, given);
    if (value === undefined || (typeof value === "string" && value.length > 500)) throw new RowError(`Spalte ${column}: „${raw.slice(0, 40)}“ passt nicht zum Feld`);
    extra[field!.id] = value;
  }
  // Dieselben Regeln wie beim Anlegen von Hand (Längen, E-Mail, Land, Geburtsdatum).
  const entry = parse(addressEntrySchema, {
    kind: "person", firstName: ctx.needText(row, "vorname", 60), lastName: ctx.needText(row, "nachname", 60), birthDate: ctx.day(row, "geburtsdatum"), gender: ctx.choice(row, "geschlecht", GENDER) ?? null,
    street: ctx.text(row, "strasse", 120), postalCode: ctx.text(row, "plz", 12), city: ctx.text(row, "ort", 80), country: row.get("land") || "DE", email: row.get("email"), phone: ctx.text(row, "telefon", 40),
    memberNumber: ctx.text(row, "mitgliedsnummer", 20),
  }) as { firstName: string; lastName: string; birthDate: string | null; gender: Gender | null; country: string; email: string | null };
  const { firstName, lastName, birthDate } = entry;
  return {
    firstName, lastName, name: `${firstName} ${lastName}`, birthDate, key: `${nameKey(firstName, lastName)}|${birthDate ?? ""}`, gender: entry.gender, country: entry.country, email: entry.email,
    address: { street: clean(row.get("strasse")), postalCode: clean(row.get("plz")), city: clean(row.get("ort")) }, phone: clean(row.get("telefon")), number: clean(row.get("mitgliedsnummer")),
    membership, areas, labels: list(row, "kennzeichen").map((n) => c.pick("kennzeichen", n, c.labels).id), family: ctx.text(row, "familie", 60), extra,
  };
}
