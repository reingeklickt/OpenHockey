import { sql } from "drizzle-orm";
import { DEFAULT_FINANCE_CATEGORIES } from "@openhockey/shared";
import { financeCategories, financeSettings } from "./schema";
import type { Tx } from "./write";

/** M29: beim Einschalten der Finanzen. Legt die Zeile mit den Angaben des Vereins an (Name schon eingetragen) und schlägt Kategorien vor, wenn es noch keine gibt. */
export async function seedFinance(tx: Tx, clubId: string) {
  await tx.insert(financeSettings).values({ clubId, legalName: sql`(select name from clubs where id = ${clubId})` }).onConflictDoNothing();
  const has = await tx.execute(sql`select 1 from ${financeCategories} where club_id = ${clubId} limit 1`);
  if (!has.rows.length) await tx.insert(financeCategories).values(DEFAULT_FINANCE_CATEGORIES.map((c, i) => ({ clubId, ...c, sort: (i + 1) * 10 }))).onConflictDoNothing();
}
