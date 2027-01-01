/**
 * M8: Ersten echten Verein samt erstem Admin anlegen (der Seed ist in Produktion gesperrt und legt nur Dummy-Daten an).
 *
 *   pnpm --filter @openhockey/api club:create --name "EC Musterstadt" --admin-email a@example.org --admin-name "Vorname Nachname"
 *   im Betrieb: docker compose run --rm api pnpm club:create --name ... --admin-email ... --admin-name ...
 *
 * Bewusst ein Befehl auf dem Server und kein HTTP-Endpunkt: wer die Shell hat, hat ohnehin die Datenbank, die Angriffsfläche bleibt gleich.
 * Die Einladung geht über die Outbox; die laufende API verschickt sie (Takt 15 s).
 */
import "reflect-metadata";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { inviteUserSchema } from "@openhockey/shared";
import { createDb, enqueueSystemMail, schema as s, seedMetricTemplate, type Db } from "@openhockey/db";
import { invitePerson } from "./admin.controller";

export interface CreateClubInput { name: string; adminEmail: string; adminName: string; timezone?: string; force?: boolean }
export type CreateClubResult = { clubId: string; adminUserId: string; newAccount: boolean };
export type ResendResult = { clubId: string; mail: "invite_new" | "invite_existing" | "none"; newAccount?: true };

/** Fehler mit Meldung für den Betreiber (ohne Stacktrace ausgeben). */
export class CliError extends Error {}

export function isValidTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat("de-DE", { timeZone: tz }); return true; } catch { return false; }
}

function parseAdmin(email: string, name: string) {
  const r = inviteUserSchema.safeParse({ email, name, clubRole: "admin" });
  if (!r.success) throw new CliError(`Ungültige Angaben zum Admin: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** Eine Transaktion: Verein, Einstellungen, erster Admin (Einladung per Outbox) und Audit-Eintrag. Doppeltes Ausführen bricht ab. */
export async function createClub(db: Db, input: CreateClubInput): Promise<CreateClubResult> {
  const name = input.name.trim();
  if (!name || name.length > 120) throw new CliError("Vereinsname fehlt oder ist länger als 120 Zeichen.");
  const timezone = input.timezone ?? "Europe/Berlin";
  if (!isValidTimezone(timezone)) throw new CliError(`Unbekannte Zeitzone: ${timezone} (Beispiel: Europe/Berlin).`);
  const admin = parseAdmin(input.adminEmail, input.adminName);
  return db.transaction(async (tx) => {
    const same = await tx.select({ id: s.clubs.id }).from(s.clubs).where(sql`lower(${s.clubs.name}) = lower(${name})`);
    if (same.length && !input.force) {
      throw new CliError(`Es gibt schon einen Verein „${name}“ (ID ${same[0]!.id}). Nichts angelegt. Neue Einladung: --resend. Trotzdem anlegen: --force.`);
    }
    const [club] = await tx.insert(s.clubs).values({ name, timezone }).returning({ id: s.clubs.id });
    await tx.insert(s.clubSettings).values({ clubId: club!.id });
    // M15 Teil B: Wertekatalog mit der Vorlage Eishockey.
    await seedMetricTemplate(tx, club!.id);
    const { userId, created } = await invitePerson(tx, club!.id, null, { email: admin.email, name: admin.name, clubRole: "admin", staff: [], parentOfPlayerIds: [] });
    await tx.insert(s.auditLog).values({ clubId: club!.id, actorId: null, action: "club:create", subject: { name, timezone, adminUserId: userId, newAccount: created } });
    return { clubId: club!.id, adminUserId: userId, newAccount: created };
  });
}

/**
 * Einladung des Admins neu erzeugen (Link abgelaufen, Mailserver war falsch eingestellt). Ohne `clubId` nur, wenn es genau einen Verein gibt.
 * Konto ohne Passwort: neue Mail "Passwort setzen". Bestehendes Konto ohne Admin-Rolle: neue Einladung zum Bestätigen.
 * Ist die Person schon Admin mit Passwort, passiert nichts (dann hilft "Passwort vergessen").
 * Gibt es noch kein Konto, entsteht ein neuer Admin nur mit `--admin-name` (QA 14.12.: sonst legte ein Tippfehler in der E-Mail
 * still einen zweiten Admin "Admin" an, und eine fremde Adresse bekam Zugriff auf den Verein).
 */
export async function resendAdminInvite(db: Db, input: { adminEmail: string; adminName?: string; clubId?: string }): Promise<ResendResult> {
  const admin = parseAdmin(input.adminEmail, input.adminName ?? "Admin");
  return db.transaction(async (tx) => {
    let clubId = input.clubId;
    if (!clubId) {
      const clubs = await tx.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs);
      if (clubs.length !== 1) throw new CliError(`Es gibt ${clubs.length} Vereine. Bitte --club-id angeben: ${clubs.map((c) => `${c.id} (${c.name})`).join(", ") || "keiner"}.`);
      clubId = clubs[0]!.id;
    } else {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clubId)) throw new CliError(`Ungültige Vereins-ID: ${clubId}`);
      const [c] = await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, clubId));
      if (!c) throw new CliError(`Verein ${clubId} nicht gefunden.`);
    }
    const [user] = await tx.select().from(s.users).where(sql`lower(${s.users.email}) = ${admin.email}`);
    if (!user && !input.adminName) {
      throw new CliError(`Kein Konto mit ${admin.email}. Nichts verschickt. Tippfehler? Sonst einen neuen Admin mit zusätzlich --admin-name "Vorname Nachname" einladen.`);
    }
    const isAdmin = user ? (await tx.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, clubId), eq(s.clubRoles.userId, user.id), eq(s.clubRoles.role, "admin")))).length > 0 : false;
    const hasPassword = user ? (await tx.select({ id: s.accounts.id }).from(s.accounts).where(and(eq(s.accounts.userId, user.id), isNotNull(s.accounts.password)))).length > 0 : false;
    let mail: ResendResult["mail"];
    if (user && isAdmin && !hasPassword) {
      await enqueueSystemMail(tx, clubId, [user.id], "invite_new", {});
      mail = "invite_new";
    } else if (user && isAdmin) {
      return { clubId, mail: "none" };
    } else {
      // Kein Konto oder Konto ohne Admin-Rolle in diesem Verein: gleicher Weg wie beim Anlegen. Die Einladung nennt, was
      // eingegeben wurde.
      const r = await invitePerson(tx, clubId, null, { email: admin.email, name: input.adminName ? admin.name : admin.email, clubRole: "admin", staff: [], parentOfPlayerIds: [] });
      mail = r.created ? "invite_new" : "invite_existing";
      if (r.created) {
        await tx.insert(s.auditLog).values({ clubId, actorId: null, action: "club:resend_admin_invite", subject: { adminUserId: r.userId, mail, newAccount: true } });
        return { clubId, mail, newAccount: true };
      }
    }
    await tx.insert(s.auditLog).values({ clubId, actorId: null, action: "club:resend_admin_invite", subject: { adminUserId: user?.id ?? null, mail } });
    return { clubId, mail };
  });
}

const HELP = `Verein anlegen:
  club:create --name "EC Musterstadt" --admin-email admin@example.org --admin-name "Vorname Nachname" [--timezone Europe/Berlin] [--force]
Einladung des Admins neu schicken:
  club:create --resend --admin-email admin@example.org [--club-id <uuid>] [--admin-name "Vorname Nachname" (nur für einen neuen Admin)]`;

/** Einstieg für die Kommandozeile. Gibt den Exit-Code zurück (für Tests ohne `process.exit`). */
export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env, out: (line: string) => void = console.log): Promise<number> {
  let args;
  try {
    args = parseArgs({ args: argv, strict: true, options: {
      name: { type: "string" }, "admin-email": { type: "string" }, "admin-name": { type: "string" }, timezone: { type: "string" },
      "club-id": { type: "string" }, force: { type: "boolean" }, resend: { type: "boolean" }, help: { type: "boolean" },
    } }).values;
  } catch (e) {
    out(`Fehler: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  if (args.help) { out(HELP); return 0; }
  if (!env.DATABASE_URL) { out("Fehler: DATABASE_URL fehlt."); return 2; }
  if (!args["admin-email"] || (!args.resend && (!args.name || !args["admin-name"]))) { out(`Fehler: Angaben fehlen.\n\n${HELP}`); return 2; }
  if (!env.SMTP_URL?.trim() && env.MAIL_TRANSPORT !== "microsoft-graph") out("Warnung: SMTP_URL ist nicht gesetzt. Die Einladung bleibt in der Warteschlange, bis die API mit Mailserver läuft.");
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    if (args.resend) {
      const r = await resendAdminInvite(db, { adminEmail: args["admin-email"], adminName: args["admin-name"], clubId: args["club-id"] });
      out(r.mail === "none"
        ? "Diese Person ist schon Admin und hat ein Passwort. Nichts verschickt. Sie kann „Passwort vergessen“ auf der Anmeldeseite nutzen."
        : r.newAccount
        ? `Neuer Admin ${args["admin-email"]} für Verein ${r.clubId} angelegt, Einladung (Passwort setzen) in der Warteschlange. Die laufende API verschickt sie innerhalb einer Minute.`
        : `Neue Einladung für Verein ${r.clubId} in der Warteschlange (${r.mail === "invite_new" ? "Passwort setzen" : "Einladung bestätigen"}). Die laufende API verschickt sie innerhalb einer Minute.`);
      return 0;
    }
    const r = await createClub(db, { name: args.name!, adminEmail: args["admin-email"], adminName: args["admin-name"]!, timezone: args.timezone, force: args.force });
    out(`Verein angelegt: ${args.name!.trim()} (ID ${r.clubId}).`);
    out(r.newAccount
      ? `Der Admin bekommt eine Mail mit dem Link zum Passwort-Setzen (7 Tage gültig). Die laufende API verschickt sie innerhalb einer Minute.`
      : `Für diese E-Mail gibt es schon ein Konto. Die Person bekommt eine Einladung und muss sie nach dem Anmelden bestätigen.`);
    out("Nächster Schritt: anmelden und unter „Stammdaten“ Saison und Teams anlegen. Kommt keine Mail: club:create --resend --admin-email ... oder „Passwort vergessen“.");
    return 0;
  } catch (e) {
    if (e instanceof CliError) { out(`Fehler: ${e.message}`); return 1; }
    throw e;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
