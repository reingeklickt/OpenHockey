/**
 * #324: Zweiten Faktor eines Kontos auf dem Server zurücksetzen (Handy verloren, keine Wiederherstellungscodes, und niemand im Verein kann helfen:
 * einzige Admin-Person oder Konto in mehreren Vereinen).
 *
 *   docker compose run --rm api pnpm mfa:reset person@example.org
 *
 * Vorher sicherstellen, dass die Bitte wirklich von der Person kommt. Beendet alle Sitzungen, steht im Audit-Log und geht als Mail an die Person.
 */
import "reflect-metadata";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { createDb, schema as s, type Db } from "@openhockey/db";
import { CliError } from "./club-create";
import { recordTwoFactorChange, resetTwoFactor } from "./two-factor";

export async function resetByEmail(db: Db, email: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${email.trim().toLowerCase()}`).for("update");
    if (!user) throw new CliError(`Kein Konto mit ${email}. Nichts geändert.`);
    if (!(await resetTwoFactor(tx, user.id))) throw new CliError(`${email} hat keinen zweiten Faktor. Nichts geändert.`);
    await recordTwoFactorChange(tx, user.id, "reset", { actorId: null });
    return user.id;
  });
}

const HELP = "Zweiten Faktor zurücksetzen:\n  mfa:reset person@example.org";

/** Einstieg für die Kommandozeile. Gibt den Exit-Code zurück (für Tests ohne `process.exit`). */
export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env, out: (line: string) => void = console.log): Promise<number> {
  if (argv.includes("--help")) { out(HELP); return 0; }
  const [email, ...rest] = argv;
  if (!email || rest.length || !email.includes("@")) { out(`Fehler: Genau eine E-Mail-Adresse angeben.\n\n${HELP}`); return 2; }
  if (!env.DATABASE_URL) { out("Fehler: DATABASE_URL fehlt."); return 2; }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    await resetByEmail(db, email);
    out(`Zweiter Faktor von ${email} zurückgesetzt, alle Sitzungen beendet. Die Person meldet sich wieder nur mit dem Passwort an und bekommt eine Mail.`);
    out("Ist im Verein ein Bereich mit sensiblen Daten an, richtet sie den zweiten Faktor danach unter „Mein Konto“ neu ein.");
    return 0;
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    out(`Fehler: ${e.message}`);
    return 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
