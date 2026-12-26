import { pathToFileURL } from "node:url";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { CONSENT_TEXT_VERSIONS, type ConsentPurpose } from "@openhockey/shared";
import { createDb, schema as s, type Db, type Tx } from "@openhockey/db";
import { eraseHealth } from "./player-health.controller";
import { anonymizeAccount, anonymizePlayer } from "./privacy.controller";
import { deletePurposeValues, endConsents } from "./sensitive-consent";
import { removeVideoMarks } from "./video.controller";

/**
 * Löschungen und Widerrufe nach dem Einspielen einer Sicherung erneut ausführen (scripts/restore.sh). Die Liste schreibt
 * `scripts/erasures-export.sql` vor dem Löschen der alten Datenbank: je Zeile ein JSON-Objekt, nur IDs, am Ende eine Zeile `end`.
 * Entschieden wird am Zustand, nicht am Datum: Was in der Sicherung schon gelöscht oder widerrufen ist, wird übersprungen. Ein
 * zweiter Lauf (nach einem Abbruch) ändert deshalb nichts doppelt.
 */
const uuid = z.string().uuid();
const at = z.coerce.date();
const auditLine = z.object({
  type: z.literal("audit"), id: uuid, clubId: uuid, actorId: uuid.nullable(), at,
  action: z.enum(["privacy:erase", "account:delete", "account:deactivate", "health:record"]),
  subject: z.object({ playerId: uuid.optional(), players: z.array(uuid).optional(), userId: uuid.optional(), recordId: uuid.optional(), op: z.string().optional() }),
});
const consentLine = z.object({ type: z.literal("consent"), id: uuid, playerId: uuid, purpose: z.string(), revokedAt: at });
const line = z.discriminatedUnion("type", [auditLine, consentLine, z.object({ type: z.literal("begin") }), z.object({ type: z.literal("end") })]);
type AuditLine = z.infer<typeof auditLine>;
type ConsentLine = z.infer<typeof consentLine>;

export class ErasureListError extends Error {}

/** Liest eine oder mehrere aneinandergehängte Listen. Eine abgeschnittene Liste ist ein Fehler: sonst fehlten Löschungen, ohne dass es auffällt. */
export function parseErasures(text: string): { audit: AuditLine[]; consents: ConsentLine[] } {
  const audit = new Map<string, AuditLine>(), consents = new Map<string, ConsentLine>();
  let open = false, lists = 0;
  text.split("\n").forEach((raw, i) => {
    if (!raw.trim()) return;
    let v: z.infer<typeof line>;
    try { v = line.parse(JSON.parse(raw)); } catch { throw new ErasureListError(`Löschliste: Zeile ${i + 1} ist ungültig.`); }
    if ((v.type === "begin") === open) throw new ErasureListError(`Löschliste ist unvollständig (Zeile ${i + 1}).`);
    if (v.type === "begin") open = true;
    else if (v.type === "end") { open = false; lists++; }
    else if (v.type === "audit") audit.set(v.id, v);
    else consents.set(v.id, v);
  });
  if (open || !lists) throw new ErasureListError("Löschliste ist unvollständig (Ende fehlt).");
  const byTime = <T>(rows: Iterable<T>, t: (r: T) => Date) => [...rows].sort((a, b) => t(a).getTime() - t(b).getTime());
  return { audit: byTime(audit.values(), (r) => r.at), consents: byTime(consents.values(), (r) => r.revokedAt) };
}

/** Löscht, was zum Zweck gehört. Andere Zwecke (z. B. Teamorganisation) enden ohne eigene Daten. */
async function deleteForPurpose(tx: Tx, clubId: string, playerId: string, purpose: ConsentPurpose, now: Date) {
  if (purpose === "health") await eraseHealth(tx, clubId, playerId);
  else if (purpose === "video") await removeVideoMarks(tx, clubId, playerId, now);
  else await deletePurposeValues(tx, clubId, playerId, purpose);
}

export interface ErasureResult { players: number; accounts: number; consents: number; healthRecords: number }

export async function applyErasures(db: Db, text: string): Promise<ErasureResult> {
  const { audit, consents } = parseErasures(text);
  const done: ErasureResult = { players: 0, accounts: 0, consents: 0, healthRecords: 0 };

  for (const e of audit) {
    await db.transaction(async (tx) => {
      const [actor] = e.actorId ? await tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.id, e.actorId)) : [];
      if (e.action === "privacy:erase" && e.subject.op !== "decline") {
        for (const id of e.subject.players ?? (e.subject.playerId ? [e.subject.playerId] : [])) {
          const [p] = await tx.select({ gone: s.players.anonymizedAt }).from(s.players).where(eq(s.players.id, id));
          if (!p || p.gone) continue;
          await anonymizePlayer(tx, id, actor?.id ?? null, e.at);
          done.players++;
        }
      } else if (e.action === "account:delete" || e.action === "account:deactivate") {
        const [u] = e.subject.userId ? await tx.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, e.subject.userId)) : [];
        if (u && u.email !== `deleted+${e.subject.userId}@invalid`) {
          await anonymizeAccount(tx, e.subject.userId!, e.at);
          done.accounts++;
        }
      } else if (e.action === "health:record" && e.subject.op === "delete" && e.subject.recordId) {
        done.healthRecords += (await tx.delete(s.healthRecords).where(eq(s.healthRecords.id, e.subject.recordId)).returning({ id: s.healthRecords.id })).length;
      }
      // Nachweis mit dem ursprünglichen Zeitpunkt; auch Grundlage für die nächste Liste.
      const [club] = await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, e.clubId));
      if (club) await tx.insert(s.auditLog).values({ id: e.id, clubId: e.clubId, actorId: actor?.id ?? null, action: e.action, subject: e.subject, at: e.at }).onConflictDoNothing();
    });
  }

  for (const c of consents) {
    await db.transaction(async (tx) => {
      const [row] = await tx.select({ playerId: s.consents.playerId, purpose: s.consents.purpose, revokedAt: s.consents.revokedAt, clubId: s.players.clubId })
        .from(s.consents).innerJoin(s.players, eq(s.players.id, s.consents.playerId)).where(eq(s.consents.id, c.id));
      if (!row || row.revokedAt) return;
      done.consents++;
      if (!Object.hasOwn(CONSENT_TEXT_VERSIONS, row.purpose)) {
        await tx.update(s.consents).set({ revokedAt: c.revokedAt }).where(eq(s.consents.id, c.id));
        return;
      }
      const purpose = row.purpose as ConsentPurpose;
      if (await endConsents(tx, row.clubId, row.playerId, purpose, eq(s.consents.id, c.id), c.revokedAt)) await deleteForPurpose(tx, row.clubId, row.playerId, purpose, c.revokedAt);
    });
  }

  // Zustand der Sicherung, der nicht wieder aufleben darf: Anmeldungen, Links zum Passwort-Setzen, ungesendete Mails und Pushs.
  await db.transaction(async (tx) => {
    await tx.delete(s.sessions).where(sql`true`);
    await tx.delete(s.verifications).where(sql`true`);
    await tx.delete(s.notifications).where(eq(s.notifications.status, "pending"));
  });
  return done;
}

/** Einstieg für die Kommandozeile: Liste über stdin. Gibt den Exit-Code zurück. */
export async function main(text: string, env: NodeJS.ProcessEnv = process.env, out: (l: string) => void = console.log): Promise<number> {
  if (!env.DATABASE_URL) { out("Fehler: DATABASE_URL fehlt."); return 2; }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const r = await applyErasures(db, text);
    out(`Nachgeholt: ${r.players} Spieler anonymisiert, ${r.accounts} Konten gelöscht, ${r.consents} Widerrufe, ${r.healthRecords} Gesundheitseinträge gelöscht.`);
    return 0;
  } catch (e) {
    if (e instanceof ErasureListError) { out(`Fehler: ${e.message}`); return 1; }
    throw e;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  main(Buffer.concat(chunks).toString("utf8")).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
