import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { createDb, isTestEmail, TESTVEREIN_NAME, type Db } from "@openhockey/db";
import { csvCell } from "./csv-import";
import { IMPORT_KINDS } from "./data-import/kinds";

/**
 * Testverein als CSV-Dateien, eine je Bereich von „Daten importieren“: `pnpm --filter @openhockey/api export:testverein-csv <ordner>`.
 * Damit lässt sich jeder Import mit vollständigen Daten ausprobieren (docs/Datenimport.md).
 */
const DAY = (x: string) => `to_char(${x}, 'DD.MM.YYYY')`;
const LOCAL = (x: string, format: string) => `to_char(${x} at time zone c.timezone, '${format}')`;
const STAFF = "case sa.role when 'head_coach' then 'Cheftrainer' when 'assistant_coach' then 'Co-Trainer' when 'team_manager' then 'Mannschaftsleitung' else 'Betreuung' end";
const TEAM = "join teams t on t.club_id = c.id join seasons se on se.id = t.season_id";

/** Je Bereich eine Abfrage mit den Spaltennamen der Vorlage; fehlende Spalten bleiben leer. */
const QUERIES: Record<string, string> = {
  teams: `select se.name saison, ${DAY("se.start_date")} saison_beginn, ${DAY("se.end_date")} saison_ende, ${DAY("se.transfer_from")} wechselfrist_von, ${DAY("se.transfer_to")} wechselfrist_bis,
    t.name team, t.age_group altersklasse, a.name abteilung from clubs c ${TEAM} left join areas a on a.id = t.area_id where c.id = $1 order by se.start_date, a.sort, t.name`,
  venues: `select v.name halle, case v.kind when 'ice' then 'eis' when 'hall' then 'halle' else 'sonstige' end art, v.address adresse from venues v where v.club_id = $1 order by v.name`,
  "ice-times": `select v.name halle, t.name team, se.name saison, (array['Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag','Sonntag'])[i.weekday] wochentag,
    to_char(i.starts_at, 'HH24:MI') beginn, to_char(i.ends_at, 'HH24:MI') ende from clubs c ${TEAM} join ice_slots i on i.team_id = t.id join venues v on v.id = i.venue_id where c.id = $1 order by i.weekday, i.starts_at, v.name`,
  players: `select p.first_name vorname, p.last_name nachname, ${DAY("p.birth_date")} geburtsdatum, se.name saison, t.name team, n.number nummer,
    case p.position when 'goalie' then 'Torhüter' when 'defense' then 'Verteidigung' when 'forward' then 'Sturm' end position, case p.shoots when 'left' then 'links' when 'right' then 'rechts' end schusshand,
    case m.kind when 'primary' then 'stamm' when 'secondary' then 'zweitteam' else 'gast' end kaderart,
    case when (m.valid_from at time zone c.timezone)::date > se.start_date then ${DAY("(m.valid_from at time zone c.timezone)::date")} end von,
    case when (m.valid_to at time zone c.timezone)::date <= se.end_date then ${DAY("(m.valid_to at time zone c.timezone)::date - 1")} end bis,
    (select u.email from users u where u.id = p.user_id) email, e.names[1] eltern_name_1, e.mails[1] eltern_email_1, e.names[2] eltern_name_2, e.mails[2] eltern_email_2
    from clubs c ${TEAM} join team_memberships m on m.team_id = t.id join players p on p.id = m.player_id left join player_numbers n on n.team_id = t.id and n.player_id = p.id
    left join lateral (select array_agg(u.name order by u.email) names, array_agg(u.email order by u.email) mails from parent_player_links l join users u on u.id = l.parent_user_id where l.player_id = p.id) e on true
    where c.id = $1 order by se.start_date, t.name, m.kind, p.last_name, p.first_name, p.birth_date`,
  staff: `select u.name "name", u.email, se.name saison, t.name team, ${STAFF} aufgabe, sa.title funktion,
    pr.licenses->0->>'name' lizenz_1, ${DAY("(pr.licenses->0->>'validUntil')::date")} lizenz_1_bis, pr.licenses->1->>'name' lizenz_2, ${DAY("(pr.licenses->1->>'validUntil')::date")} lizenz_2_bis,
    pr.licenses->2->>'name' lizenz_3, ${DAY("(pr.licenses->2->>'validUntil')::date")} lizenz_3_bis
    from clubs c ${TEAM} join staff_assignments sa on sa.team_id = t.id join users u on u.id = sa.user_id left join person_profiles pr on pr.user_id = u.id and pr.club_id = c.id where c.id = $1 order by se.start_date, t.name, sa.role, u.name`,
  transfers: `select p.first_name vorname, p.last_name nachname, ${DAY("p.birth_date")} geburtsdatum, case x.direction when 'in' then 'Zugang' else 'Abgang' end richtung, x.other_club verein, ${DAY("x.transferred_on")} datum, x.note hinweis
    from players p join player_club_transfers x on x.player_id = p.id where p.club_id = $1 order by x.transferred_on, p.last_name`,
  passes: `select p.first_name vorname, p.last_name nachname, ${DAY("p.birth_date")} geburtsdatum, x.association verband, x.number nummer, ${DAY("x.valid_from")} von, ${DAY("x.valid_to")} bis
    from players p join player_passes x on x.player_id = p.id where p.club_id = $1 order by p.last_name, p.first_name, p.birth_date, x.association, x.number`,
  trainings: `select se.name saison, t.name team, ${LOCAL("e.starts_at", "DD.MM.YYYY")} datum, ${LOCAL("e.starts_at", "HH24:MI")} beginn, ${LOCAL("e.ends_at", "HH24:MI")} ende, e.location halle, e.note hinweis, e.attendance_present anwesend, e.attendance_total eingeladen
    from clubs c ${TEAM} join events e on e.team_id = t.id and e.type = 'training' where c.id = $1 order by e.starts_at, t.name`,
  games: `select se.name saison, t.name team, ${LOCAL("e.starts_at", "DD.MM.YYYY")} datum, ${LOCAL("e.starts_at", "HH24:MI")} uhrzeit, ${LOCAL("e.ends_at", "HH24:MI")} ende, g.opponent gegner, case when g.home then 'heim' else 'auswärts' end heim,
    case when g.home then e.location end halle, co.name wettbewerb, 'Liga' art, g.goals_for tore, g.goals_against gegentore, case g.overtime when 'ot' then 'Verlängerung' when 'so' then 'Penaltyschießen' end entscheidung
    from clubs c ${TEAM} join events e on e.team_id = t.id and e.type = 'game' join games g on g.event_id = e.id left join competitions co on co.id = g.competition_id where c.id = $1 order by e.starts_at, t.name`,
  duties: `select se.name saison, t.name team, ${LOCAL("e.starts_at", "DD.MM.YYYY")} datum, ${LOCAL("e.starts_at", "HH24:MI")} uhrzeit, h.kind dienst, h.slots plaetze, h.note hinweis,
    (select string_agg(u.email, '|' order by u.email) from helper_signups hs join users u on u.id = hs.user_id where hs.task_id = h.id) uebernommen_von
    from clubs c ${TEAM} join events e on e.team_id = t.id and e.type = 'game' join helper_tasks h on h.event_id = e.id where c.id = $1 order by e.starts_at, t.name, h.kind`,
  exercises: `select x.title uebung, x.description beschreibung, x.duration_min dauer, array_to_string(x.tags, '|') schlagworte from exercises x where x.club_id = $1 order by x.title`,
  plans: `select tp.title plan, se.name saison, t.name team, ${LOCAL("e.starts_at", "DD.MM.YYYY")} datum, ${LOCAL("e.starts_at", "HH24:MI")} uhrzeit,
    (select string_agg(p.first_name || ' ' || p.last_name || ' (' || ${DAY("p.birth_date")} || ')', '|' order by p.last_name) from training_plan_players x join players p on p.id = x.player_id where x.plan_id = tp.id) spieler,
    tp.note hinweis, case when tp.visible_to_players then 'ja' end sichtbar, i.title_snapshot uebung, i.duration_min dauer, i.note notiz
    from clubs c join training_plans tp on tp.club_id = c.id left join teams t on t.id = tp.team_id left join seasons se on se.id = t.season_id left join events e on e.id = tp.event_id join training_plan_items i on i.plan_id = tp.id
    where c.id = $1 order by tp.team_id is not null, t.name, e.starts_at nulls first, tp.title, tp.id, i.sort`,
  tests: `select se.name saison, t.name team, ${DAY("d.held_on")} datum, d.name testtag, p.first_name vorname, p.last_name nachname, ${DAY("p.birth_date")} geburtsdatum, m.key test, x.attempt versuch, replace(trim_scale(x.value)::text, '.', ',') wert
    from clubs c ${TEAM} join test_days d on d.team_id = t.id join measurements x on x.test_day_id = d.id join players p on p.id = x.player_id join metric_definitions m on m.id = x.metric_id where c.id = $1
    order by d.held_on, t.name, p.last_name, p.first_name, m.key, x.attempt`,
};

/** Dateiname (in Einlesereihenfolge nummeriert) und Inhalt. Nur für Testvereine, wie der Export als JSON-Datei. */
export async function testClubCsv(db: Db, clubId: string): Promise<{ kind: string; file: string; csv: string }[]> {
  // Alle Konten, die in den Dateien vorkommen können, auch beendete Aufgaben im Trainerstab und Eltern ehemaliger Spieler.
  const people = (await db.execute(sql`select u.email from users u where u.id in (
    select cp.user_id from club_people cp where cp.club_id = ${clubId}
    union select sa.user_id from staff_assignments sa join teams t on t.id = sa.team_id where t.club_id = ${clubId}
    union select p.user_id from players p where p.club_id = ${clubId}
    union select l.parent_user_id from parent_player_links l join players p on p.id = l.player_id where p.club_id = ${clubId}
    union select hs.user_id from helper_signups hs join helper_tasks h on h.id = hs.task_id join events e on e.id = h.event_id join teams t on t.id = e.team_id where t.club_id = ${clubId})`)).rows as { email: string }[];
  if (people.some((u) => !isTestEmail(u.email))) throw new Error("Der Verein hat Konten mit echten Adressen. Nur Testvereine lassen sich ausgeben.");
  const out: { kind: string; file: string; csv: string }[] = [];
  for (const [i, kind] of IMPORT_KINDS.entries()) {
    // Der Testverein hat kein Adressbuch: Anschriften stehen bewusst in keiner seiner Dateien.
    if (!QUERIES[kind.id]) continue;
    const [before, after] = QUERIES[kind.id]!.split("$1") as [string, string];
    const rows = (await db.execute(sql`${sql.raw(before)}${clubId}${sql.raw(after)}`)).rows as Record<string, string | number | null>[];
    const columns = kind.columns.map((c) => c.key);
    out.push({ kind: kind.id, file: `${String(i + 1).padStart(2, "0")}-${kind.id}.csv`, csv: `\uFEFF${[columns, ...rows.map((r) => columns.map((c) => r[c] ?? null))].map((r) => r.map(csvCell).join(";")).join("\n")}\n` });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { db, pool } = createDb();
  try {
    const target = process.argv[2];
    if (!target) throw new Error("Bitte einen Ordner angeben, z. B. testdaten/csv");
    const club = (await db.execute(sql`select id from clubs where lower(name) = lower(${TESTVEREIN_NAME})`)).rows[0] as { id: string } | undefined;
    if (!club) throw new Error("Den Testverein gibt es in dieser Datenbank nicht. Erst: pnpm --filter @openhockey/db seed:testverein");
    mkdirSync(target, { recursive: true });
    const files = await testClubCsv(db, club.id);
    for (const f of files) writeFileSync(join(target, f.file), f.csv);
    console.log(`${files.length} Dateien geschrieben: ${target}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
