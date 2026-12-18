import { hashPassword } from "better-auth/crypto";
import { createDb, type Db } from "./client";
import * as s from "./schema";
import { seedMetricTemplate } from "./metrics";

/** Erfundene Personen. Verweigert den Start in Produktion. */
export async function seedDummy(db: Db) {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SEED !== "1") {
    throw new Error("Seed ist in Produktion gesperrt (nur erfundene Testdaten).");
  }
  const pw = await hashPassword("dummy-passwort");
  const user = async (name: string, email: string) => {
    const [u] = await db.insert(s.users).values({ name, email, emailVerified: true }).returning();
    await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: pw });
    return u!;
  };

  const [club] = await db.insert(s.clubs).values({ name: "EC Dummy Eisbären" }).returning();
  const [club2] = await db.insert(s.clubs).values({ name: "Fremdverein (nur für Trennungstests)" }).returning();
  await db.insert(s.clubSettings).values([{ clubId: club!.id }, { clubId: club2!.id }]);
  // M15 Teil B: Wertekatalog mit der Vorlage Eishockey (wie beim Anlegen eines Vereins).
  await seedMetricTemplate(db, club!.id);
  await seedMetricTemplate(db, club2!.id);
  const [season] = await db.insert(s.seasons).values({ clubId: club!.id, name: "2026/27", startDate: "2026-08-01", endDate: "2027-07-31" }).returning();
  const [u11, u13] = await db.insert(s.teams).values([
    { clubId: club!.id, seasonId: season!.id, name: "U11 A", ageGroup: "U11" },
    { clubId: club!.id, seasonId: season!.id, name: "U13 A", ageGroup: "U13" },
  ]).returning();

  const admin = await user("Alex Admin", "admin@dummy.test");
  const squad = await user("Sabine Kader", "kader@dummy.test");
  const coach = await user("Tom Trainer", "trainer@dummy.test");
  const manager = await user("Maria Manager", "manager@dummy.test");
  await db.insert(s.clubRoles).values([
    { userId: admin.id, clubId: club!.id, role: "admin" },
    { userId: squad.id, clubId: club!.id, role: "squad_manager" },
  ]);
  await db.insert(s.staffAssignments).values([
    { userId: coach.id, teamId: u11!.id, role: "head_coach" },
    { userId: manager.id, teamId: u11!.id, role: "team_manager" },
  ]);
  await user("Admin Fremdverein", "admin@fremd.test").then((u) =>
    db.insert(s.clubRoles).values({ userId: u.id, clubId: club2!.id, role: "admin" }),
  );

  const since = new Date("2026-08-01T00:00:00Z");
  const firstNames = ["Anna", "Ben", "Carla", "David", "Emil", "Finn", "Greta", "Hannes", "Ida", "Jonas", "Klara", "Leon", "Mia", "Noah", "Olivia", "Paul", "Quirin", "Rosa", "Sven", "Tilda"];
  const players = await db.insert(s.players).values(
    firstNames.map((f, i) => ({
      clubId: club!.id,
      firstName: f,
      lastName: ["Muster", "Beispiel", "Test", "Probe"][i % 4]!,
      birthDate: i < 10 ? `2016-0${(i % 9) + 1}-15` : `2014-0${(i % 9) + 1}-15`,
    })),
  ).returning();
  await db.insert(s.teamMemberships).values(
    players.map((p, i) => ({ playerId: p.id, teamId: (i < 10 ? u11 : u13)!.id, validFrom: since })),
  );

  // Elternteil mit zwei Kindern in zwei Teams (Anna U11, Paul U13)
  const parent = await user("Petra Elternteil", "eltern@dummy.test");
  await db.insert(s.parentPlayerLinks).values([
    { parentUserId: parent.id, playerId: players[0]!.id, validFrom: since },
    { parentUserId: parent.id, playerId: players[15]!.id, validFrom: since },
  ]);
  // Weitere Eltern, je ein Kind
  for (let i = 1; i < 10; i++) {
    const p = await user(`Elternteil ${i}`, `eltern${i}@dummy.test`);
    await db.insert(s.parentPlayerLinks).values({ parentUserId: p.id, playerId: players[i]!.id, validFrom: since });
  }

  // Spieltag: Heimspiel der U11, immer eine Woche nach dem Anlegen (10 Uhr UTC), damit es beim Ausprobieren und in Tests
  // ein kommender Termin bleibt. Ein festes Datum lag nach ein paar Tagen in der Vergangenheit (#8).
  const gameDay = new Date();
  gameDay.setUTCDate(gameDay.getUTCDate() + 7);
  gameDay.setUTCHours(10, 0, 0, 0);
  const [game] = await db.insert(s.events).values({
    teamId: u11!.id, type: "game", startsAt: gameDay, endsAt: new Date(gameDay.getTime() + 2 * 3600_000), location: "Dummy-Eishalle",
  }).returning();
  await db.insert(s.rsvps).values({ eventId: game!.id, playerId: players[0]!.id, status: "yes", answeredByUserId: parent.id });
  return { clubId: club!.id, otherClubId: club2!.id, u11: u11!.id, u13: u13!.id };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { db, pool } = createDb();
  seedDummy(db).then(() => { console.log("Dummy-Verein angelegt."); return pool.end(); });
}
