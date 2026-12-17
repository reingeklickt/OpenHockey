import { ICE_HOCKEY_TEMPLATE } from "@openhockey/shared";
import * as s from "./schema";
import type { Db } from "./client";
import type { Tx } from "./write";

/**
 * M15 Teil B: Vorlage Eishockey in den Wertekatalog eines Vereins einspielen. Idempotent (`on conflict (club_id, key) do nothing`):
 * schon vorhandene Einträge (auch umbenannte oder archivierte) bleiben, wie sie sind. Aufrufe: Verein anlegen, Modul einschalten,
 * erster Aufruf des Katalogs (bestehende Vereine).
 */
export async function seedMetricTemplate(q: Db | Tx, clubId: string): Promise<void> {
  await q.insert(s.metricDefinitions).values(ICE_HOCKEY_TEMPLATE.map((e, i) => ({
    clubId, key: e.key, name: e.name, short: e.short, unit: e.unit ?? null, valueType: e.valueType, better: e.better,
    category: e.category, origin: e.origin, scope: e.scope, positions: [...e.positions], definition: e.definition,
    templateKey: e.key, sort: (i + 1) * 10,
  }))).onConflictDoNothing({ target: [s.metricDefinitions.clubId, s.metricDefinitions.key] });
}
