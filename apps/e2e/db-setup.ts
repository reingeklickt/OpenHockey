// Legt die E2E-Datenbank frisch an (Migrationen + Dummy-Verein). Läuft vor dem Start der API: `tsx db-setup.ts`.
import pg from "pg";
import { runMigrations, createDb, seedDummy } from "@openhockey/db";

export const E2E_DB = "openhockey_e2e";

async function main() {
  const admin = process.env.E2E_ADMIN_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/postgres";
  const url = process.env.E2E_DATABASE_URL ?? `postgres://oh:oh@localhost:5432/${E2E_DB}`;
  if (new URL(url).pathname !== `/${E2E_DB}`) throw new Error(`E2E_DATABASE_URL muss auf die Datenbank ${E2E_DB} zeigen (Schutz vor dem Überschreiben anderer Datenbanken).`);
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  await c.query(`drop database if exists ${E2E_DB} with (force)`);
  await c.query(`create database ${E2E_DB}`);
  await c.end();
  await runMigrations(url);
  const { db, pool } = createDb(url);
  await seedDummy(db);
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
