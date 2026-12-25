import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { createDb } from "./client";
import { exportClubFile } from "./club-file";
import * as s from "./schema";
import { TESTVEREIN_NAME } from "./seed-testverein";

/** Testverein aus der Datenbank als Datei zum Hochladen ausgeben: `pnpm --filter @openhockey/db export:testverein <datei.json>`. */
const target = process.argv[2];
const { db, pool } = createDb();
try {
  if (!target) throw new Error("Bitte einen Dateinamen angeben, z. B. testverein.json");
  const [club] = await db.select({ id: s.clubs.id }).from(s.clubs).where(sql`lower(${s.clubs.name}) = lower(${TESTVEREIN_NAME})`);
  if (!club) throw new Error("Den Testverein gibt es in dieser Datenbank nicht. Erst: pnpm --filter @openhockey/db seed:testverein");
  writeFileSync(target, JSON.stringify(await exportClubFile(db, club.id)));
  console.log(`Testverein geschrieben: ${target}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await pool.end();
}
