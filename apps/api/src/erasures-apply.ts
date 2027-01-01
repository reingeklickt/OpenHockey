import { pathToFileURL } from "node:url";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { CONSENT_TEXT_VERSIONS, type ConsentPurpose } from "@openhockey/shared";
import { createDb, schema as s, type Db, type Tx } from "@openhockey/db";
import { forgetEntry } from "./address-book";
import { eraseHealth } from "./player-health.controller";
import { anonymizeAccount, anonymizePlayer, clearErasedInvitationNames, clearErasedTransferNotes } from "./privacy.controller";
import { deletePurposeValues, endConsents } from "./sensitive-consent";
import { removeVideoMarks } from "./video.controller";
import { openVideoReviews } from "./video-reviews";

/**
 * Löschungen und Widerrufe nach dem Einspielen einer Sicherung erneut ausführen (scripts/restore.sh). Die Liste schreibt
 * `scripts/erasures-export.sql` vor dem Löschen der alten Datenbank: je Zeile ein JSON-Objekt, nur IDs, am Ende eine Zeile `end`.
 * Entschieden wird am Zustand: Was in der Sicherung schon gelöscht oder widerrufen ist, wird übersprungen. Ein zweiter Lauf (nach
 * einem Abbruch) ändert deshalb nichts doppelt, und Listen früherer Wiederherstellungen dürfen jederzeit wieder mitlaufen.
 */
const uuid = z.string().uuid();
const at = z.coerce.date();
const line = z.discriminatedUnion("type", [
  z.object({ type: z.literal("begin") }),
  z.object({ type: z.literal("end") }),
  z.object({ type: z.literal("consent"), id: uuid, at }),
  z.object({ type: z.literal("player"), id: uuid, at }),
  z.object({ type: z.literal("account"), id: uuid, at }),
  // Nachweis; löscht selbst nur einzelne Gesundheitseinträge, Einschätzungen, Einträge der Karriere und des Adressbuchs (für sie bleibt sonst keine Spur).
  z.object({
    type: z.literal("audit"), id: uuid, clubId: uuid, actorId: uuid.nullable(), at,
    action: z.enum(["privacy:erase", "account:delete", "account:deactivate", "health:record", "assessment:manage", "career:edit"]),
    subject: z.object({ playerId: uuid.optional(), players: z.array(uuid).optional(), userId: uuid.optional(), recordId: uuid.optional(), assessmentId: uuid.optional(), entryId: uuid.optional(), careerSectionId: uuid.optional(), op: z.string().optional(), addressEntryId: uuid.optional() }),
  }),
]);
type Line = z.infer<typeof line>;
type Entry = Exclude<Line, { type: "begin" | "end" }>;
/** Bei gleichem Zeitpunkt zuerst der Widerruf: Das Löschen eines Kontos entfernt Verknüpfungen, von denen er abhängt. */
const ORDER = { consent: 0, player: 1, account: 2, audit: 3 } as const;

export class ErasureListError extends Error {}

/** Liest eine oder mehrere aneinandergehängte Listen, nach Zeit sortiert. Eine abgeschnittene Liste ist ein Fehler: sonst fehlten Löschungen, ohne dass es auffällt. */
export function parseErasures(text: string): Entry[] {
  const out = new Map<string, Entry>();
  let open = false, lists = 0;
  text.split("\n").forEach((raw, i) => {
    if (!raw.trim()) return;
    let v: Line;
    try { v = line.parse(JSON.parse(raw)); } catch { throw new ErasureListError(`Löschliste: Zeile ${i + 1} ist ungültig.`); }
    if ((v.type === "begin") === open) throw new ErasureListError(`Löschliste ist unvollständig (Zeile ${i + 1}).`);
    if (v.type === "begin") open = true;
    else if (v.type === "end") { open = false; lists++; }
    else out.set(`${v.type}:${v.id}`, v);
  });
  if (open || !lists) throw new ErasureListError("Löschliste ist unvollständig (Ende fehlt).");
  return [...out.values()].sort((a, b) => a.at.getTime() - b.at.getTime() || ORDER[a.type] - ORDER[b.type]);
}

/** Löscht, was zum Zweck gehört. Andere Zwecke (z. B. Teamorganisation) enden ohne eigene Daten. */
async function deleteForPurpose(tx: Tx, clubId: string, playerId: string, purpose: ConsentPurpose, now: Date) {
  if (purpose === "health") await eraseHealth(tx, clubId, playerId);
  else if (purpose === "video") {
    await removeVideoMarks(tx, clubId, playerId, now);
    await openVideoReviews(tx, clubId, playerId, now); // Frist ab dem Widerruf, nicht ab der Wiederherstellung
  }
  else await deletePurposeValues(tx, clubId, playerId, purpose);
}

export interface ErasureResult { players: number; accounts: number; consents: number; healthRecords: number; assessments: number; careerEntries: number; careerSections: number; addressEntries: number; transferNotes: number; invitationNames: number; applications: number }

async function applyEntry(tx: Tx, e: Entry, done: ErasureResult) {
  if (e.type === "player") {
    const [p] = await tx.select({ gone: s.players.anonymizedAt }).from(s.players).where(eq(s.players.id, e.id));
    if (!p || p.gone) return;
    // M27: Ein Adresseintrag bleibt hier immer und wird nur gelöst. Ging er damals mit, löscht ihn der Nachweis mit `addressEntryId` (unten).
    // Sonst verlöre der Verein ein Mitglied, dessen Verknüpfung erst nach der Sicherung gelöst wurde.
    await anonymizePlayer(tx, e.id, null, e.at, undefined, () => true);
    done.players++;
  } else if (e.type === "account") {
    const [u] = await tx.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, e.id));
    if (!u || u.email === `deleted+${e.id}@invalid`) return;
    await anonymizeAccount(tx, e.id, e.at);
    done.accounts++;
  } else if (e.type === "consent") {
    const [row] = await tx.select({ playerId: s.consents.playerId, purpose: s.consents.purpose, revokedAt: s.consents.revokedAt, clubId: s.players.clubId })
      .from(s.consents).innerJoin(s.players, eq(s.players.id, s.consents.playerId)).where(eq(s.consents.id, e.id));
    if (!row) {
      // M27 Teil D: Kennung eines Aufnahmeantrags (siehe erasures-export.sql), sonst Teil C: Einwilligung eines Mitglieds.
      done.applications += (await tx.delete(s.memberApplications).where(eq(s.memberApplications.id, e.id)).returning({ id: s.memberApplications.id })).length;
      done.consents += (await tx.update(s.entryConsents).set({ revokedAt: e.at }).where(and(eq(s.entryConsents.id, e.id), isNull(s.entryConsents.revokedAt))).returning({ id: s.entryConsents.id })).length;
      return;
    }
    if (row.revokedAt) return;
    done.consents++;
    if (!Object.hasOwn(CONSENT_TEXT_VERSIONS, row.purpose)) {
      await tx.update(s.consents).set({ revokedAt: e.at }).where(eq(s.consents.id, e.id));
      return;
    }
    const purpose = row.purpose as ConsentPurpose;
    if (await endConsents(tx, row.clubId, row.playerId, purpose, eq(s.consents.id, e.id), e.at)) await deleteForPurpose(tx, row.clubId, row.playerId, purpose, e.at);
  } else {
    if (e.action === "health:record" && e.subject.recordId) {
      done.healthRecords += (await tx.delete(s.healthRecords).where(eq(s.healthRecords.id, e.subject.recordId)).returning({ id: s.healthRecords.id })).length;
    }
    if (e.action === "assessment:manage" && e.subject.op === "assessment:delete" && e.subject.assessmentId) {
      done.assessments += (await tx.delete(s.assessments).where(eq(s.assessments.id, e.subject.assessmentId)).returning({ id: s.assessments.id })).length;
    }
    if (e.action === "career:edit" && e.subject.op === "entry:remove" && e.subject.entryId) {
      done.careerEntries += (await tx.delete(s.careerEntries).where(eq(s.careerEntries.id, e.subject.entryId)).returning({ id: s.careerEntries.id })).length;
    }
    // Über die Zeile, nicht über die Kennung aus der Datei: Ein danach neu eingelesener Abschnitt bleibt.
    if (e.action === "career:edit" && e.subject.op === "section:remove" && e.subject.careerSectionId) {
      done.careerSections += (await tx.delete(s.careerSections).where(eq(s.careerSections.id, e.subject.careerSectionId)).returning({ id: s.careerSections.id })).length;
    }
    if (e.action === "privacy:erase" && e.subject.addressEntryId) {
      const gone = await tx.delete(s.addressEntries).where(eq(s.addressEntries.id, e.subject.addressEntryId)).returning({ id: s.addressEntries.id, clubId: s.addressEntries.clubId, userId: s.addressEntries.userId });
      for (const x of gone) await forgetEntry(tx, x, e.at);
      done.addressEntries += gone.length;
    }
    // Nachweis mit dem ursprünglichen Zeitpunkt. Verein oder handelnde Person können in der Sicherung noch fehlen.
    const [club] = await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, e.clubId));
    const [actor] = e.actorId ? await tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.id, e.actorId)) : [];
    if (club) await tx.insert(s.auditLog).values({ id: e.id, clubId: e.clubId, actorId: actor?.id ?? null, action: e.action, subject: e.subject, at: e.at }).onConflictDoNothing();
  }
}

/** `text` null: Es gibt keine Löschliste (neuer Server). Aufgeräumt wird trotzdem. */
export async function applyErasures(db: Db, text: string | null): Promise<ErasureResult> {
  const done: ErasureResult = { players: 0, accounts: 0, consents: 0, healthRecords: 0, assessments: 0, careerEntries: 0, careerSections: 0, addressEntries: 0, transferNotes: 0, invitationNames: 0, applications: 0 };
  for (const e of text === null ? [] : parseErasures(text)) await db.transaction((tx) => applyEntry(tx, e, done));
  // #446, #456: Wer schon in der Sicherung anonymisiert war, wird oben übersprungen; seine Reste gehen hier, bevor die App startet.
  done.transferNotes = await clearErasedTransferNotes(db);
  done.invitationNames = await clearErasedInvitationNames(db);

  // Zustand der Sicherung, der nicht wieder aufleben darf: Anmeldungen, Links zum Passwort-Setzen, ungesendete Mails und Pushs.
  await db.transaction(async (tx) => {
    await tx.delete(s.sessions).where(sql`true`);
    await tx.delete(s.verifications).where(sql`true`);
    await tx.delete(s.notifications).where(eq(s.notifications.status, "pending"));
  });
  return done;
}

/** Einstieg für die Kommandozeile: Liste über stdin, mit `--ohne-liste` (null) nur aufräumen. Gibt den Exit-Code zurück. */
export async function main(text: string | null, env: NodeJS.ProcessEnv = process.env, out: (l: string) => void = console.log): Promise<number> {
  if (!env.DATABASE_URL) { out("Fehler: DATABASE_URL fehlt."); return 2; }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const r = await applyErasures(db, text);
    out(`Nachgeholt: ${r.players} Athleten anonymisiert, ${r.accounts} Konten gelöscht, ${r.consents} Widerrufe, ${r.healthRecords} Gesundheitseinträge, ${r.assessments} Einschätzungen, ${r.careerEntries} Einträge der Karriere, ${r.careerSections} eingelesene Abschnitte, ${r.addressEntries} Adresseinträge und ${r.applications} Aufnahmeanträge gelöscht, ${r.transferNotes} ${r.transferNotes === 1 ? "Notiz" : "Notizen"} zu Teamwechseln und Name oder E-Mail aus ${r.invitationNames} ${r.invitationNames === 1 ? "Einladung" : "Einladungen"} früher anonymisierter Athleten entfernt.`);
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
  const withoutList = process.argv.includes("--ohne-liste");
  if (!withoutList) for await (const c of process.stdin) chunks.push(c as Buffer);
  main(withoutList ? null : Buffer.concat(chunks).toString("utf8")).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
