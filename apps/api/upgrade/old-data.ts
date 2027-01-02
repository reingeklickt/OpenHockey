/**
 * #457: erfundener Bestand für den Update-Test. `scripts/upgrade-test.sh` kopiert diese Datei in den Quelltext einer ÄLTEREN Version und startet sie
 * dort. Tabellen, Vorgaben und das Anonymisieren kommen also vom Code dieser Version, nicht vom heutigen. Deshalb nur nutzen, was v0.12.1 schon hatte;
 * Pass und Karriere gibt es erst ab v0.13.0.
 *
 *   seed            Datenbank anlegen lassen (Migrationen der Version) und füllen
 *   erase <Vorname> eine Person mit dem Code dieser Version anonymisieren (auch nach „Zurück auf die alte Version“)
 */
import "reflect-metadata";
import { and, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy, type Db } from "@openhockey/db";
import { activeModules } from "@openhockey/shared";
import { anonymizePlayer } from "../src/privacy.controller";

const url = process.env.DATABASE_URL;
if (!url || !/\/openhockey_upgrade_[a-z0-9_]+$/.test(url)) throw new Error("Nur für Testdatenbanken openhockey_upgrade_…");

// Immer 60 Tage her: Ein festes Datum läge irgendwann hinter einer Löschfrist, und der Löschlauf räumte den Bestand ab.
const at = new Date(Date.now() - 60 * 24 * 3600_000), since = new Date("2026-08-01T00:00:00Z");

interface Club { id: string; from: string; to: string; admin: string; guardian: string; testDay: string; metric: string }

/** Alles, was das Update überstehen muss: Antrag, Einladung, Einwilligung, zwei Versuche (einer korrigiert), Pass und Karriere. */
async function full(db: Db, c: Club, playerId: string, name: string, o: { open?: true; revoked?: true } = {}) {
  await db.insert(s.transferRequests).values({ playerId, fromTeamId: c.from, toTeamId: c.to, requestedBy: c.admin, note: `${name} möchte wechseln`,
    ...(o.open ? {} : { status: "rejected" as const, decidedBy: c.admin, decidedAt: at }) });
  await db.insert(s.auditLog).values({ clubId: c.id, actorId: c.admin, action: "user:invite", at, subject: { email: `${name.toLowerCase()}@dummy.test`, name, playerSelfId: playerId } });
  await db.insert(s.consents).values({ playerId, guardianUserId: c.guardian, purpose: "health", textVersion: 1, grantedAt: since, revokedAt: o.revoked ? at : null });
  await db.insert(s.measurements).values([1, 2].map((attempt) => ({ clubId: c.id, metricId: c.metric, playerId, measuredAt: at, value: String(10 + attempt),
    testDayId: c.testDay, attempt, revision: attempt, recordedBy: c.admin })));
  if (!s.playerPasses) return;
  await db.insert(s.playerPasses).values({ clubId: c.id, playerId, association: "Testverband", number: `TEST-${name}`, updatedBy: c.admin });
  await db.insert(s.careerEntries).values({ playerId, kind: "honour", title: `Turniersieg ${name}`, enteredBy: "family" });
  await db.insert(s.careerSections).values({ clubId: c.id, playerId, sectionId: name, clubName: "Früherer Testverein", updatedOnSource: at,
    content: { id: crypto.randomUUID(), club: "Früherer Testverein", updatedAt: at.toISOString(), stations: [], metrics: {}, seasonStats: [], tests: [], honours: [] } });
}

async function erase(db: Db, name: string) {
  const [p] = await db.select().from(s.players).where(eq(s.players.firstName, name));
  if (!p) throw new Error(`${name} fehlt.`);
  await db.transaction(async (tx) => {
    await anonymizePlayer(tx, p.id, null, new Date());
    await tx.insert(s.auditLog).values({ clubId: p.clubId, action: "privacy:erase", subject: { playerId: p.id } });
  });
  return p.id;
}

async function club(db: Db, id: string, from: string, to: string, adminEmail: string, guardianEmail: string): Promise<Club> {
  const user = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
  const [metric] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, id), eq(s.metricDefinitions.category, "test")));
  const [day] = await db.insert(s.testDays).values({ clubId: id, teamId: from, heldOn: at.toISOString().slice(0, 10), name: "Testtag" }).returning();
  const c = { id, from, to, admin: await user(adminEmail), guardian: await user(guardianEmail), testDay: day!.id, metric: metric!.id };
  // Offene Einladung zu einem neuen Konto, noch lange gültig.
  const [invited] = await db.insert(s.users).values({ name: "Eingeladen", email: `neu-${id}@dummy.test` }).returning();
  await db.insert(s.clubInvitations).values({ clubId: id, userId: invited!.id, invitedBy: c.admin, email: invited!.email, name: "Eingeladen", grants: { roles: ["squad_manager"] },
    tokenHash: `test-${id}`, expiresAt: new Date(Date.now() + 7 * 24 * 3600_000) });
  return c;
}

async function seed(db: Db) {
  const ids = await seedDummy(db);
  const c1 = await club(db, ids.clubId, ids.u11, ids.u13, "admin@dummy.test", "eltern@dummy.test");
  const all = await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId));
  const first = (n: string) => all.find((p) => p.firstName === n)!.id;
  await full(db, c1, first("Ben"), "Ben", { open: true });
  await full(db, c1, first("David"), "David", { revoked: true });
  for (const n of ["Carla", "Emil", "Finn", "Greta"]) await full(db, c1, first(n), n);

  // Zweiter Verein: Zoe aktiv mit offenem Antrag, Yara wird anonymisiert, Xaver nur im Kader.
  const [season] = await db.insert(s.seasons).values({ clubId: ids.otherClubId, name: "2026/27", startDate: "2026-08-01", endDate: "2027-07-31" }).returning();
  const [a, b] = await db.insert(s.teams).values(["U15 A", "U17 A"].map((name) => ({ clubId: ids.otherClubId, seasonId: season!.id, name, ageGroup: name.slice(0, 3) }))).returning();
  const c2 = await club(db, ids.otherClubId, a!.id, b!.id, "admin@fremd.test", "admin@fremd.test");
  for (const name of ["Xaver", "Yara", "Zoe"]) {
    const [p] = await db.insert(s.players).values({ clubId: c2.id, firstName: name, lastName: "Fremd", birthDate: "2012-03-15" }).returning();
    await db.insert(s.teamMemberships).values({ playerId: p!.id, teamId: c2.from, validFrom: since });
    if (name !== "Xaver") await full(db, c2, p!.id, name, name === "Zoe" ? { open: true } : {});
  }
  // „Früher anonymisiert“: schon vor dem Update, mit dem damaligen Code.
  await erase(db, "Emil");
  await erase(db, "Yara");
}

const [what, name] = process.argv.slice(2);
if (what === "seed") await runMigrations(url);
const { db, pool } = createDb(url);
if (what === "seed") await seed(db);
else if (what === "erase" && name) await erase(db, name);
else throw new Error("Aufruf: old-data.ts seed | erase <Vorname>");
await pool.end();
// Einzige Ausgabe auf stdout: was in dieser Version ohne eigene Einstellung an ist.
console.log(JSON.stringify({ modules: [...activeModules([])].sort() }));
