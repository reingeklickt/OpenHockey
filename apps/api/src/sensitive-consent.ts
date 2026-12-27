import { and, eq, gt, inArray, isNull, lte, notInArray, or, type SQL } from "drizzle-orm";
import { ConflictException } from "@nestjs/common";
import { cloudOfPurpose, CONSENT_TEXT_VERSIONS, consentGrantSchema, consentState, parentMayOnlyRevoke, type ActorContext, type ConsentPurpose, type ConsentState, FITNESS_PURPOSES, type SensitivePurpose } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { parse } from "./http";

type Q = Db | Tx;
type P = { id: string; birthDate: string | Date; userId: string | null };

/**
 * Was ein Widerruf löscht: bei Wellness und Belastung die Werte der Kategorie aus Fragebögen, Rechnung und Hand; bei einem
 * Fitness-Adapter (Teil I) alle Werte genau dieser Quelle, egal in welcher Kategorie.
 */
export const PURPOSE_DELETES: Record<SensitivePurpose, { category: string; sources: string[] } | { source: string }> = {
  wellness: { category: "wellness", sources: ["survey", "derived", "manual"] },
  load: { category: "load", sources: ["survey", "derived", "manual"] },
  "fitness:csv": { source: "adapter:csv" },
  "fitness:polar": { source: "adapter:polar" },
  vital: { category: "vital", sources: ["manual"] },
};

/**
 * M21 (D3): Vitalwerte brauchen keinen Vereinsschalter für Minderjährige, nur die Einwilligung eines Elternteils (wie Gesundheit),
 * dafür erst ab 14 Jahren (`VITAL_MIN_AGE`). Für alle anderen Zwecke gilt der Wellness-Schalter des Vereins.
 */
export async function minorsAllowedFor(q: Q, clubId: string, purpose: SensitivePurpose): Promise<boolean> {
  return purpose === "vital" ? true : minorsAllowed(q, clubId);
}

export async function minorsAllowed(q: Q, clubId: string): Promise<boolean> {
  const [cs] = await q.select({ v: s.clubSettings.wellnessMinors }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return cs?.v ?? false;
}

/**
 * v0.9.0 Teil E: Stand der Einwilligung je Spieler für einen Zweck (`consents.purpose`). Wer zugestimmt hat, steht in
 * `guardian_user_id`: das Spielerkonto selbst oder ein Elternteil mit gültiger Verknüpfung. Grundlage für „wer wird gefragt“
 * und „darf gespeichert werden“ (immer im Server geprüft).
 */
export async function consentStates(q: Q, clubId: string, players: readonly P[], purpose: SensitivePurpose | "health" | "video", now: Date,
  /** Gesundheit (Teil J): Minderjährige brauchen keinen Vereinsschalter, nur die Einwilligung eines Elternteils. */
  minorsOverride?: boolean): Promise<Map<string, ConsentState>> {
  const out = new Map<string, ConsentState>();
  if (!players.length) return out;
  const ids = players.map((p) => p.id);
  const minors = minorsOverride ?? (purpose === "vital" ? true : await minorsAllowed(q, clubId));
  const rows = await q.select({ playerId: s.consents.playerId, by: s.consents.guardianUserId }).from(s.consents)
    .where(and(inArray(s.consents.playerId, ids), eq(s.consents.purpose, purpose), isNull(s.consents.revokedAt)));
  const links = await q.select({ playerId: s.parentPlayerLinks.playerId, parent: s.parentPlayerLinks.parentUserId }).from(s.parentPlayerLinks)
    .where(and(inArray(s.parentPlayerLinks.playerId, ids), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  for (const p of players) {
    const by = rows.filter((r) => r.playerId === p.id).map((r) => r.by);
    const parents = new Set(links.filter((l) => l.playerId === p.id).map((l) => l.parent));
    out.set(p.id, consentState({
      birthDate: new Date(p.birthDate), hasAccount: !!p.userId, own: !!p.userId && by.includes(p.userId), parent: by.some((u) => !!u && parents.has(u)),
    }, minors, now));
  }
  return out;
}

/**
 * Welche Fassung des Einwilligungstexts die Person gesehen hat. Weicht sie von der aktuellen ab (Seite war vor einem Update offen),
 * wird nichts gespeichert: sonst stünde im Nachweis ein Text, den niemand gelesen hat.
 */
export function shownConsentText(body: unknown, purpose: ConsentPurpose): number {
  const { textVersion } = parse(consentGrantSchema, body);
  if (textVersion !== CONSENT_TEXT_VERSIONS[purpose]) throw new ConflictException("Der Einwilligungstext wurde geändert. Bitte die Seite neu laden und den neuen Text lesen.");
  return textVersion;
}

/** Einwilligung eintragen, falls die Person noch keine laufende zu diesem Zweck hat. */
export async function insertConsent(tx: Tx, userId: string, playerId: string, purpose: ConsentPurpose, textVersion: number, now: Date) {
  const has = await tx.select({ id: s.consents.id }).from(s.consents).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, purpose),
    eq(s.consents.guardianUserId, userId), isNull(s.consents.revokedAt)));
  if (!has.length) await tx.insert(s.consents).values({ playerId, guardianUserId: userId, purpose, textVersion, grantedAt: now });
}

export async function consentedIds(q: Q, clubId: string, players: readonly P[], purpose: SensitivePurpose, now: Date): Promise<Set<string>> {
  const st = await consentStates(q, clubId, players, purpose, now);
  return new Set([...st].filter(([, v]) => v === "ok").map(([k]) => k));
}

/**
 * Welche Wellness- bzw. Belastungswerte der Trainerstab lesen darf: nur solche mit gültiger Einwilligung (Stand jetzt), je Quelle
 * der eigene Zweck: Werte aus Fitnessdateien brauchen `fitness:csv`, aus einer Anbieter-Cloud `fitness:<anbieter>`, alle anderen `wellness` bzw. `load` (wie `PURPOSE_DELETES`).
 */
export async function staffReadable(q: Q, clubId: string, players: readonly P[], purpose: "wellness" | "load", now: Date): Promise<SQL> {
  const sources = FITNESS_PURPOSES.map((p) => (PURPOSE_DELETES[p] as { source: string }).source);
  const [own, ...fitness] = await Promise.all([purpose, ...FITNESS_PURPOSES].map((p) => consentedIds(q, clubId, players, p, now)));
  return or(
    and(notInArray(s.measurements.source, sources), inArray(s.measurements.playerId, [...own!])),
    ...sources.map((source, i) => and(eq(s.measurements.source, source), inArray(s.measurements.playerId, [...fitness[i]!]))),
  )!;
}

/**
 * Kinder ab der Altersgrenze, für die das Elternteil nur noch die eigene, weiter laufende Einwilligung widerrufen darf
 * (`parentMayOnlyRevoke`), mit den Zwecken, für die es zugestimmt hat.
 */
export async function revokeOnlyChildren(q: Q, a: ActorContext, now: Date) {
  const ids = [...new Set(a.children.map((c) => c.playerId))].filter((id) => parentMayOnlyRevoke(a, id, now));
  if (!ids.length) return [];
  const rows = await q.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId, purpose: s.consents.purpose, textVersion: s.consents.textVersion })
    .from(s.consents).innerJoin(s.players, eq(s.players.id, s.consents.playerId))
    .where(and(inArray(s.players.id, ids), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt), eq(s.consents.guardianUserId, a.userId), isNull(s.consents.revokedAt)));
  return [...new Map(rows.map((r) => [r.id, r])).values()].map(({ purpose: _p, textVersion: _v, ...p }) => ({ ...p, given: rows.filter((r) => r.id === p.id).map((r) => ({ purpose: r.purpose, textVersion: r.textVersion })) }));
}

/** Darf die Person die Einwilligung für diesen Zweck nur noch widerrufen? */
export async function mayRevokeOwnConsent(q: Q, a: ActorContext, playerId: string, purpose: string, now: Date): Promise<boolean> {
  return parentMayOnlyRevoke(a, playerId, now) && (await revokeOnlyChildren(q, a, now)).some((c) => c.id === playerId && c.given.some((g) => g.purpose === purpose));
}

/**
 * Widerruf durch ein Elternteil ab der Altersgrenze: Nur die eigene Zustimmung endet, die des Kindes und des anderen Elternteils
 * bleiben. `true`, wenn die Daten zu löschen sind: Der Widerruf hat die gültige Einwilligung beendet, oder es gibt keine andere mehr.
 */
export async function revokeOwnConsent(tx: Tx, a: ActorContext, playerId: string, purpose: ConsentPurpose, now: Date): Promise<boolean> {
  return endConsents(tx, a.clubId, playerId, purpose, eq(s.consents.guardianUserId, a.userId), now);
}

/** Beendet die mit `which` ausgewählten laufenden Zustimmungen. `true`, wenn danach die Daten des Zwecks zu löschen sind. */
export async function endConsents(tx: Tx, clubId: string, playerId: string, purpose: ConsentPurpose, which: SQL, now: Date): Promise<boolean> {
  // Sperre: Zwei Eltern, die gleichzeitig widerrufen, sähen sonst jeweils noch die Zustimmung des anderen.
  const [p] = await tx.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players)
    .where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId))).for("update");
  if (!p) return false;
  const state = async () => (await consentStates(tx, clubId, [p], purpose, now, purpose === "health" || purpose === "video" ? true : undefined)).get(playerId);
  const before = await state();
  const open = and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, purpose), isNull(s.consents.revokedAt));
  await tx.update(s.consents).set({ revokedAt: now }).where(and(open, which));
  if ((await state()) === "ok") return false;
  return before === "ok" || !(await tx.select({ id: s.consents.id }).from(s.consents).where(open).limit(1)).length;
}

/** Widerruf: alle Zustimmungen des Zwecks enden, die Werte des Zwecks (siehe `PURPOSE_DELETES`) werden gelöscht. */
export async function revokeAndDelete(tx: Tx, clubId: string, playerId: string, purpose: SensitivePurpose, now: Date): Promise<number> {
  // Sperre wie in `endConsents`: Wer gleichzeitig ein Fitness-Konto verbindet, sähe sonst noch die alte Einwilligung.
  await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId))).for("update");
  await tx.update(s.consents).set({ revokedAt: now }).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, purpose), isNull(s.consents.revokedAt)));
  return deletePurposeValues(tx, clubId, playerId, purpose);
}

/** #171: beendet laufende Verbindungen zu Fitness-Anbietern. Ohne Spieler bleibt nur der Zugang, bis die Freigabe dort gelöscht ist. */
export async function endConnections(tx: Tx, which: SQL, now = new Date()): Promise<void> {
  await tx.update(s.fitnessConnections).set({ playerId: null, connectedBy: null, endedAt: now, nextSyncAt: now }).where(and(which, isNull(s.fitnessConnections.endedAt)));
}

/** Zwecke, die der Verein anbietet: Für einen Fitness-Anbieter braucht es hinterlegte Zugangsdaten (#171). */
export async function offeredPurposes<P extends SensitivePurpose>(q: Q, clubId: string, purposes: readonly P[]): Promise<P[]> {
  if (!purposes.some(cloudOfPurpose)) return [...purposes];
  const set = new Set((await q.select({ adapter: s.fitnessProviders.adapter }).from(s.fitnessProviders).where(eq(s.fitnessProviders.clubId, clubId))).map((r) => r.adapter));
  return purposes.filter((p) => { const c = cloudOfPurpose(p); return !c || set.has(c); });
}

/** Löscht die Werte eines Zwecks (`PURPOSE_DELETES`), ohne Einwilligungen zu ändern. */
export async function deletePurposeValues(tx: Tx, clubId: string, playerId: string, purpose: SensitivePurpose): Promise<number> {
  const d = PURPOSE_DELETES[purpose];
  if ("source" in d) {
    // #171: Ohne Einwilligung keine Verbindung. Die Freigabe beim Anbieter löscht der nächste Lauf (`fitness-sync.ts`).
    const cloud = cloudOfPurpose(purpose);
    if (cloud) await endConnections(tx, and(eq(s.fitnessConnections.playerId, playerId), eq(s.fitnessConnections.clubId, clubId), eq(s.fitnessConnections.adapter, cloud))!);
    const gone = await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), eq(s.measurements.clubId, clubId), eq(s.measurements.source, d.source)))
      .returning({ id: s.measurements.id });
    return gone.length;
  }
  const metricIds = (await tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions)
    .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, d.category)))).map((m) => m.id);
  if (!metricIds.length) return 0;
  const gone = await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), inArray(s.measurements.metricId, metricIds),
    inArray(s.measurements.source, d.sources))).returning({ id: s.measurements.id });
  return gone.length;
}
