import { and, asc, eq, inArray } from "drizzle-orm";
import type { ActorContext, AddressFilter, BulkChange } from "@openhockey/shared";
import { schema as s, type Tx } from "@openhockey/db";
import { NotFoundException } from "@nestjs/common";
import { addressWhere } from "./address-book";
import { assertType, dbError, extraFor } from "./address-write";
import { invalidInput } from "./http";

const e = s.addressEntries, m = s.clubMemberships, x = s.membershipAreas, l = s.entryLabels;
const dayBefore = (d: string) => new Date(Date.parse(d) - 86_400_000).toISOString().slice(0, 10);
/** Betroffener Eintrag mit dem Stand, auf dem die Änderung aufsetzt. Aus ihm entsteht die Prüfsumme der Vorschau. */
export interface BulkStep { id: string; row?: string; from?: string; to?: string | null; before?: string | number | boolean | null }

/**
 * M27 Teil B, Sammeländerung: Wer aus der Auswahl ist betroffen? Wer den Wert schon hat oder für wen er nicht passt (z. B. Abteilung ohne
 * Mitgliedschaft), fehlt in `steps`. Mit `lock` sind die Einträge gesperrt; alle anderen Schreibwege sperren den Eintrag ebenfalls zuerst.
 */
export async function planBulk(tx: Tx, a: ActorContext, filter: AddressFilter, change: BulkChange, today: string, lock = false): Promise<{ selected: number; steps: BulkStep[] }> {
  await check(tx, a, change);
  const query = tx.select({ id: e.id, kind: e.kind, extra: e.extra }).from(e).innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, e.id)).where(addressWhere(a.clubId, filter, today)).orderBy(asc(e.id));
  let rows = await query;
  const selected = rows.length;
  if (lock && rows.length) {
    await tx.select({ id: e.id }).from(e).where(inArray(e.id, rows.map((r) => r.id))).orderBy(asc(e.id)).for("update");
    // Noch einmal lesen: Was sich bis zur Sperre geändert hat, zählt.
    rows = await tx.select({ id: e.id, kind: e.kind, extra: e.extra }).from(e).innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, e.id)).where(addressWhere(a.clubId, filter, today)).orderBy(asc(e.id));
  }
  if (change.kind === "field") {
    const value = (await extraFor(tx, a, { [change.fieldId]: change.value })).set[change.fieldId] ?? null;
    return { selected, steps: rows.filter((r) => (r.extra[change.fieldId] ?? null) !== value).map((r) => ({ id: r.id, before: r.extra[change.fieldId] ?? null })) };
  }
  const persons = rows.filter((r) => r.kind === "person").map((r) => r.id), ids = rows.map((r) => r.id);
  if (change.kind === "label-add" || change.kind === "label-remove") {
    const have = new Map((ids.length ? await tx.select({ id: l.entryId, until: l.until }).from(l).where(and(inArray(l.entryId, ids), eq(l.labelId, change.labelId))) : []).map((r) => [r.id, r.until]));
    const steps = change.kind === "label-remove" ? ids.filter((id) => have.has(id)) : ids.filter((id) => !have.has(id) || have.get(id) !== change.until);
    return { selected, steps: steps.map((id) => ({ id, before: have.has(id) ? have.get(id) ?? "∞" : null })) };
  }
  if (!persons.length) return { selected, steps: [] };
  const byEntry = async (t: typeof m | typeof x, areaId?: string) => {
    const found = await tx.select({ row: t.id, id: t.entryId, from: t.validFrom, to: t.validTo }).from(t as typeof m).where(and(inArray(t.entryId, persons), areaId ? eq(x.areaId, areaId) : undefined)).orderBy(asc(t.validFrom));
    const out = new Map<string, typeof found>();
    for (const r of found) out.set(r.id, [...(out.get(r.id) ?? []), r]);
    return (id: string) => out.get(id) ?? [];
  };
  const on = (day: string) => (r: { from: string; to: string | null }) => r.from <= day && (!r.to || r.to >= day);
  const steps: BulkStep[] = [];
  if (change.kind === "area-end") {
    const areas = await byEntry(x, change.areaId);
    for (const id of persons) for (const r of areas(id)) if (r.from <= change.validTo && (!r.to || r.to > change.validTo)) steps.push({ ...r });
    return { selected, steps };
  }
  const memberships = await byEntry(m);
  if (change.kind === "area-add") {
    const areas = await byEntry(x, change.areaId);
    for (const id of persons) {
      const now = memberships(id).find(on(change.validFrom));
      if (now && !areas(id).some((r) => !r.to || r.to >= change.validFrom)) steps.push({ id, to: now.to });
    }
    return { selected, steps };
  }
  const same = new Set((await tx.select({ row: m.id }).from(m).where(and(inArray(m.entryId, persons), eq(m.typeId, change.typeId)))).map((r) => r.row));
  for (const id of persons) {
    const now = memberships(id).find(on(change.validFrom));
    if (now && !same.has(now.row)) steps.push({ ...now });
  }
  return { selected, steps };
}

async function check(tx: Tx, a: ActorContext, change: BulkChange) {
  if (change.kind === "type") return assertType(tx, a, change.typeId);
  if (change.kind === "field") return;
  const t = change.kind === "area-add" || change.kind === "area-end" ? s.areas : s.addressLabels;
  const id = "areaId" in change ? change.areaId : change.labelId;
  const [row] = await tx.select({ archivedAt: t.archivedAt }).from(t as typeof s.areas).where(and(eq(t.id, id), eq(t.clubId, a.clubId)));
  if (!row) throw new NotFoundException();
  if (row.archivedAt && change.kind === "area-add") throw invalidInput("Diese Abteilung ist archiviert");
  if (row.archivedAt && change.kind === "label-add") throw invalidInput("Dieses Kennzeichen ist archiviert");
}

/** Schreibt die geplanten Schritte. `steps` stammt aus `planBulk` in derselben Transaktion. */
export async function applyBulk(tx: Tx, a: ActorContext, change: BulkChange, steps: BulkStep[]) {
  if (!steps.length) return;
  const { clubId } = a, ids = steps.map((r) => r.id);
  switch (change.kind) {
    case "type": {
      const typeId = change.typeId, later = steps.filter((r) => r.from !== change.validFrom), sameDay = steps.filter((r) => r.from === change.validFrom);
      if (sameDay.length) await tx.update(m).set({ typeId }).where(inArray(m.id, sameDay.map((r) => r.row!)));
      if (later.length) {
        await tx.update(m).set({ validTo: dayBefore(change.validFrom) }).where(inArray(m.id, later.map((r) => r.row!)));
        await tx.insert(m).values(later.map((r) => ({ clubId, entryId: r.id, typeId, validFrom: change.validFrom, validTo: r.to ?? null }))).catch((err) => dbError(err));
      }
      break;
    }
    case "area-add": await tx.insert(x).values(steps.map((r) => ({ clubId, entryId: r.id, areaId: change.areaId, validFrom: change.validFrom, validTo: r.to ?? null }))).catch((err) => dbError(err)); break;
    case "area-end": await tx.update(x).set({ validTo: change.validTo }).where(inArray(x.id, steps.map((r) => r.row!))); break;
    case "label-add": await tx.insert(l).values(steps.map((r) => ({ clubId, entryId: r.id, labelId: change.labelId, until: change.until }))).onConflictDoUpdate({ target: [l.entryId, l.labelId], set: { until: change.until } }); break;
    case "label-remove": await tx.delete(l).where(and(inArray(l.entryId, ids), eq(l.labelId, change.labelId))); break;
    case "field": {
      const { set } = await extraFor(tx, a, { [change.fieldId]: change.value });
      const now = await tx.select({ id: e.id, extra: e.extra }).from(e).where(inArray(e.id, ids));
      for (const r of now) {
        const { [change.fieldId]: _, ...rest } = r.extra;
        await tx.update(e).set({ extra: { ...rest, ...set } }).where(eq(e.id, r.id));
      }
    }
  }
  await tx.update(e).set({ updatedAt: new Date(), updatedBySelf: false }).where(inArray(e.id, ids));
}
