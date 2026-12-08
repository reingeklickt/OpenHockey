import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { createDb } from "./client";

export async function runMigrations(url?: string) {
  const { db, pool } = createDb(url);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  await pool.end();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations().then(() => console.log("Migrationen fertig."));
}
