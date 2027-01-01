import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, loadActorContext, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { canReadAnnouncement } from "@openhockey/shared";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { asTargets, targetsOf } from "./announcement-access";
import { sweepPollReminders } from "./poll-reminders";
import { ReminderPlanner } from "./reminders";
import { runRetention } from "./retention";
import { anonymizeAccount, anonymizePlayer } from "./privacy.controller";
import { buildPush } from "./push";
import { renderMail } from "./mail-texts";

const DB = "openhockey_m12_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
const ann = (targets: object[], extra: object = {}) => ({ targets, title: "Hallenzeiten", body: "Ab Montag neue Zeiten.", clientId: randomUUID(), ...extra });
const notices = async (id: string, kind = "announcement") =>
  db.select().from(s.notifications).where(and(eq(s.notifications.kind, kind), sql`${s.notifications.payload}->>'announcementId' = ${id}`));

/** Elternteil nur mit einem Kind im U13 (Quirin), für Gruppen- und Sichtbarkeitstests. */
let u13Parent: string;

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const [u] = await db.insert(s.users).values({ name: "Quentin Elternteil", email: "eltern-u13@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  await db.insert(s.parentPlayerLinks).values({ parentUserId: u!.id, playerId: await playerId("Quirin"), validFrom: new Date("2026-08-01T00:00:00Z") });
  u13Parent = u!.id;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("M12 Teil A: Mitteilungen", () => {
  it("Ziele je Rolle: Trainer nur das eigene Team, Eltern nichts, Admin alles", async () => {
    const coach = await login("trainer@dummy.test");
    const t = (await coach.get("/announcements/targets").expect(200)).body;
    expect(t.club).toBe(false);
    expect(t.teams.map((x: any) => x.id)).toEqual([ids.u11]);
    const parent = await login("eltern@dummy.test");
    expect((await parent.get("/announcements/targets").expect(200)).body).toMatchObject({ club: false, teams: [], groups: [] });
    await send(parent, "post", "/announcements", ann([{ teamId: ids.u11 }])).expect(403);
    await send(coach, "post", "/announcements", ann([{ teamId: ids.u11 }], { title: "Zwei\nZeilen" })).expect(400);
    await send(coach, "post", "/announcements", ann([{ teamId: ids.u13 }])).expect(403);
    await send(coach, "post", "/announcements", ann([{ club: true }])).expect(403);
    const admin = await login("admin@dummy.test");
    const at = (await admin.get("/announcements/targets").expect(200)).body;
    expect(at.club).toBe(true);
    expect(at.teams).toHaveLength(2);
  });

  it("Team-Mitteilung: Eltern des Teams und Trainerstab bekommen sie, andere Teams nicht; Doppelklick sendet nicht doppelt", async () => {
    const coach = await login("trainer@dummy.test");
    const body = ann([{ teamId: ids.u11 }], { title: "Neue Hallenzeiten U11" });
    const preview = (await send(coach, "post", "/announcements/preview", { targets: body.targets }).expect(200)).body;
    const r = (await send(coach, "post", "/announcements", body).expect(201)).body;
    expect(r.recipients).toBe(preview.recipients);
    const again = (await send(coach, "post", "/announcements", body).expect(201)).body;
    expect(again).toEqual({ id: r.id, duplicate: true });
    const rows = await notices(r.id);
    const to = new Set(rows.map((n) => n.userId));
    expect(to.has(await userId("eltern@dummy.test"))).toBe(true);
    expect(to.has(await userId("eltern1@dummy.test"))).toBe(true);
    expect(to.has(await userId("manager@dummy.test"))).toBe(true);
    expect(to.has(await userId("trainer@dummy.test"))).toBe(false); // Absender
    expect(to.has(u13Parent)).toBe(false);

    const other = await login("eltern-u13@dummy.test");
    await other.get(`/announcements/${r.id}`).expect(404);
    expect((await other.get("/announcements").expect(200)).body.items.map((x: any) => x.id)).not.toContain(r.id);
    const fremd = await login("admin@fremd.test");
    await fremd.get(`/announcements/${r.id}`).expect(404);
  });

  it("#433: gleiche Kennung mit geänderter Fassung nennt die gesendete, sendet nichts und ändert nichts", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const closesAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const poll = { question: "Passt es?", options: ["Ja", "Nein"], multi: false, anonymous: false, closesAt };
    const first = ann([{ teamId: ids.u11 }], { title: "Halle 17 Uhr", body: "Training um 17 Uhr.", poll });
    const r = (await send(coach, "post", "/announcements", first).expect(201)).body;
    const delivered = (await notices(r.id)).length;
    expect(delivered).toBeGreaterThan(0);
    const changed: object[] = [
      { title: "Halle 18 Uhr" }, { body: "Training um 18 Uhr." }, { poll: undefined },
      { poll: { ...poll, question: "Geht das?" } }, { poll: { ...poll, options: ["Nein", "Ja"] } }, { poll: { ...poll, options: ["Ja", "Nein", "Vielleicht"] } },
      { poll: { ...poll, multi: true } }, { poll: { ...poll, anonymous: true } }, { poll: { ...poll, closesAt: null } },
      { poll: { ...poll, closesAt: new Date(Date.now() + 4 * 86_400_000).toISOString() } },
    ];
    for (const c of changed) {
      const e = (await send(coach, "post", "/announcements", { ...first, ...c }).expect(409)).body;
      expect(e, JSON.stringify(c)).toMatchObject({ code: "changed", sent: { id: r.id, title: "Halle 17 Uhr", body: "Training um 17 Uhr.", targetLabel: "U11 A" } });
    }
    // Andere Ziele (nur der Admin darf an beide Teams senden), dieselben in anderer Reihenfolge sind dagegen dieselbe Fassung.
    const two = ann([{ teamId: ids.u11 }, { teamId: ids.u13 }], { title: "Zwei Teams" });
    const t = (await send(admin, "post", "/announcements", two).expect(201)).body;
    expect((await send(admin, "post", "/announcements", { ...two, targets: [...two.targets].reverse() }).expect(201)).body).toEqual({ id: t.id, duplicate: true });
    expect((await send(admin, "post", "/announcements", { ...two, targets: [{ teamId: ids.u11 }] }).expect(409)).body.sent.id).toBe(t.id);

    expect((await send(coach, "post", "/announcements", first).expect(201)).body).toEqual({ id: r.id, duplicate: true });
    expect((await notices(r.id)).length).toBe(delivered);
    expect(await db.select({ id: s.announcements.id }).from(s.announcements).where(inArray(s.announcements.title, ["Halle 17 Uhr", "Halle 18 Uhr"]))).toEqual([{ id: r.id }]);
    // Die Kennung einer fremden Person verrät nichts und stört nicht: sie gilt je Absender.
    const own = (await send(admin, "post", "/announcements", { ...first, title: "Vom Admin" }).expect(201)).body;
    expect(own.id).not.toBe(r.id);
  });

  it("#433: gleichzeitig mit derselben Kennung: eine Mitteilung, die andere Fassung bekommt 409; Wiederholung klappt auch nach Ablauf der Frist", async () => {
    const coach = await login("trainer@dummy.test");
    const a = ann([{ teamId: ids.u11 }], { title: "Gleichzeitig A" });
    const both = await Promise.all([send(coach, "post", "/announcements", a), send(coach, "post", "/announcements", { ...a, title: "Gleichzeitig B" })]);
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const stored = await db.select().from(s.announcements).where(eq(s.announcements.clientId, a.clientId));
    expect(stored).toHaveLength(1);
    expect(both.find((x) => x.status === 409)!.body.sent.title).toBe(stored[0]!.title);

    const latePoll = { question: "Wann?", options: ["A", "B"], closesAt: new Date(Date.now() + 86_400_000).toISOString() };
    const late = ann([{ teamId: ids.u11 }], { title: "Frist vorbei", poll: latePoll });
    const r = (await send(coach, "post", "/announcements", late).expect(201)).body;
    const past = new Date(Date.now() - 60_000);
    await db.update(s.announcements).set({ pollClosesAt: past }).where(eq(s.announcements.id, r.id));
    expect((await send(coach, "post", "/announcements", { ...late, poll: { ...latePoll, closesAt: past.toISOString() } }).expect(201)).body).toEqual({ id: r.id, duplicate: true });
  });

  it("Gelesen: Öffnen markiert, ungelesene Zahl sinkt, Absender sieht x von y und Namen, Eltern nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await send(coach, "post", "/announcements", ann([{ teamId: ids.u11 }], { title: "Lesetest" })).expect(201)).body;
    const parent = await login("eltern1@dummy.test");
    const before = (await parent.get("/announcements/unread").expect(200)).body.count;
    expect((await parent.get("/announcements").expect(200)).body.items.find((x: any) => x.id === r.id).read).toBe(false);
    const d = (await parent.get(`/announcements/${r.id}`).expect(200)).body;
    expect(d.reads).toBeNull();
    expect(d.canWithdraw).toBe(false);
    expect((await parent.get("/announcements/unread").expect(200)).body.count).toBe(before - 1);
    await parent.get(`/announcements/${r.id}/reads`).expect(403);
    const mine = (await coach.get(`/announcements/${r.id}`).expect(200)).body;
    expect(mine.reads).toEqual({ read: 1, total: r.recipients });
    const names = (await coach.get(`/announcements/${r.id}/reads`).expect(200)).body;
    expect(names.read.map((x: any) => x.name)).toEqual(["Elternteil 1"]);
  });

  it("Verein: Admin an alle mit Bezug; Gruppe: nur Mitglieder", async () => {
    const admin = await login("admin@dummy.test");
    const club = (await send(admin, "post", "/announcements", ann([{ club: true }], { title: "Mitgliederversammlung" })).expect(201)).body;
    const lone = await login("eltern-u13@dummy.test");
    await lone.get(`/announcements/${club.id}`).expect(200);
    const g = (await send(admin, "post", "/groups", { name: "Festausschuss", visibility: "group" }).expect(201)).body;
    await send(admin, "post", `/groups/${g.id}/members`, { userId: u13Parent }).expect(201);
    const grp = (await send(admin, "post", "/announcements", ann([{ groupId: g.id }], { title: "Treffen Festausschuss" })).expect(201)).body;
    expect(grp.recipients).toBe(1);
    await lone.get(`/announcements/${grp.id}`).expect(200);
    const parent = await login("eltern@dummy.test");
    await parent.get(`/announcements/${grp.id}`).expect(404);
  });

  it("Liste und Prüfregel entscheiden gleich (SQL = canReadAnnouncement)", async () => {
    const all = await db.select().from(s.announcements).where(eq(s.announcements.clubId, ids.clubId));
    const targets = await targetsOf(db, all.map((x) => x.id));
    for (const email of ["admin@dummy.test", "trainer@dummy.test", "manager@dummy.test", "eltern@dummy.test", "eltern1@dummy.test", "eltern-u13@dummy.test", "kader@dummy.test"]) {
      const uid = await userId(email);
      const actor = await loadActorContext(db, uid, ids.clubId);
      const agent = await login(email);
      const listed = new Set<string>();
      let next: string | null = null;
      do {
        const page: any = (await agent.get(`/announcements${next ? `?before=${encodeURIComponent(next)}` : ""}`).expect(200)).body;
        page.items.forEach((x: any) => listed.add(x.id));
        next = page.next;
      } while (next);
      for (const a of all) {
        const may = canReadAnnouncement(actor!, asTargets(targets.get(a.id) ?? []), a.authorUserId, new Date());
        expect(`${email} ${a.title}: ${listed.has(a.id)}`).toBe(`${email} ${a.title}: ${may}`);
      }
    }
  });

  it("Zurückziehen: nur Absender oder Admin; offene Benachrichtigungen verschwinden", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await send(coach, "post", "/announcements", ann([{ teamId: ids.u11 }], { title: "Versehen" })).expect(201)).body;
    expect((await notices(r.id)).length).toBeGreaterThan(0);
    const manager = await login("manager@dummy.test");
    await send(manager, "delete", `/announcements/${r.id}`).expect(403);
    await send(coach, "delete", `/announcements/${r.id}`).expect(204);
    expect(await notices(r.id)).toEqual([]);
    await coach.get(`/announcements/${r.id}`).expect(404);
  });

  it("Push verrät keinen Inhalt; Mail nennt Absender, Ziel und Text", () => {
    const payload = { announcementId: randomUUID(), title: "Geheim", body: "Inhalt", from: "Tom Trainer", targetLabel: "U11 A", teamName: "", type: "training", startsAt: new Date().toISOString(), location: "", timezone: "Europe/Berlin" };
    for (const kind of ["announcement", "poll_reminder"] as const) {
      const p = buildPush(kind, payload as any, ids.clubId);
      expect(JSON.stringify(p)).not.toContain("Geheim");
      expect(JSON.stringify(p)).not.toContain("Termin abgesagt");
    }
    const m = renderMail("announcement", payload as any, "https://example.test");
    expect(m.body).toContain("Tom Trainer an U11 A");
    expect(m.body).toContain("Inhalt");
  });
});

describe("M12 Teil B: Abstimmungen", () => {
  it("offene Team-Abstimmung: Eltern stimmen je Kind, Trainer nicht, Stimme änderbar, Namen nur für Absender", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await send(coach, "post", "/announcements", ann([{ teamId: ids.u11 }], {
      title: "Saisonfest", poll: { question: "Welcher Tag?", options: ["Samstag", "Sonntag"] },
    })).expect(201)).body;
    const parent = await login("eltern1@dummy.test");
    const d = (await parent.get(`/announcements/${r.id}`).expect(200)).body;
    expect(d.poll.voters).toHaveLength(1);
    expect(d.poll.showResults).toBe(false);
    const [sat, sun] = d.poll.options.map((o: any) => o.id);
    const ben = await playerId("Ben");
    await send(parent, "post", `/announcements/${r.id}/vote`, { playerId: await playerId("Anna"), optionIds: [sat] }).expect(403);
    await send(parent, "post", `/announcements/${r.id}/vote`, { playerId: ben, optionIds: [sat, sun] }).expect(400);
    await send(parent, "post", `/announcements/${r.id}/vote`, { playerId: ben, optionIds: [sat] }).expect(200);
    await send(parent, "post", `/announcements/${r.id}/vote`, { playerId: ben, optionIds: [sun] }).expect(200);
    const after = (await parent.get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(after.showResults).toBe(true);
    expect(after.options.map((o: any) => o.count)).toEqual([0, 1]);
    expect(after.options.every((o: any) => o.names === null)).toBe(true);
    expect(after.voters[0]).toMatchObject({ voted: true, optionIds: [sun], canChange: true });
    await send(coach, "post", `/announcements/${r.id}/vote`, { optionIds: [sat] }).expect(403);
    const mine = (await coach.get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(mine.options[1].names).toEqual(["Ben Beispiel"]);
    // Zwei Eltern mit Kindern in zwei Teams: nur das Kind im Ziel zählt.
    const petra = (await (await login("eltern@dummy.test")).get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(petra.voters.map((v: any) => v.label)).toEqual(["Für Anna"]);
  });

  it("Gruppen-Abstimmung: nur Mitglieder stimmen ab, nicht der Absender außerhalb der Gruppe (QA M12 ISSUE-003)", async () => {
    const admin = await login("admin@dummy.test");
    const g = (await send(admin, "post", "/groups", { name: "Elternrat QA", visibility: "group" }).expect(201)).body;
    await send(admin, "post", `/groups/${g.id}/members`, { userId: u13Parent }).expect(201);
    const r = (await send(admin, "post", "/announcements", ann([{ groupId: g.id }], {
      title: "Termin Elternrat", poll: { question: "Wann?", options: ["Montag", "Dienstag"] },
    })).expect(201)).body;
    const seen = (await admin.get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(seen.voters).toEqual([]);
    await send(admin, "post", `/announcements/${r.id}/vote`, { optionIds: [seen.options[0].id] }).expect(403);
    const member = await login("eltern-u13@dummy.test");
    expect((await member.get(`/announcements/${r.id}`).expect(200)).body.poll.voters).toHaveLength(1);
    await send(member, "post", `/announcements/${r.id}/vote`, { optionIds: [seen.options[0].id] }).expect(200);
  });

  it("Abstimmung nicht an Teams und Gruppen zugleich; Frist in der Vergangenheit; doppelte Antworten", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "post", "/announcements", ann([{ teamId: ids.u11 }, { club: true }], { poll: { question: "?", options: ["a", "b"] } })).expect(400);
    await send(admin, "post", "/announcements", ann([{ club: true }], { poll: { question: "?", options: ["a", "b"], closesAt: "2020-01-01T00:00:00Z" } })).expect(400);
    await send(admin, "post", "/announcements", ann([{ club: true }], { poll: { question: "?", options: ["Ja", "ja"] } })).expect(400);
  });

  it("anonym (D1): Teilnahme und Stimme getrennt, Stimme endgültig, Ergebnis erst ab 3 Stimmen, auch für den Absender", async () => {
    const admin = await login("admin@dummy.test");
    const r = (await send(admin, "post", "/announcements", ann([{ club: true }], {
      title: "Anonym", poll: { question: "Neuer Trikotsatz?", options: ["Ja", "Nein"], anonymous: true },
    })).expect(201)).body;
    const voters = ["eltern1@dummy.test", "eltern2@dummy.test", "eltern3@dummy.test"];
    for (const [i, email] of voters.entries()) {
      const agent = await login(email);
      const p = (await agent.get(`/announcements/${r.id}`).expect(200)).body.poll;
      const yes = p.options[0].id;
      await send(agent, "post", `/announcements/${r.id}/vote`, { optionIds: [i === 2 ? p.options[1].id : yes] }).expect(200);
      await send(agent, "post", `/announcements/${r.id}/vote`, { optionIds: [yes] }).expect(409);
      const seen = (await agent.get(`/announcements/${r.id}`).expect(200)).body.poll;
      expect(seen.voters[0]).toMatchObject({ voted: true, optionIds: null, canChange: false });
      if (i < 2) {
        expect(seen.showResults).toBe(false);
        expect((await admin.get(`/announcements/${r.id}`).expect(200)).body.poll.options.map((o: any) => o.count)).toEqual([null, null]);
      }
    }
    const res = (await admin.get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(res.options.map((o: any) => [o.count, o.names])).toEqual([[2, null], [1, null]]);
    const optIds = (await db.select().from(s.pollOptions).where(eq(s.pollOptions.announcementId, r.id))).map((o) => o.id);
    expect(await db.select().from(s.pollVotes).where(inArray(s.pollVotes.optionId, optIds))).toEqual([]);
    expect((await db.select().from(s.pollBallots).where(eq(s.pollBallots.announcementId, r.id))).length).toBe(3);
  });

  it("Erinnerung 24 Stunden vor der Frist genau einmal, nur an wer noch nicht abgestimmt hat", async () => {
    const coach = await login("trainer@dummy.test");
    const closes = new Date(Date.now() + 30 * 3600_000);
    const r = (await send(coach, "post", "/announcements", ann([{ teamId: ids.u11 }], {
      title: "Fahrt", poll: { question: "Bus oder Auto?", options: ["Bus", "Auto"], closesAt: closes.toISOString() },
    })).expect(201)).body;
    const parent = await login("eltern1@dummy.test");
    const p = (await parent.get(`/announcements/${r.id}`).expect(200)).body.poll;
    await send(parent, "post", `/announcements/${r.id}/vote`, { playerId: await playerId("Ben"), optionIds: [p.options[0].id] }).expect(200);
    const early = await sweepPollReminders(db, { pushEnabled: false }, new Date(Date.now() + 3600_000));
    expect((await notices(r.id, "poll_reminder")).length).toBe(0);
    const at = new Date(Date.now() + 7 * 3600_000);
    await sweepPollReminders(db, { pushEnabled: false }, at);
    const rows = await notices(r.id, "poll_reminder");
    const to = new Set(rows.map((n) => n.userId));
    expect(to.has(await userId("eltern2@dummy.test"))).toBe(true);
    expect(to.has(await userId("eltern1@dummy.test"))).toBe(false);
    expect(to.has(await userId("manager@dummy.test"))).toBe(false); // Trainerstab stimmt nicht ab
    expect(to.has(await userId("trainer@dummy.test"))).toBe(false);
    expect((rows.find((n) => n.userId === to.values().next().value)!.payload as any).children).toBeTruthy();
    await sweepPollReminders(db, { pushEnabled: false }, at);
    expect((await notices(r.id, "poll_reminder")).length).toBe(rows.length);
    expect(early.polls).toBe(0);
  });

  it("keine Erinnerung, wenn die Abstimmung erst innerhalb der 24 Stunden gesendet wurde", async () => {
    const admin = await login("admin@dummy.test");
    const r = (await send(admin, "post", "/announcements", ann([{ club: true }], {
      title: "Kurzfristig", poll: { question: "Heute Abend?", options: ["Ja", "Nein"], closesAt: new Date(Date.now() + 5 * 3600_000).toISOString() },
    })).expect(201)).body;
    await sweepPollReminders(db, { pushEnabled: false }, new Date(Date.now() + 60_000));
    expect(await notices(r.id, "poll_reminder")).toEqual([]);
  });

  it("nach der Frist: keine Stimme mehr (409), Ergebnis für alle Empfänger", async () => {
    const admin = await login("admin@dummy.test");
    const r = (await send(admin, "post", "/announcements", ann([{ club: true }], {
      title: "Beendet", poll: { question: "Farbe?", options: ["Blau", "Rot"], closesAt: new Date(Date.now() + 3600_000).toISOString() },
    })).expect(201)).body;
    await db.update(s.announcements).set({ pollClosesAt: new Date(Date.now() - 1000) }).where(eq(s.announcements.id, r.id));
    const parent = await login("eltern4@dummy.test");
    const p = (await parent.get(`/announcements/${r.id}`).expect(200)).body.poll;
    expect(p).toMatchObject({ closed: true, showResults: true });
    await send(parent, "post", `/announcements/${r.id}/vote`, { optionIds: [p.options[0].id] }).expect(409);
  });
});

describe("M12 Teil C: Dienste für Gruppen", () => {
  it("Gruppendienst: Mitglied aus einem anderen Team sieht den Termin und trägt sich ein; Eltern des Teams nicht", async () => {
    const admin = await login("admin@dummy.test");
    const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    const g = (await send(admin, "post", "/groups", { name: "Kampfgericht", visibility: "group" }).expect(201)).body;
    await send(admin, "post", `/groups/${g.id}/members`, { userId: u13Parent }).expect(201);
    expect((await admin.get(`/events/${ev!.id}/helper-groups`).expect(200)).body.groups.map((x: any) => x.id)).toContain(g.id);
    const task = (await send(admin, "post", `/events/${ev!.id}/helpers`, { kind: "Zeitnehmer", slots: 2, groupId: g.id }).expect(201)).body;
    await send(admin, "post", `/events/${ev!.id}/helpers`, { kind: "Kiosk", slots: 1 }).expect(201);
    await send(admin, "post", `/events/${ev!.id}/helpers`, { kind: "X", groupId: randomUUID() }).expect(400);

    const member = await login("eltern-u13@dummy.test");
    const e = (await member.get(`/events/${ev!.id}`).expect(200)).body;
    expect(e.access).toBe("group_task");
    expect(e.canEdit).toBe(false);
    // /review 22.12.: Die Seite bietet „In meinen Kalender“ an, also muss auch die Kalenderdatei kommen (war 404).
    await member.get(`/events/${ev!.id}/ics`).expect(200);
    const cal = (await member.get(`/events?from=${new Date(ev!.startsAt.getTime() - 86_400_000).toISOString()}&to=${new Date(ev!.startsAt.getTime() + 86_400_000).toISOString()}`).expect(200)).body;
    expect(cal.events.find((x: any) => x.id === ev!.id)).toMatchObject({ visible: true });
    // QA M12 ISSUE-005: die Startseite weiß, dass der Termin nur über den Gruppendienst sichtbar ist (Link „Details und Dienste“).
    expect((await member.get("/me/events").expect(200)).body.find((x: any) => x.id === ev!.id)).toMatchObject({ access: "group_task", players: [] });
    expect((await (await login("eltern1@dummy.test")).get("/me/events").expect(200)).body.find((x: any) => x.id === ev!.id)).toMatchObject({ access: "team" });
    const h = (await member.get(`/events/${ev!.id}/helpers`).expect(200)).body;
    expect(h.tasks.map((t: any) => t.kind)).toEqual(["Zeitnehmer"]);
    expect(h.tasks[0]).toMatchObject({ groupName: "Kampfgericht", canSignup: true });
    await send(member, "put", `/helpers/${task.id}/signup`, {}).expect(200);

    const parent = await login("eltern1@dummy.test");
    const ph = (await parent.get(`/events/${ev!.id}/helpers`).expect(200)).body;
    expect(ph.tasks.find((t: any) => t.kind === "Zeitnehmer").canSignup).toBe(false);
    await send(parent, "put", `/helpers/${task.id}/signup`, {}).expect(403);
    // Trainerstab darf trotzdem eintragen (Notbesetzung)
    expect(ph.tasks.find((t: any) => t.kind === "Kiosk").canSignup).toBe(true);
  });

  it("„Offene Dienste“ geht auch an die Gruppe, nur mit ihren Diensten", async () => {
    const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    await new ReminderPlanner(db, { pushEnabled: false }).sweep(new Date(ev!.startsAt.getTime() - 71 * 3600_000));
    const rows = await db.select().from(s.notifications).where(and(eq(s.notifications.kind, "reminder_open"), sql`${s.notifications.payload}->>'eventId' = ${ev!.id}`));
    const member = rows.find((n) => n.userId === u13Parent);
    expect((member!.payload as any).open).toEqual([{ kind: "Zeitnehmer", open: 1 }]);
    const staff = rows.filter((n) => n.userId !== u13Parent);
    expect(staff.map((n) => n.userId)).toContain(await userId("trainer@dummy.test"));
    expect(staff.every((n) => (n.payload as any).open.length === 2)).toBe(true); // Zeitnehmer und Kiosk
  });

  it("ohne Gruppendienst bleibt ein fremder Termin unsichtbar", async () => {
    const [ev] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    const nobody = await login("eltern5@dummy.test"); // U11, sieht ihn als Team
    await nobody.get(`/events/${ev!.id}`).expect(200);
    const admin = await login("admin@dummy.test");
    const [ev13] = (await send(admin, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: "2027-02-01T16:00:00Z", endsAt: "2027-02-01T17:00:00Z", location: "Halle" }).expect(201)).body;
    await nobody.get(`/events/${ev13.id}`).expect(404);
    await nobody.get(`/events/${ev13.id}/helpers`).expect(404);
  });
});

describe("M12 Teil D: Suche", () => {
  it("findet Teams, Spieler und Mitteilungen nur im Rahmen der Rechte", async () => {
    const coach = await login("trainer@dummy.test");
    // QA 25.12.: Nachname zuerst, mit oder ohne Komma
    for (const q of ["Test Carla", "test, carla"]) expect((await coach.get(`/search?q=${encodeURIComponent(q)}`).expect(200)).body.players.map((p: any) => p.name)).toEqual(["Carla Test"]);
    const c = (await coach.get("/search?q=carla").expect(200)).body;
    expect(c.players.map((p: any) => p.name)).toEqual(["Carla Test"]);
    const parent = await login("eltern1@dummy.test");
    expect((await parent.get("/search?q=carla").expect(200)).body.players).toEqual([]);
    expect((await parent.get("/search?q=ben").expect(200)).body.players.map((p: any) => p.name)).toEqual(["Ben Beispiel"]);
    expect((await parent.get("/search?q=U13").expect(200)).body.teams).toEqual([]);
    expect((await parent.get("/search?q=U11").expect(200)).body.teams.map((t: any) => t.name)).toEqual(["U11 A"]);
    const found = (await parent.get("/search?q=saisonfest").expect(200)).body.announcements;
    expect(found.map((x: any) => x.title)).toEqual(["Saisonfest"]);
    expect((await (await login("eltern-u13@dummy.test")).get("/search?q=saisonfest").expect(200)).body.announcements).toEqual([]);
    await parent.get("/search?q=a").expect(400);
  });

  it("Personen: Admin mit E-Mail, andere nur über sichtbare Gruppen ohne E-Mail", async () => {
    const admin = await login("admin@dummy.test");
    const a = (await admin.get("/search?q=quentin").expect(200)).body.people;
    expect((await admin.get("/search?q=elternteil%20quentin").expect(200)).body.people).toEqual(a);
    expect((await admin.get("/admin/users?q=elternteil%20quentin").expect(200)).body.users.map((p: any) => p.name)).toEqual(["Quentin Elternteil"]);
    expect(a).toEqual([expect.objectContaining({ name: "Quentin Elternteil", detail: "eltern-u13@dummy.test" })]);
    const parent = await login("eltern1@dummy.test");
    // Festausschuss und Kampfgericht sind nur für Mitglieder sichtbar
    expect((await parent.get("/search?q=quentin").expect(200)).body.people).toEqual([]);
    expect(JSON.stringify((await parent.get("/search?q=dummy.test").expect(200)).body)).not.toContain("@dummy.test");
  });
});

describe("M12 Datenschutz und Löschfrist", () => {
  it("Löschfrist 12 Monate (D2): ältere Mitteilungen samt Stimmen weg, jüngere bleiben", async () => {
    const admin = await login("admin@dummy.test");
    const old = (await send(admin, "post", "/announcements", ann([{ club: true }], { title: "Alt", poll: { question: "?", options: ["a", "b"] } })).expect(201)).body;
    const fresh = (await send(admin, "post", "/announcements", ann([{ club: true }], { title: "Neu" })).expect(201)).body;
    await db.update(s.announcements).set({ createdAt: new Date(Date.now() - 366 * 86_400_000) }).where(eq(s.announcements.id, old.id));
    const r = await runRetention(db);
    expect(r.announcements).toBe(1);
    expect(await db.select().from(s.announcements).where(eq(s.announcements.id, old.id))).toEqual([]);
    expect(await db.select().from(s.pollOptions).where(eq(s.pollOptions.announcementId, old.id))).toEqual([]);
    expect((await db.select().from(s.announcements).where(eq(s.announcements.id, fresh.id))).length).toBe(1);
  });

  it("Auskunft nennt Stimmen (anonym nur teilgenommen); Konto löschen und Spieler anonymisieren entfernen Lesebestätigungen und Stimmen", async () => {
    const parent = await login("eltern1@dummy.test");
    const exp = JSON.parse((await parent.get("/me/export").expect(200)).text);
    expect(exp.announcementsRead.length).toBeGreaterThan(0);
    const anon = exp.pollAnswers.find((x: any) => x.question === "Neuer Trikotsatz?");
    expect(anon).toMatchObject({ anonymous: true, choices: null });
    expect(exp.pollAnswers.find((x: any) => x.question === "Welcher Tag?")).toMatchObject({ anonymous: false, forPlayer: true, choices: ["Sonntag"] });

    const uid = await userId("eltern2@dummy.test");
    await db.transaction((tx) => anonymizeAccount(tx, uid, new Date()));
    expect(await db.select().from(s.announcementReads).where(eq(s.announcementReads.userId, uid))).toEqual([]);
    expect(await db.select().from(s.pollBallots).where(eq(s.pollBallots.voterKey, `u:${uid}`))).toEqual([]);

    const ben = await playerId("Ben");
    expect((await db.select().from(s.pollVotes).where(eq(s.pollVotes.voterKey, `p:${ben}`))).length).toBeGreaterThan(0);
    await db.transaction((tx) => anonymizePlayer(tx, ben, uid));
    expect(await db.select().from(s.pollVotes).where(eq(s.pollVotes.voterKey, `p:${ben}`))).toEqual([]);
    expect(await db.select().from(s.pollBallots).where(eq(s.pollBallots.voterKey, `p:${ben}`))).toEqual([]);
  });

  it("Modul aus: Mitteilungen 404, Suche ohne Mitteilungen", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/announcements", { enabled: false }).expect(200);
    await admin.get("/announcements").expect(404);
    expect((await admin.get("/search?q=hallen").expect(200)).body.announcements).toEqual([]);
    await send(admin, "put", "/club/modules/announcements", { enabled: true }).expect(200);
  });
});
