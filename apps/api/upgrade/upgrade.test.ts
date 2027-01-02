import "reflect-metadata";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activeModules } from "@openhockey/shared";
import { createDb, schema as s } from "@openhockey/db";
import { anonymizeAccount, anonymizePlayer } from "../src/privacy.controller";
import { runRetention } from "../src/retention";

/**
 * #457: Update einer Datenbank, die der Code einer ÄLTEREN Version angelegt hat (old-data.ts), normal und mit Unterbrechung, danach eine
 * verschlüsselte alte Sicherung samt Löschliste. Aufruf nur über scripts/upgrade-test.sh. Im Protokoll stehen nur Zahlen, keine Namen.
 */
const WORK = process.env.UPGRADE_WORK!, BASE = process.env.UPGRADE_BASE_URL!;
const url = (name: string) => `${BASE}/openhockey_upgrade_${name}`;
const repo = fileURLToPath(new URL("../../../", import.meta.url));
// Der Pfad von tsx, nicht der Befehl: So ist der gestartete Prozess selbst die Migration, und SIGKILL trifft sie.
const tsx = createRequire(import.meta.url).resolve("tsx");

const EC = "EC Dummy Eisbären", OTHER = "Fremdverein (nur für Trennungstests)";
type Sums = Record<"active" | "erased" | "members" | "open" | "decided" | "notes" | "invitations" | "names" | "passes" | "entries" | "sections" | "attempts" | "corrected" | "consents" | "revoked" | "foreign", number>;
// Sollzahlen je Verein, vorab aus old-data.ts abgeleitet: 20 Athleten im EC, einer früher anonymisiert (Emil); 3 im Fremdverein, Yara anonymisiert.
// notes/names: Notiz am Antrag bzw. Name in der Einladung. Beides ließ die alte Version auch bei Anonymisierten stehen (#446, #456).
const ec: Sums = { active: 19, erased: 1, members: 19, open: 1, decided: 5, notes: 6, invitations: 1, names: 6, passes: 5, entries: 5, sections: 5, attempts: 10, corrected: 5, consents: 4, revoked: 1, foreign: 0 };
const other: Sums = { active: 2, erased: 1, members: 2, open: 1, decided: 1, notes: 2, invitations: 1, names: 2, passes: 1, entries: 1, sections: 1, attempts: 2, corrected: 1, consents: 1, revoked: 0, foreign: 0 };
const noCareer = { passes: 0, entries: 0, sections: 0 };
const SOURCES = [
  { db: "v0121", from: "v0.12.1", last: "0058_sensitive_access_log", before: { [EC]: { ...ec, ...noCareer }, [OTHER]: { ...other, ...noCareer } },
    after: { [EC]: { ...ec, ...noCareer, notes: 5, names: 5 }, [OTHER]: { ...other, ...noCareer, notes: 1, names: 1 } }, cleared: { transferNotes: 2, invitationNames: 2, leftovers: 0 } },
  { db: "v0130", from: "v0.13.0", last: "0064_karriere_erinnerung", before: { [EC]: ec, [OTHER]: other },
    after: { [EC]: { ...ec, notes: 5, names: 5 }, [OTHER]: { ...other, notes: 1, names: 1 } }, cleared: { transferNotes: 2, invitationNames: 2, leftovers: 0 } },
  // #449: v0.13.0, zurück auf v0.12.1, dort Finn anonymisiert: Pass, Eintrag und Abschnitt blieben stehen.
  { db: "zurueck", from: "v0.13.0, zurück auf v0.12.1", last: "0064_karriere_erinnerung",
    before: { [EC]: { ...ec, active: 18, erased: 2, members: 18, attempts: 8, corrected: 4, consents: 3 }, [OTHER]: other },
    after: { [EC]: { ...ec, active: 18, erased: 2, members: 18, attempts: 8, corrected: 4, consents: 3, notes: 4, names: 4, passes: 4, entries: 4, sections: 4 }, [OTHER]: { ...other, notes: 1, names: 1 } },
    cleared: { transferNotes: 3, invitationNames: 3, leftovers: 3 } },
] as const;

type Conn = ReturnType<typeof createDb>;
const open = new Map<string, Conn>();
const conn = (name: string) => { let c = open.get(name); if (!c) open.set(name, c = createDb(url(name))); return c; };
const close = async (name: string) => { await open.get(name)?.pool.end(); open.delete(name); };
const rows = async <T>(name: string, q: string, params: unknown[] = []) => (await conn(name).pool.query(q, params)).rows as T[];
const admin = createDb(`${BASE}/postgres`);
/** Kopie einer Testdatenbank (`from` leer: neue leere). Die Vorlage darf dabei keine Verbindung haben. */
async function create(name: string, from?: string) {
  if (from) await close(from);
  await admin.pool.query(`create database openhockey_upgrade_${name} ${from ? `template openhockey_upgrade_${from}` : ""}`);
}

const protocol: string[] = [];
const log = (step: string, started: number, result: string) => protocol.push(`| ${step} | ${((Date.now() - started) / 1000).toFixed(1)} s | ${result} |`);

/** Startet dieselbe Datei wie der Dienst `migrate` im Compose. */
function migrate(name: string) {
  const child = spawn(process.execPath, ["--import", tsx, `${repo}packages/db/src/migrate.ts`], { cwd: `${repo}packages/db`, env: { ...process.env, DATABASE_URL: url(name) }, stdio: "ignore" });
  return { child, done: once(child, "exit") as Promise<[number | null, NodeJS.Signals | null]> };
}
async function until<T>(what: string, probe: () => Promise<T | undefined>): Promise<T> {
  for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) { const v = await probe(); if (v !== undefined) return v; }
  throw new Error(`Nach 30 s nicht eingetreten: ${what}`);
}
const waiting = (name: string) => rows<{ pid: number; query: string }>(name, "select pid, query from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");

const journalFile = JSON.parse(readFileSync(`${repo}packages/db/drizzle/meta/_journal.json`, "utf8")) as { entries: { tag: string; when: number }[] };
const EXPECTED_JOURNAL = journalFile.entries.map((e) => ({ tag: e.tag, hash: createHash("sha256").update(readFileSync(`${repo}packages/db/drizzle/${e.tag}.sql`, "utf8")).digest("hex") }));
const TARGET = EXPECTED_JOURNAL.at(-1)!.tag;
const journal = async (name: string) => (await rows<{ hash: string; when: string }>(name, `select hash, created_at as "when" from drizzle.__drizzle_migrations order by id`))
  .map((r) => ({ tag: journalFile.entries.find((e) => e.when === Number(r.when))?.tag, hash: r.hash }));

const columns = (name: string) => rows<{ t: string; cols: string[] }>(name, `select table_name::text t, array_agg(quote_ident(column_name) order by ordinal_position)::text[] cols from information_schema.columns
  join information_schema.tables using (table_schema, table_name) where table_schema = 'public' and table_type = 'BASE TABLE' group by 1 order by 1`);
/** Inhalt je Tabelle als Prüfsumme über die Spalten in `of`: gleich heißt keine Zeile verloren, doppelt oder verändert. */
async function content(name: string, of: { t: string; cols: string[] }[]) {
  const out: Record<string, string> = {};
  for (const { t, cols } of of) out[t] = (await rows<{ v: string }>(name, `select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') v from (select ${cols.join(", ")} from "${t}") x`))[0]!.v;
  return out;
}
/** Schema ohne die Zufallsmarken neuerer pg_dump-Versionen. */
const schemaOf = (name: string) => execFileSync("pg_dump", ["--schema-only", "--no-owner", url(name)], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter((l) => !/^\\(un)?restrict /.test(l)).join("\n");

async function sums(name: string): Promise<Record<string, Sums>> {
  // Pass und Karriere gibt es in v0.12.1 noch nicht.
  const [has] = await rows<{ v: boolean }>(name, "select to_regclass('player_passes') is not null v");
  const mine = (t: string, where = "true") => `(select count(*) from ${t} x join players p on p.id = x.player_id where p.club_id = c.id and ${where})`;
  const late = (t: string) => has!.v ? mine(t) : "0";
  const list = await rows<{ name: string } & Record<string, string>>(name, `select c.name,
    (select count(*) from players where club_id = c.id and anonymized_at is null) active, (select count(*) from players where club_id = c.id and anonymized_at is not null) erased,
    ${mine("team_memberships", "x.valid_from <= now() and (x.valid_to is null or x.valid_to > now()) and p.anonymized_at is null")} members,
    ${mine("transfer_requests", "x.status = 'requested'")} open, ${mine("transfer_requests", "x.status <> 'requested'")} decided, ${mine("transfer_requests", "x.note like '%möchte wechseln'")} notes,
    (select count(*) from club_invitations where club_id = c.id and expires_at > now()) invitations,
    (select count(*) from audit_log where club_id = c.id and action = 'user:invite' and subject ?| array['name', 'email']) names,
    ${late("player_passes")} passes, ${late("career_entries")} entries, ${late("career_sections")} sections,
    ${mine("measurements", "x.test_day_id is not null")} attempts, ${mine("measurements", "x.test_day_id is not null and x.revision > 1")} corrected,
    ${mine("consents", "x.revoked_at is null")} consents, ${mine("consents", "x.revoked_at is not null")} revoked,
    ${mine("team_memberships", "not exists (select 1 from teams t where t.id = x.team_id and t.club_id = c.id)")}
      + ${mine("transfer_requests", "not exists (select 1 from teams f join teams t on t.id = x.to_team_id where f.id = x.from_team_id and f.club_id = c.id and t.club_id = c.id)")} "foreign"
    from clubs c order by c.name`);
  return Object.fromEntries(list.map(({ name: club, ...n }) => [club, Object.fromEntries(Object.entries(n).map(([k, v]) => [k, Number(v)])) as Sums]));
}
/** Was von einzelnen Personen noch zu finden ist, nach den Vornamen aus old-data.ts. */
async function traces(name: string, names: string[]) {
  const [r] = await rows<Record<string, string>>(name, `select (select count(*) from transfer_requests where note = any($1)) notes,
    (select count(*) from audit_log where subject->>'name' = any($2)) names, (select count(*) from player_passes where number = any($3)) passes,
    (select count(*) from career_entries where title = any($4)) + (select count(*) from career_sections where section_id = any($2)) career,
    (select count(*) from players where first_name = any($2)) persons`,
  [names.map((n) => `${n} möchte wechseln`), names, names.map((n) => `TEST-${n}`), names.map((n) => `Turniersieg ${n}`)]);
  return Object.fromEntries(Object.entries(r!).map(([k, v]) => [k, Number(v)]));
}
const GONE = { notes: 0, names: 0, passes: 0, career: 0, persons: 0 }, KEPT = { notes: 1, names: 1, passes: 1, career: 2, persons: 1 };

beforeAll(async () => {
  await create("frisch");
  expect((await migrate("frisch").done)[0]).toBe(0);
});
afterAll(async () => {
  for (const name of [...open.keys()]) await close(name);
  await admin.pool.end();
  const commit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  writeFileSync(`${WORK}/protokoll.md`, [`### Update-Test (#457), Ziel ${commit} mit ${EXPECTED_JOURNAL.length} Migrationen bis \`${TARGET}\``, "",
    "| Schritt | Dauer | Ergebnis |", "| --- | --- | --- |", ...protocol, ""].join("\n"));
});

describe.each(SOURCES)("Update von $from", (src) => {
  const normal = `${src.db}_normal`, broken = `${src.db}_abbruch`;
  let oldColumns: Awaited<ReturnType<typeof columns>>, oldContent: Record<string, string>, start: Awaited<ReturnType<typeof journal>>;

  beforeAll(async () => {
    await create(normal, src.db); await create(broken, src.db);
    oldColumns = await columns(src.db); oldContent = await content(src.db, oldColumns); start = await journal(src.db);
  });

  it("geht vom erwarteten Stand und Bestand aus", async () => {
    expect(start.at(-1)!.tag).toBe(src.last);
    expect(start).toEqual(EXPECTED_JOURNAL.slice(0, start.length)); // Ausgelieferte Migrationen ändern sich nie.
    expect(await sums(src.db)).toEqual(src.before);
  });

  it("normal: jede Migration genau einmal, kein Eintrag verloren, Schema wie bei einer neuen Installation", async () => {
    const t = Date.now();
    expect((await migrate(normal).done)[0]).toBe(0);
    log(`${src.from}: normales Update ab \`${src.last}\``, t, `${EXPECTED_JOURNAL.length - start.length} Migrationen`);
    expect(await journal(normal)).toEqual(EXPECTED_JOURNAL);
    expect(await content(normal, oldColumns)).toEqual(oldContent);
    expect(await sums(normal)).toEqual(src.before);
    expect(schemaOf(normal)).toBe(schemaOf("frisch"));
  });

  it("neue Bereiche bleiben aus", async () => {
    const was = (JSON.parse(readFileSync(`${WORK}/${src.db}.json`, "utf8")) as { modules: string[] }).modules;
    for (const club of await rows<{ id: string }>(normal, "select id from clubs")) {
      const on = activeModules(await conn(normal).db.select({ moduleId: s.clubModules.moduleId, enabled: s.clubModules.enabled }).from(s.clubModules).where(eq(s.clubModules.clubId, club.id)));
      // Grundmodule und die abgetrennten Dienste und Fahrten gab es schon, sie hatten nur keinen eigenen Namen. Alles andere Neue ist aus.
      expect([...on].filter((id) => !was.includes(id)).sort()).toEqual(["carpools", "duties", "notify", "people", "privacy", "squads"]);
      expect(was.filter((id) => !([...on] as string[]).includes(id))).toEqual([]);
    }
  });

  // Zweimal hintereinander auf derselben Kopie, an zwei Stellen nach 0066: erst verliert die Migration die Datenbank, dann wird sie selbst hart beendet.
  it.each([
    { how: "Datenbank trennt die Verbindung bei 0067_mitglieder", table: "areas", at: /"areas" ADD COLUMN "federation_code"/, stop: async (_c: ChildProcess, pid: number) => { await admin.pool.query("select pg_terminate_backend($1)", [pid]); }, exit: [1, null] },
    { how: "Prozess hart beendet bei 0074_testversuche_geleert", table: "test_days", at: /"test_attempt_clears"/, stop: async (c: ChildProcess) => { c.kill("SIGKILL"); }, exit: [null, "SIGKILL"] },
  ])("unterbrochen: $how, danach ist alles wie vorher", async ({ how, table, at, stop, exit }) => {
    const t = Date.now(), lock = await conn(broken).pool.connect();
    try {
      await lock.query("begin"); await lock.query(`lock table "${table}" in row exclusive mode`); // wie eine laufende Änderung: hält die Migration genau hier an
      const run = migrate(broken);
      const [w] = await until("Migration wartet auf die Sperre", async () => { const x = await waiting(broken); return x.length ? x : undefined; });
      expect(w!.query).toMatch(at);
      await stop(run.child, w!.pid);
      expect(await run.done).toEqual(exit);
      await lock.query("rollback");
      await until("alte Verbindung ist beendet", async () => (await rows(broken, "select 1 from pg_stat_activity where pid = $1", [w!.pid])).length ? undefined : true);
    } finally { lock.release(true); }
    expect(await journal(broken)).toEqual(start);
    expect(await columns(broken)).toEqual(oldColumns);
    expect(await content(broken, oldColumns)).toEqual(oldContent);
    log(`${src.from}: Abbruch, ${how}`, t, `erwarteter Abbruch (${exit[1] ?? `Code ${String(exit[0])}`}), Bestand unverändert, ${start.length} Migrationen`);
  });

  it("erneuter Start: gleiches Ergebnis wie ohne Unterbrechung, ein weiterer Start ändert nichts", async () => {
    const t = Date.now();
    expect((await migrate(broken).done)[0]).toBe(0);
    log(`${src.from}: erneuter Start nach zwei Abbrüchen`, t, "Inhalt und Schema wie beim normalen Update");
    // Zeitpunkt des Updates selbst, in jeder Datenbank ein anderer.
    const all = (await columns(normal)).map((x) => x.t === "club_settings" && src.db === "v0121" ? { ...x, cols: x.cols.filter((c) => c !== "former_review_set_at") } : x);
    const check = async () => {
      expect(await journal(broken)).toEqual(EXPECTED_JOURNAL);
      expect(await content(broken, all)).toEqual(await content(normal, all));
      expect(schemaOf(broken)).toBe(schemaOf(normal));
    };
    await check();
    expect((await migrate(broken).done)[0]).toBe(0);
    await check();
  });

  it("Nacharbeiten: Reste früher Anonymisierter gehen, alle anderen behalten alles, der zweite Lauf findet nichts", async () => {
    const t = Date.now();
    for (const name of [normal, broken]) {
      const before = await rows<{ id: string }>(name, "select id from players where anonymized_at is null order by id");
      expect(await runRetention(conn(name).db)).toMatchObject({ ...src.cleared, passes: 0, consents: 0, health: 0, deactivated: 0 });
      expect(await sums(name)).toEqual(src.after);
      expect(await rows(name, "select id from players where anonymized_at is null order by id")).toEqual(before);
      expect(await runRetention(conn(name).db)).toMatchObject({ transferNotes: 0, invitationNames: 0, leftovers: 0 });
      expect(await sums(name)).toEqual(src.after);
    }
    log(`${src.from}: Nacharbeiten`, t, `Notizen ${src.cleared.transferNotes}, Einladungen ${src.cleared.invitationNames}, Pass/Karriere ${src.cleared.leftovers}; zweiter Lauf 0`);
  });
});

it("zwei Updates gleichzeitig: eines läuft durch, das andere bricht ab, nichts ist doppelt", async () => {
  const t = Date.now(), name = "v0130_doppelt";
  await create(name, "v0130");
  const lock = await conn(name).pool.connect();
  await lock.query("begin"); await lock.query(`lock table "areas" in row exclusive mode`);
  const runs = [migrate(name), migrate(name)];
  try {
    await until("beide warten", async () => (await waiting(name)).length === 2 ? true : undefined);
    await lock.query("rollback");
  } finally { lock.release(true); }
  expect((await Promise.all(runs.map((r) => r.done))).map(([code]) => code).sort()).toEqual([0, 1]);
  expect(await journal(name)).toEqual(EXPECTED_JOURNAL);
  expect(await sums(name)).toEqual({ [EC]: ec, [OTHER]: other });
  expect(schemaOf(name)).toBe(schemaOf("frisch"));
  log("v0.13.0: zwei Updates gleichzeitig", t, "eines erfolgreich, eines erwartet abgebrochen (Code 1), keine doppelte Migration");
});

describe("verschlüsselte Sicherung nach dem Update einspielen", () => {
  const live = "v0130_laufend", key = `${WORK}/schluessel`, wrong = `${WORK}/falsch`;
  const sh = (script: string, env: Record<string, string>, input?: string) => execFileSync("bash", ["-c", `set -euo pipefail; ${script}`],
    { env: { ...process.env, ...env }, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], cwd: `${repo}apps/api` });
  let erasures: string, finance: string, liveSums: Record<string, Sums>;
  const backup = async (name: string, file: string) => {
    await close(name);
    sh('pg_dump --no-owner "$DB" | gzip | age -r "$(age-keygen -y "$KEY")" -o "$FILE"', { DB: url(name), KEY: key, FILE: file });
    expect(readFileSync(file).subarray(0, 21).toString()).toBe("age-encryption.org/v1");
  };

  beforeAll(async () => {
    for (const f of [key, wrong]) sh('age-keygen -o "$F"', { F: f });
    await backup("v0130", `${WORK}/alt.age`); // wie update.sh: Sicherung mit der alten Version, kurz vor dem Update
    await create(live, "v0130");
    expect((await migrate(live).done)[0]).toBe(0);
    const [club] = await conn(live).db.select().from(s.clubs).where(eq(s.clubs.name, EC));
    // #450: Seit dem Update gibt es das Adressbuch. Ben und Greta bekommen einen Eintrag, Greta wird später anonymisiert.
    for (const p of await conn(live).db.select().from(s.players).where(and(eq(s.players.clubId, club!.id), inArray(s.players.firstName, ["Ben", "Greta"]))))
      await conn(live).db.insert(s.addressEntries).values({ clubId: club!.id, kind: "person", playerId: p.id, street: `Testweg ${p.firstName}` }); // Der Name steht beim Athleten.
    await backup(live, `${WORK}/neu.age`); // Sicherung nach dem Update, vor den Löschungen

    // „Neu anonymisiert“ und widerrufen: nach beiden Sicherungen, mit dem heutigen Code.
    const { db } = conn(live), now = new Date();
    const find = async (n: string) => (await db.select().from(s.players).where(and(eq(s.players.clubId, club!.id), eq(s.players.firstName, n))))[0]!.id;
    const greta = await find("Greta"), ben = await find("Ben");
    await db.transaction(async (tx) => { const entry = await anonymizePlayer(tx, greta, null, now); await tx.insert(s.auditLog).values({ clubId: club!.id, action: "privacy:erase", subject: { playerId: greta, ...entry } }); });
    await db.update(s.consents).set({ revokedAt: now }).where(eq(s.consents.playerId, ben));
    const [parent] = await db.select().from(s.users).where(eq(s.users.email, "eltern5@dummy.test"));
    await db.transaction(async (tx) => { await anonymizeAccount(tx, parent!.id, now); await tx.insert(s.auditLog).values({ clubId: club!.id, action: "account:delete", subject: { userId: parent!.id } }); });
    await runRetention(db);
    liveSums = await sums(live);
    const dump = (file: string) => sh('psql "$DB" -v ON_ERROR_STOP=1 -qtA -f "$FILE"', { DB: url(live), FILE: `${repo}scripts/${file}` });
    erasures = dump("erasures-export.sql"); finance = dump("finance-export.sql");
  });

  it("Ausgangslage: laufende Datenbank nach Löschung und Widerruf", () => {
    expect(liveSums).toEqual({
      [EC]: { ...ec, active: 18, erased: 2, members: 18, notes: 4, names: 4, passes: 4, entries: 4, sections: 4, attempts: 8, corrected: 4, consents: 2, revoked: 2 },
      [OTHER]: { ...other, notes: 1, names: 1 },
    });
  });

  it("mit dem falschen Schlüssel kommt nichts heraus", () => {
    const t = Date.now();
    expect(() => sh('age -d -i "$KEY" "$FILE"', { KEY: wrong, FILE: `${WORK}/alt.age` })).toThrow(/no identity matched/);
    log("Sicherung mit falschem Schlüssel", t, "erwarteter Abbruch, keine Daten");
  });

  it.each([{ file: "alt", what: "von v0.13.0", entries: 0 }, { file: "neu", what: "nach dem Update", entries: 1 }])("Sicherung $what: danach gilt derselbe Stand wie vor dem Einspielen", async ({ file, what, entries }) => {
    const t = Date.now(), name = `einspielen_${file}`, env = { DATABASE_URL: url(name), TSX: tsx };
    await create(name);
    sh('age -d -i "$KEY" "$FILE" | gunzip | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -o /dev/null', { ...env, KEY: key, FILE: `${WORK}/${file}.age` });
    expect((await migrate(name).done)[0]).toBe(0);
    expect(await journal(name)).toEqual(EXPECTED_JOURNAL);
    expect(await sums(name)).toEqual({ [EC]: ec, [OTHER]: other });
    // Vorher, getrennt: Reste der früher Anonymisierten (Emil, Yara) und die später Gelöschte (Greta) sind mit der Sicherung zurück.
    expect(await traces(name, ["Emil", "Yara"])).toEqual({ ...GONE, notes: 2, names: 2 });
    expect(await traces(name, ["Greta"])).toEqual(KEPT);

    const apply = (list: string) => sh('node --import "$TSX" src/erasures-apply.ts', env, list);
    const cut = erasures.replace(/\{"type":\s*"end"\}\s*$/, "");
    expect(cut).not.toBe(erasures);
    expect(() => apply(cut)).toThrow(); // abgeschnittene Liste: nichts anwenden
    expect(await sums(name)).toEqual({ [EC]: ec, [OTHER]: other });
    apply(erasures);
    sh('node --import "$TSX" src/finance-hold.ts', env, finance);

    const settled = async () => {
      expect(await sums(name)).toEqual(liveSums);
      expect(await traces(name, ["Emil", "Yara"])).toEqual(GONE); // #446, #456: früher anonymisiert
      expect(await traces(name, ["Greta"])).toEqual(GONE); // neu anonymisiert
      expect(await traces(name, ["Carla"])).toEqual(KEPT); // aktiv: bleibt
      expect(await rows(name, "select street from address_entries")).toEqual(Array(entries).fill({ street: "Testweg Ben" })); // #450
      expect(await rows(name, "select 1 from users where email = 'eltern5@dummy.test'")).toEqual([]);
    };
    await settled(); // schon vor dem Start der App
    apply(erasures); await settled(); // wiederholbar
    expect(await runRetention(conn(name).db)).toMatchObject({ transferNotes: 0, invitationNames: 0, leftovers: 0 });
    await settled();
    log(`Verschlüsselte Sicherung ${what} eingespielt`, t, "abgeschnittene Löschliste abgelehnt; danach gleicher Stand wie die laufende Datenbank");
  });
});
