import { BODY_TEMPLATE, ICE_HOCKEY_TEMPLATE, TEST_TEMPLATE, WELLNESS_TEMPLATE, LOAD_TEMPLATE, FITNESS_TEMPLATE, VITAL_TEMPLATE, type MetricTemplateEntry } from "@openhockey/shared";
import * as s from "./schema";
import type { Db } from "./client";
import type { Tx } from "./write";

/** Reihenfolge im Katalog: Spielwerte ab 10, Tests ab 10010, Körpermaße ab 20010 (Migration 0031 nutzt dieselben Zahlen). */
export const TEMPLATE_SORT_BASE = { game: 0, test: 10_000, body: 20_000, wellness: 30_000, load: 40_000, fitness: 50_000, vital: 60_000 } as const;

const rows = (clubId: string, entries: readonly MetricTemplateEntry[], base: number) => entries.map((e, i) => ({
  clubId, key: e.key, name: e.name, short: e.short, unit: e.unit ?? null, valueType: e.valueType, better: e.better,
  category: e.category, origin: e.origin, scope: e.scope, positions: [...e.positions], definition: e.definition,
  templateKey: e.key, sort: base + (i + 1) * 10,
}));

/**
 * M15 Teil B: Vorlagen in den Wertekatalog eines Vereins einspielen. Idempotent (`on conflict (club_id, key) do nothing`):
 * schon vorhandene Einträge (auch umbenannte oder archivierte) bleiben, wie sie sind. Aufrufe: Verein anlegen, Modul einschalten,
 * erster Aufruf des Katalogs (bestehende Vereine).
 * M16: spielt auch die Tests und Körpermaße ein (keine Personendaten). Ihre Schlüssel tragen reservierte Präfixe, damit kein
 * eigener Wert des Vereins sie belegt (eigene Werte mit `test_`/`body_` lehnt das Schema ab, Migration 0031 bricht bei Altfällen ab).
 */
export async function seedMetricTemplate(q: Db | Tx, clubId: string): Promise<void> {
  await q.insert(s.metricDefinitions).values([
    ...rows(clubId, ICE_HOCKEY_TEMPLATE, TEMPLATE_SORT_BASE.game),
    ...rows(clubId, TEST_TEMPLATE, TEMPLATE_SORT_BASE.test),
    ...rows(clubId, BODY_TEMPLATE, TEMPLATE_SORT_BASE.body),
    ...rows(clubId, WELLNESS_TEMPLATE, TEMPLATE_SORT_BASE.wellness),
    ...rows(clubId, LOAD_TEMPLATE, TEMPLATE_SORT_BASE.load),
    ...rows(clubId, FITNESS_TEMPLATE, TEMPLATE_SORT_BASE.fitness),
    ...rows(clubId, VITAL_TEMPLATE, TEMPLATE_SORT_BASE.vital),
  ]).onConflictDoNothing({ target: [s.metricDefinitions.clubId, s.metricDefinitions.key] });
}
