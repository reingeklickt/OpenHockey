import type pg from "pg";

interface Column { table: string; column: string; type: string }

/**
 * Zeitsprung für EINEN Verein (#458): Alle Zeitpunkte und Tage seiner Daten rücken um `days` Tage zurück. Für den Verein ist danach genau diese Zeit
 * vergangen, die Abstände bleiben gleich, und die API rechnet weiter mit ihrer echten Uhr. Andere Vereine und Konten bleiben unberührt.
 * Die Tabellen kommen aus dem Datenbankschema (Spalte `club_id` oder Pflichtverweis auf eine schon gefundene Tabelle), damit neue nicht fehlen.
 * Ein freiwilliger Verweis zählt nicht: Ein Termin ohne Halle bliebe sonst stehen.
 */
export async function passDays(sql: pg.Client, clubId: string, days: number): Promise<void> {
  const columns = (await sql.query<Column>(`select c.table_name as "table", c.column_name as "column", c.data_type as type
    from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`)).rows;
  const links = (await sql.query<{ table: string; column: string; target: string; key: string }>(`select r.relname as "table", a.attname as "column", f.relname as target, k.attname as key
    from pg_constraint x join pg_class r on r.oid = x.conrelid join pg_class f on f.oid = x.confrelid
    join pg_attribute a on a.attrelid = x.conrelid and a.attnum = x.conkey[1] join pg_attribute k on k.attrelid = x.confrelid and k.attnum = x.confkey[1]
    where x.contype = 'f' and a.attnotnull and array_length(x.conkey, 1) = 1 and x.connamespace = 'public'::regnamespace`)).rows;
  const scope = new Map(columns.filter((c) => c.column === "club_id").map((c) => [c.table, "club_id = $1"]));
  for (let size = -1; size !== scope.size;) {
    size = scope.size;
    for (const l of links) {
      const target = scope.get(l.target);
      // Konten gehören keinem Verein; was nur an einem Konto hängt (Sitzung, Gerät), bleibt stehen.
      if (target && !scope.has(l.table) && l.table !== "users" && l.table !== "clubs") scope.set(l.table, `"${l.column}" in (select "${l.key}" from "${l.target}" where ${target})`);
    }
  }
  await sql.query("begin");
  try {
    for (const [table, where] of scope) {
      const moved = columns.filter((c) => c.table === table && c.column !== "birth_date" && (c.type === "date" || c.type.startsWith("timestamp")));
      if (!moved.length) continue;
      const set = moved.map((c) => `"${c.column}" = "${c.column}" - ${c.type === "date" ? "$2::int" : "make_interval(days => $2::int)"}`).join(", ");
      // Zeile für Zeile, das Älteste zuerst: Zeiträume, die sich nicht überschneiden dürfen (Saisons, Kader), stoßen so auch zwischendurch nicht aneinander.
      const first = `least(${moved.filter((c) => c.column !== "created_at" || moved.length === 1).map((c) => `"${c.column}"::timestamptz`).join(", ")})`;
      for (const row of (await sql.query<{ at: string }>(`select ctid::text as at from "${table}" where ${where} order by ${first} for update`, [clubId])).rows) {
        await sql.query(`update "${table}" set ${set} where ctid = $1::tid`, [row.at, days]);
      }
    }
    await sql.query("commit");
  } catch (e) {
    await sql.query("rollback");
    throw e;
  }
}
