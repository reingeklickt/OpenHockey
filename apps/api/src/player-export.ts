/**
 * #325: Vollständige Auskunft zu einem Spieler auf dem Server erstellen, wenn die Familie kein Konto hat und keines will. In der App
 * bekommt ein Admin sie ohne sensible Daten.
 *
 *   docker compose run --rm -T api pnpm --silent player:export <Spieler-ID> > auskunft.json
 *
 * Vorher sicherstellen, dass die Bitte wirklich von der Familie kommt. Steht im Audit-Log und in den Protokollen, die die Familie sieht.
 */
import "reflect-metadata";
import { pathToFileURL } from "node:url";
import { and, eq, isNull } from "drizzle-orm";
import { createDb, schema as s, type Db } from "@openhockey/db";
import { CliError } from "./club-create";
import { playerExport } from "./privacy.controller";

export async function exportOnServer(db: Db, playerId: string) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(s.players).where(and(eq(s.players.id, playerId), isNull(s.players.anonymizedAt)));
    if (!p) throw new CliError(`Kein Athlet mit der ID ${playerId}.`);
    const data = await playerExport(tx, p, { full: true, userId: null }, new Date());
    await tx.insert(s.auditLog).values({ clubId: p.clubId, actorId: null, action: "privacy:export", subject: { playerId, op: "server" } });
    return data;
  });
}

const HELP = "Vollständige Auskunft zu einem Athleten (JSON auf die Standardausgabe):\n  player:export <Athleten-ID>";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Einstieg für die Kommandozeile. Meldungen gehen an `err`, damit in der Datei nur das JSON steht. */
export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env, out: (text: string) => void = console.log, err: (text: string) => void = console.error): Promise<number> {
  if (argv.includes("--help")) { err(HELP); return 0; }
  const [id, ...rest] = argv;
  if (!id || rest.length || !UUID.test(id)) { err(`Fehler: Genau eine Athleten-ID angeben.\n\n${HELP}`); return 2; }
  if (!env.DATABASE_URL) { err("Fehler: DATABASE_URL fehlt."); return 2; }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    out(JSON.stringify(await exportOnServer(db, id), null, 2));
    err("Auskunft erstellt. Sie enthält Gesundheitsdaten: sicher übergeben und die Datei danach löschen.");
    return 0;
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    err(`Fehler: ${e.message}`);
    return 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 1; });
}
