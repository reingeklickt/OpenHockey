import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { can, visibleTeamIds } from "@openhockey/shared";
import { isTrainingFreeDay } from "./seed-testverein";
import { createDb, loadActorContext, runMigrations, seedDummy, seedTestverein, schema as s, encryptSecret, decryptSecret } from "./index";

const URL = process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/openhockey_test";
const { db, pool } = createDb(URL);
let ids: Awaited<ReturnType<typeof seedDummy>>;
const NOW = new Date("2026-12-08T12:00:00Z");

beforeAll(async () => {
  await pool.query("drop schema public cascade; create schema public; drop schema if exists drizzle cascade;");
  await runMigrations(URL);
  ids = await seedDummy(db);
});
afterAll(() => pool.end());

describe("Datenbank", () => {
  it("verhindert überlappende Mitgliedschaft im selben Team", async () => {
    const [m] = await db.select().from(s.teamMemberships).limit(1);
    await expect(
      db.insert(s.teamMemberships).values({ playerId: m!.playerId, teamId: m!.teamId, validFrom: new Date("2026-10-01") }),
    ).rejects.toThrow();
  });
  it("erlaubt Doppelspielrecht in zweitem Team (M14: als Zweitteam, ein zweites Stammteam nicht)", async () => {
    const [m] = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.teamId, ids.u11)).limit(1);
    await expect(db.insert(s.teamMemberships).values({ playerId: m!.playerId, teamId: ids.u13, validFrom: new Date("2026-10-01") })).rejects.toThrow();
    await db.insert(s.teamMemberships).values({ playerId: m!.playerId, teamId: ids.u13, validFrom: new Date("2026-10-01"), kind: "secondary" });
  });
  it("Seed ist in Produktion gesperrt", async () => {
    const old = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    await expect(seedDummy(db)).rejects.toThrow(/gesperrt/);
    process.env.NODE_ENV = old;
  });
  it("E-Mail ist eindeutig, unabhängig von Groß/Klein", async () => {
    await expect(db.insert(s.users).values({ email: "ADMIN@dummy.test", name: "x" })).rejects.toThrow();
  });
});

describe("Rechte gegen echte Daten", () => {
  it("Elternteil mit zwei Kindern sieht beide Teams, nicht fremde Kinder", async () => {
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "eltern@dummy.test"));
    const ctx = await loadActorContext(db, u!.id, ids.clubId);
    const v = visibleTeamIds(ctx, NOW);
    expect(v).not.toBe("all");
    expect([...(v as Set<string>)].sort()).toEqual([ids.u11, ids.u13].sort());
    const other = ctx.children.length;
    expect(other).toBe(2);
    const [stranger] = await db.select().from(s.players).where(eq(s.players.firstName, "Ben"));
    expect(can(ctx, "rsvp:answer", { type: "rsvp", clubId: ids.clubId, teamId: ids.u11, playerId: stranger!.id, startsAt: NOW, playerTeamIdsAtStart: [ids.u13] }, NOW)).toBe(false);
  });
  it("Admin des Fremdvereins hat im Dummy-Verein keine Rechte", async () => {
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "admin@fremd.test"));
    const ctx = await loadActorContext(db, u!.id, ids.otherClubId);
    expect(can(ctx, "team:view", { type: "team", clubId: ids.clubId, teamId: ids.u11 }, NOW)).toBe(false);
  });
  it("Trainer sieht nur U11", async () => {
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const ctx = await loadActorContext(db, u!.id, ids.clubId);
    expect([...(visibleTeamIds(ctx, NOW) as Set<string>)]).toEqual([ids.u11]);
  });
});

describe("Testverein (seed-testverein.ts)", () => {
  // Echte Uhrzeit: der Testverein legt Termine ab morgen an, die Rechte gelten ab Saisonstart.
  const at = new Date();
  let tv: Awaited<ReturnType<typeof seedTestverein>>;
  beforeAll(async () => { tv = await seedTestverein(db); });

  it("legt zwölf Teams mit Kader, Terminen und Spielen neben dem Dummy-Verein an", () => {
    expect(Object.keys(tv.teams)).toHaveLength(12);
    expect(tv.counts.players).toBeGreaterThan(200);
    expect(tv.counts.events).toBeGreaterThan(50);
    expect(tv.counts.games).toBeGreaterThan(20);
  });
  it("legt kein Training an Heiligabend, Feiertagen und Silvester an", async () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-31", "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-06", "2027-05-17"].every(isTrainingFreeDay)).toBe(true);
    expect(["2026-12-23", "2027-01-02", "2027-03-28"].some(isTrainingFreeDay)).toBe(false);
    const trainings = await db.select({ startsAt: s.events.startsAt }).from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(and(eq(s.events.type, "training"), eq(s.teams.clubId, tv.clubId)));
    const days = trainings.map((e) => e.startsAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }));
    expect(days.filter(isTrainingFreeDay)).toEqual([]);
  });
  it("bricht beim zweiten Lauf ab", async () => {
    await expect(seedTestverein(db)).rejects.toThrow(/gibt es schon/);
  });
  it("feste Logins haben die erwarteten Rechte", async () => {
    const ctxOf = async (email: string) => {
      const [u] = await db.select().from(s.users).where(eq(s.users.email, email));
      return loadActorContext(db, u!.id, tv.clubId);
    };
    expect([...(visibleTeamIds(await ctxOf("trainer@testverein.test"), at) as Set<string>)]).toEqual([tv.teams.u15]);
    expect(visibleTeamIds(await ctxOf("admin@testverein.test"), at)).toBe("all");
    const parent = await ctxOf("eltern@testverein.test");
    expect(parent.children).toHaveLength(2);
    const youth = await ctxOf("jugend@testverein.test");
    expect(can(youth, "team:view", { type: "team", clubId: tv.clubId, teamId: tv.teams.u11! }, at)).toBe(true);
    expect(can(youth, "rsvp:view_names", { type: "team", clubId: tv.clubId, teamId: tv.teams.u11! }, at)).toBe(true);
    expect(can(youth, "team:view", { type: "team", clubId: tv.clubId, teamId: tv.teams.h1! }, at)).toBe(false);
  });
});

describe("Schlüssel-Verschlüsselung", () => {
  it("Roundtrip und falscher Schlüssel", () => {
    const boxed = encryptSecret("abc-key-1234", "ein-langes-geheimnis-123");
    expect(boxed).not.toContain("abc-key");
    expect(decryptSecret(boxed, "ein-langes-geheimnis-123")).toBe("abc-key-1234");
    expect(() => decryptSecret(boxed, "anderes-geheimnis-1234")).toThrow();
    expect(() => encryptSecret("x", "kurz")).toThrow(/APP_SECRET/);
  });
});

// Regression: ISSUE-003 — Migration 0019 brach ab, wenn neben zwei gleichen Namen „X“ schon „X (2)“ existierte
// Found by /qa on 2026-12-16
// Report: openhockey/qa-16-12-pilotstart/QA-Pilotstart.md (Projektdateien)
describe("Migration 0019 (Saisonnamen eindeutig)", () => {
  it("benennt Doppelte um, ohne mit vorhandenen Namen wie „X (2)“ zu kollidieren", async () => {
    const sql = readFileSync(new globalThis.URL("../drizzle/0019_saisonname_eindeutig.sql", import.meta.url), "utf8").split("--> statement-breakpoint");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("DROP INDEX seasons_club_name_uq");
      const club = ids.clubId;
      await c.query(`INSERT INTO seasons (club_id, name, start_date, end_date) VALUES
        ($1, 'QA', '2001-08-01', '2002-07-31'), ($1, 'qa ', '2002-08-01', '2003-07-31'), ($1, 'QA (2)', '2003-08-01', '2004-07-31'),
        ($1, 'QA', '2004-08-01', '2005-07-31')`, [club]);
      for (const stmt of sql) await c.query(stmt);
      const { rows } = await c.query("SELECT name FROM seasons WHERE club_id = $1 AND name ILIKE 'qa%' ORDER BY start_date", [club]);
      expect(rows.map((r) => r.name)).toEqual(["QA", "qa (3)", "QA (2)", "QA (4)"]);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});

describe("Migration 0054 (Ruhepuls ohne Wertung, #281)", () => {
  it("stellt nur die beiden Vorlagen des Ruhepulses um, eigene Werte bleiben", async () => {
    const sql = readFileSync(new globalThis.URL("../drizzle/0054_belastung_erfassung.sql", import.meta.url), "utf8").split("--> statement-breakpoint");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("ALTER TABLE load_settings DROP COLUMN min_days"); // nimmt die Prüfung mit
      const add = (key: string, tpl: string | null, better: string) => c.query(
        `INSERT INTO metric_definitions (club_id, key, name, short, value_type, better, category, origin, definition, template_key)
         VALUES ($1, $2, $2, 'x', 'number', $3, 'vital', 'recorded', '{"kind":"recorded","agg":"last","decimals":0}', $4)`, [ids.clubId, key, better, tpl]);
      await add("qa_vital", "vital_resting_hr", "lower");
      await add("qa_wellness", "wellness_resting_hr", "lower");
      await add("qa_eigen", null, "lower");
      for (const stmt of sql) await c.query(stmt);
      const { rows } = await c.query("SELECT key, better FROM metric_definitions WHERE club_id = $1 AND key LIKE 'qa\\_%' ORDER BY key", [ids.clubId]);
      expect(rows).toEqual([{ key: "qa_eigen", better: "lower" }, { key: "qa_vital", better: "none" }, { key: "qa_wellness", better: "none" }]);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});
