import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, desc, eq, sql } from "drizzle-orm";
import { addDays, localDate, type Action } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { applyErasures } from "./erasures-apply";
import { applyHold, parseFinanceList } from "./finance-hold";
import { runRetention } from "./retention";
import { setupApp } from "./setup";

// M29 Teil A: Rechnungen, Zahlungen, Storno, Aufbewahrung (docs/Finanzen-Plan.md, Abschnitt Tests)
const DB = "openhockey_m29_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let app: INestApplication, conn: ReturnType<typeof createDb>, db: ReturnType<typeof createDb>["db"];
let ids: Awaited<ReturnType<typeof seedDummy>>;
let admin: Agent, office: Agent, parent: Agent, groupId: string, account: string, firm: string;
const today = localDate(new Date(), "Europe/Berlin"), year = Number(today.slice(0, 4));
const key = () => randomUUID();
const UNKNOWN = '{"type":"begin"}\n{"type":"unknown"}\n{"type":"end"}\n'; // so schreibt es scripts/restore.sh
const line = (o: Body = {}) => ({ text: "Bandenwerbung", quantity: 1000, unitPrice: 50_000, taxRate: 1900, ...o });
const draft = (o: Body = {}) => ({ partyId: firm, serviceFrom: today, serviceTo: null, paymentDays: 14, accountId: account, lines: [line()], ...o });
const post = async (path: string, body: Body = {}, status = 201, a = admin, k = key()) => (await a.post(path).set("Idempotency-Key", k).send(body).expect(status)).body as Body;
const get = async (path: string, status = 200, a = admin) => (await a.get(path).expect(status)).body as Body;
const newDraft = (o: Body = {}) => post("/invoices", draft(o));
const issued = async (o: Body = {}) => { const d = await newDraft(o); return post(`/invoices/${d.id}/issue`, { revision: 1 }, 200); };
const claimOf = async (id: string) => (await get(`/invoices/${id}`)) as Body;
const pay = (amount: number, allocations: Body[] = [], o: Body = {}, status = 201) => post("/finance/payments", { partyId: firm, accountId: account, paidOn: today, amount, allocations, ...o }, status);
const grant = async (...actions: Action[]) => {
  await db.delete(s.groupGrants).where(eq(s.groupGrants.groupId, groupId));
  if (actions.length) await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId, action })));
};
const newParty = async (name: string, o: Body = {}) => (await post("/finance/parties", { name, street: "Eisweg 1", postalCode: "12345", city: "Kufenstadt", ...o })).id as string;
const pdf = (path: string, a = admin) => a.get(path).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (x: Buffer) => c.push(x)); res.on("end", () => cb(null, Buffer.concat(c))); });
const code = (e: unknown) => ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code);

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL);
  db = conn.db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, office, parent] = await Promise.all(["admin@dummy.test", "trainer@dummy.test", "eltern1@dummy.test"].map(login)) as [Agent, Agent, Agent];
  const officeId = (await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test")))[0]!.id;
  groupId = (await db.insert(s.groups).values({ clubId: ids.clubId, name: "Kasse" }).returning())[0]!.id;
  await db.insert(s.groupMembers).values({ groupId, userId: officeId, validFrom: new Date(Date.now() - 86_400_000) });
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });

describe("Modul, Rechte und Einstellungen", () => {
  it("Standard aus (404); Einschalten trägt den Vereinsnamen ein und schlägt Kategorien vor", async () => {
    await get("/finance/overview", 404);
    await get("/invoices", 404);
    await admin.put("/club/modules/invoices").send({ enabled: true }).expect(409);
    for (const m of ["finance", "invoices", "members"]) await admin.put(`/club/modules/${m}`).send({ enabled: true }).expect(200);
    const set = await get("/finance/settings");
    expect(set.settings.legalName).toBeTruthy();
    expect(set.categories.length).toBeGreaterThan(4);
    expect((await get("/finance/overview")).setup).toEqual({ sender: false, tax: false, account: false, invoice: false });
  });

  it("ohne Recht 403; Sehen darf nicht schreiben, Verwalten keine Bankverbindung, Bank keine Rechnung", async () => {
    const any = randomUUID();
    const reads = ["/finance/overview", "/finance/settings", "/finance/parties", `/finance/parties/${any}`, `/finance/files/${any}`, "/finance/hold", "/invoices", "/invoices/export.csv", `/invoices/${any}`, `/invoices/${any}/pdf`];
    const writes: [("post" | "patch" | "put" | "delete"), string][] = [["patch", "/finance/settings"], ["post", "/finance/tax-status"], ["delete", `/finance/tax-status/${any}`], ["post", "/finance/fiscal-years"], ["patch", `/finance/fiscal-years/${any}`], ["delete", `/finance/fiscal-years/${any}`],
      ["post", "/finance/categories"], ["patch", `/finance/categories/${any}`], ["post", "/finance/parties"], ["patch", `/finance/parties/${any}`], ["put", `/finance/parties/${any}/files`], ["post", "/finance/payments"], ["post", `/finance/payments/${any}/allocations`], ["post", `/finance/payments/${any}/reverse`],
      ["post", `/finance/allocations/${any}/reverse`], ["post", `/finance/claims/${any}/adjustments`], ["post", `/finance/adjustments/${any}/reverse`], ["post", "/finance/hold/invoices"], ["post", "/finance/hold/confirm"],
      ["post", "/invoices"], ["put", `/invoices/${any}`], ["delete", `/invoices/${any}`], ["post", `/invoices/${any}/issue`], ["post", `/invoices/${any}/cancel`]];
    const bank: [("post" | "patch"), string][] = [["post", "/finance/accounts"], ["patch", `/finance/accounts/${any}`]];
    await grant();
    for (const a of [parent, office]) {
      for (const p of reads) await a.get(p).expect(403);
      for (const [m, p] of [...writes, ...bank]) await a[m](p).send({}).expect(403);
    }
    await grant("finance:view");
    for (const p of reads) expect((await office.get(p)).status, p).not.toBe(403);
    for (const [m, p] of [...writes, ...bank]) await office[m](p).send({}).expect(403);
    expect((await office.get("/me").expect(200)).body).toMatchObject({ canViewFinance: true, canManageFinance: false, canBankFinance: false });
    await grant("finance:manage");
    for (const [m, p] of writes) expect((await office[m](p).send({})).status, p).not.toBe(403);
    for (const [m, p] of bank) await office[m](p).send({}).expect(403);
    await grant("finance:bank");
    await office.get("/finance/settings").expect(200);
    await office.get("/invoices").expect(403);
  });

  it("Angaben, Steuer und Konto; die IBAN wird geprüft, verkürzt gezeigt und ihre Änderung gemeldet", async () => {
    await admin.patch("/finance/settings").send({ legalName: "EHC Probe e. V.", street: "Hallenweg 1", postalCode: "12345", city: "Kufenstadt", taxNumber: "12/345/67890" }).expect(200);
    await admin.post("/finance/tax-status").send({ validFrom: `${year - 20}-01-01`, smallBusiness: false, taxation: "cash", vatReturns: "yearly" }).expect(201);
    await admin.post("/finance/tax-status").send({ validFrom: `${year - 20}-01-01`, smallBusiness: true, taxation: "cash", vatReturns: "none" }).expect(409);
    const bad = await admin.post("/finance/accounts").send({ kind: "bank", name: "Hauptkonto", iban: "DE89 3704 0044 0532 0130 01" }).expect(400);
    expect(bad.body.details[0]).toMatch(/IBAN stimmt nicht/);
    await admin.post("/finance/accounts").send({ kind: "cash", name: "Kasse", iban: "DE89370400440532013000" }).expect(400);
    account = (await admin.post("/finance/accounts").send({ kind: "bank", name: "Hauptkonto", iban: "DE89 3704 0044 0532 0130 00", bic: "COBADEFFXXX" }).expect(201)).body.id;
    const mails = await db.select().from(s.notifications).where(eq(s.notifications.kind, "finance_iban_changed"));
    expect(mails.length).toBe(2); // Admin und die Person mit dem Recht auf Bankverbindungen
    expect(JSON.stringify(mails)).not.toContain("3704");
    await grant("finance:manage");
    expect((await get("/finance/settings", 200, office)).accounts[0]).toMatchObject({ iban: "DE89 … 3000", bic: null });
    expect((await get("/finance/settings")).accounts[0].iban).toBe("DE89370400440532013000");
    firm = await newParty("Muster GmbH");
    expect((await get("/finance/overview")).setup).toEqual({ sender: true, tax: true, account: true, invoice: false });
  });
});

describe("Ausstellen", () => {
  it("nennt fehlende Pflichtangaben und verbraucht dafür keine Nummer", async () => {
    const bare = await newParty("Ohne Anschrift", { street: null, city: null, postalCode: null });
    const d = await newDraft({ partyId: bare, serviceFrom: null });
    expect((await get(`/invoices/${d.id}`)).gaps).toEqual(["recipientAddress", "servicePeriod"]);
    const r = await post(`/invoices/${d.id}/issue`, { revision: 1 }, 400);
    expect(r.gaps).toEqual(["recipientAddress", "servicePeriod"]);
    expect(r.details[0]).toMatch(/Anschrift/);
    expect(await db.select().from(s.numberSeries).where(eq(s.numberSeries.kind, "invoice"))).toEqual([]);
  });

  it("Summen, Kopien und offener Posten; nur der gesehene Stand wird ausgestellt", async () => {
    const d = await newDraft({ lines: [line(), line({ text: "Kurs", quantity: 2500, unitPrice: 1999, taxRate: 0, taxReason: "Steuerfrei nach § 4 Nr. 22 UStG" })] });
    await admin.put(`/invoices/${d.id}`).send({ revision: 1, draft: draft({ lines: [line(), line({ text: "Kurs", quantity: 2500, unitPrice: 1999, taxRate: 700 })] }) }).expect(200);
    await admin.put(`/invoices/${d.id}`).send({ revision: 1, draft: draft() }).expect(409);
    await post(`/invoices/${d.id}/issue`, { revision: 1 }, 409);
    const r = await post(`/invoices/${d.id}/issue`, { revision: 2 }, 200);
    expect(r.number).toBe(`${year}-0001`);
    const inv = await get(`/invoices/${d.id}`);
    expect(inv).toMatchObject({ status: "issued", state: "open", net: 54_998, tax: 9500 + 350, gross: 64_848, open: 64_848, issuedOn: today, dueOn: addDays(today, 14), cashTaxation: true });
    expect(inv.sender).toMatchObject({ name: "EHC Probe e. V.", iban: "DE89370400440532013000" });
    const lines = await db.select().from(s.claimLines).where(eq(s.claimLines.claimId, inv.claimId));
    expect(lines.reduce((a, l) => a + l.net + l.tax, 0)).toBe(64_848);
  });

  it("20 gleichzeitig ergeben 20 Nummern ohne Lücke und ohne Doppelte (F1)", async () => {
    const drafts = await Promise.all(Array.from({ length: 20 }, () => newDraft()));
    const numbers = (await Promise.all(drafts.map((d) => post(`/invoices/${d.id}/issue`, { revision: 1 }, 200)))).map((r) => Number(r.number.slice(5))).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 2));
  });

  it("bricht es nach der Nummer ab, bekommt der nächste Beleg sie", async () => {
    const d = await newDraft();
    await db.execute(sql`create function stop_claim() returns trigger language plpgsql as $$ begin raise exception 'Abbruch'; end $$`);
    await db.execute(sql`create trigger stop_claim before insert on claim_lines for each row execute function stop_claim()`);
    await post(`/invoices/${d.id}/issue`, { revision: 1 }, 500);
    await db.execute(sql`drop function stop_claim cascade`);
    expect((await get(`/invoices/${d.id}`)).status).toBe("draft");
    expect((await post(`/invoices/${d.id}/issue`, { revision: 1 }, 200)).number).toBe(`${year}-0022`);
  });

  it("derselbe Schlüssel schreibt nur einmal, auch gleichzeitig; mit anderem Inhalt ist er ein Fehler, ohne ihn geht es nicht", async () => {
    const d = await newDraft(), k = key();
    const both = await Promise.all([1, 2].map(() => post(`/invoices/${d.id}/issue`, { revision: 1 }, 200, admin, k)));
    expect(both[0]).toEqual(both[1]);
    await post(`/invoices/${d.id}/issue`, { revision: 2 }, 409, admin, k);
    await admin.post(`/invoices/${d.id}/issue`).send({ revision: 1 }).expect(400);
    const before = (await db.select().from(s.payments)).length, p = { partyId: firm, accountId: account, paidOn: today, amount: 100 }, k2 = key();
    const [a, b] = await Promise.all([1, 2].map(() => post("/finance/payments", p, 201, admin, k2)));
    expect(a!.id).toBe(b!.id);
    expect((await db.select().from(s.payments)).length).toBe(before + 1);
    await post(`/finance/payments/${a!.id}/reverse`, { paidOn: today });
  });

  it("danach unveränderlich, auch direkt in der Datenbank (F4)", async () => {
    const r = await issued(), inv = await claimOf(r.id);
    await admin.put(`/invoices/${r.id}`).send({ revision: 1, draft: draft() }).expect(409);
    await admin.delete(`/invoices/${r.id}`).expect(409);
    const tries = [
      () => db.update(s.invoices).set({ gross: 1 }).where(eq(s.invoices.id, r.id)), () => db.update(s.invoices).set({ status: "draft" }).where(eq(s.invoices.id, r.id)), () => db.delete(s.invoices).where(eq(s.invoices.id, r.id)),
      () => db.update(s.invoiceLines).set({ text: "x" }).where(eq(s.invoiceLines.invoiceId, r.id)), () => db.delete(s.invoiceLines).where(eq(s.invoiceLines.invoiceId, r.id)),
      () => db.insert(s.invoiceLines).values({ clubId: ids.clubId, invoiceId: r.id, position: 9, text: "x", quantity: 1, unitPrice: 1, taxRate: 0, net: 0, tax: 0 }),
      () => db.update(s.claims).set({ amount: 1 }).where(eq(s.claims.id, inv.claimId)), () => db.delete(s.claims).where(eq(s.claims.id, inv.claimId)), () => db.update(s.financeLog).set({ op: "x" }), () => db.delete(s.financeLog), () => db.delete(s.clubs).where(eq(s.clubs.id, ids.clubId)),
    ];
    for (const t of tries) { const e = await t().then(() => null, (x) => x); expect(["23001", "23503"], String(t)).toContain(e && code(e)); }
  });
});

describe("PDF und Liste", () => {
  it("einmal erzeugt und immer dieselbe Datei; die Vorschau eines Entwurfs wird nicht gespeichert", async () => {
    const r = await issued({ note: "Danke für Łukasz Őry 😀" });
    const a = await pdf(`/invoices/${r.id}/pdf`).expect(200), b = await pdf(`/invoices/${r.id}/pdf`).expect(200);
    expect(a.body.subarray(0, 5).toString()).toBe("%PDF-");
    expect(a.body.equals(b.body)).toBe(true);
    expect(a.headers["content-disposition"]).toContain(`Rechnung-${r.number}.pdf`);
    expect(a.headers["x-content-type-options"]).toBe("nosniff");
    const files = (await db.select().from(s.financeFiles)).length, d = await newDraft({ partyId: null, lines: [] });
    await pdf(`/invoices/${d.id}/pdf`).expect(200);
    expect((await db.select().from(s.financeFiles)).length).toBe(files);
  });

  it("Filter, Suche nach Nummer, Name und Betrag; die Datei entschärft Formeln", async () => {
    const evil = await newParty("=HYPERLINK(1)");
    const r = await issued({ partyId: evil, lines: [line({ unitPrice: 12_345, taxRate: 0, taxReason: "frei" })] });
    for (const q of [r.number, "hyperlink", "123,45"]) expect((await admin.get("/invoices").query({ q }).expect(200)).body.invoices.map((x: Body) => x.id)).toContain(r.id);
    const all = await get("/invoices"), open = (await admin.get("/invoices").query({ filter: "open" }).expect(200)).body;
    expect(open.total).toBeLessThan(all.total);
    expect(open.invoices.every((x: Body) => x.open > 0)).toBe(true);
    expect((await admin.get("/invoices").query({ filter: "overdue" }).expect(200)).body.total).toBe(0);
    const csv = (await admin.get("/invoices/export.csv").query({ q: r.number }).expect(200)).text;
    expect(csv).toContain(`'=HYPERLINK(1);123,45;0,00;123,45;123,45;offen`);
  });
});

describe("Zahlungen", () => {
  it("Teilzahlung, Rest, Rücklauf, Guthaben und Auszahlung", async () => {
    const p = await newParty("Zahler Eins"), r = await issued({ partyId: p }), inv = await claimOf(r.id), claimId = inv.claimId as string;
    const mine = { partyId: p }, credit = async () => (await get(`/finance/parties/${p}`)).credit as number;
    expect(inv.gross).toBe(59_500);
    await pay(70_000, [{ claimId, amount: 70_000 }], mine, 409);
    await pay(10_000, [{ claimId, amount: 10_001 }], mine, 409);
    await pay(10_000, [{ claimId, amount: 10_000 }], { ...mine, paidOn: addDays(today, 1) }, 400);
    await pay(10_000, [{ claimId, amount: 10_000 }], mine);
    expect(await claimOf(r.id)).toMatchObject({ state: "partial", open: 49_500 });
    const second = await pay(60_000, [{ claimId, amount: 49_500 }], mine);
    expect(await claimOf(r.id)).toMatchObject({ state: "paid", open: 0 });
    expect(await credit()).toBe(10_500);
    await pay(-10_501, [], mine, 409);
    const out = await pay(-10_500, [], mine);
    expect(await credit()).toBe(0);
    // Schon ausgezahlt: erst die Auszahlung zurücknehmen, dann den Rücklauf eintragen.
    await post(`/finance/payments/${second.id}/reverse`, { paidOn: today }, 409);
    expect(await claimOf(r.id)).toMatchObject({ open: 0 });
    await post(`/finance/payments/${out.id}/reverse`, { paidOn: today });
    await post(`/finance/payments/${second.id}/reverse`, { paidOn: today, text: "Rücklastschrift" });
    await post(`/finance/payments/${second.id}/reverse`, { paidOn: today }, 409);
    expect(await claimOf(r.id)).toMatchObject({ state: "partial", open: 49_500 });
    expect(await credit()).toBe(0);
    const x = (await claimOf(r.id)).payments[0];
    await post(`/finance/allocations/${x.allocationId}/reverse`, {}, 200);
    await post(`/finance/allocations/${x.allocationId}/reverse`, {}, 409);
    expect([await credit(), (await claimOf(r.id)).open]).toEqual([10_000, 59_500]);
    // Die Liste nennt dieselben Beträge, und „nur Guthaben“ lässt alle anderen weg.
    const without = await newParty("Zahler Ohne");
    const all = (await get("/finance/parties?q=Zahler")).parties as Body[], rich = (await get("/finance/parties?credit=1")).parties as Body[];
    expect(all.find((y) => y.id === p)).toMatchObject({ open: 59_500, credit: 10_000 });
    expect(rich.map((y) => y.id)).toContain(p);
    expect(rich.map((y) => y.id)).not.toContain(without);
    await post(`/finance/payments/${x.paymentId}/allocations`, { claimId, amount: 10_000 });
    expect((await claimOf(r.id)).open).toBe(49_500);
  });

  it("zwei gleichzeitige Zuordnungen nehmen nie mehr, als da ist", async () => {
    const r = await issued(), { claimId } = await claimOf(r.id), p = await pay(59_500);
    const res = await Promise.all(Array.from({ length: 4 }, () => admin.post(`/finance/payments/${p.id}/allocations`).set("Idempotency-Key", key()).send({ claimId, amount: 40_000 })));
    expect(res.map((x) => x.status).sort()).toEqual([201, 409, 409, 409]);
    expect((await claimOf(r.id)).open).toBe(19_500);
  });

  it("Erlass und Ausbuchung höchstens bis zum offenen Betrag, zurücknehmbar", async () => {
    const r = await issued(), { claimId } = await claimOf(r.id);
    await post(`/finance/claims/${claimId}/adjustments`, { kind: "waiver", amount: 59_501, reason: "Kulanz" }, 409);
    const a = await post(`/finance/claims/${claimId}/adjustments`, { kind: "write_off", amount: 59_500, reason: "Insolvenz" });
    expect(await claimOf(r.id)).toMatchObject({ state: "written_off", open: 0 });
    await post(`/finance/adjustments/${a.id}/reverse`, {}, 200);
    await post(`/finance/adjustments/${a.id}/reverse`, {}, 409);
    expect(await claimOf(r.id)).toMatchObject({ state: "open", open: 59_500 });
  });

  it("Storno nach voller Ausbuchung: storniert, und die Ausbuchung lässt sich nicht mehr zurücknehmen", async () => {
    const r = await issued(), { claimId } = await claimOf(r.id);
    const a = await post(`/finance/claims/${claimId}/adjustments`, { kind: "write_off", amount: 59_500, reason: "Insolvenz" });
    await post(`/invoices/${r.id}/cancel`, { reason: "Doppelt" }, 200);
    expect(await claimOf(r.id)).toMatchObject({ state: "cancelled", open: 0 });
    await post(`/finance/adjustments/${a.id}/reverse`, {}, 409);
    expect(await claimOf(r.id)).toMatchObject({ state: "cancelled", open: 0 });
  });

  it("Storno: eigener Beleg, genau einmal, und Gezahltes wird Guthaben", async () => {
    const p = await newParty("Zahler Zwei"), r = await issued({ partyId: p }), { claimId } = await claimOf(r.id);
    await pay(20_000, [{ claimId, amount: 20_000 }], { partyId: p });
    await post(`/finance/claims/${claimId}/adjustments`, { kind: "waiver", amount: 500, reason: "Kulanz" });
    const res = await Promise.all([1, 2].map(() => admin.post(`/invoices/${r.id}/cancel`).set("Idempotency-Key", key()).send({ reason: "Falscher Preis" })));
    expect(res.map((x) => x.status).sort()).toEqual([200, 409]);
    const c = res.find((x) => x.status === 200)!.body as Body;
    expect(Number(c.number.slice(5))).toBe(Number(r.number.slice(5)) + 1);
    expect(await claimOf(c.id)).toMatchObject({ kind: "cancellation", gross: -59_500, tax: -9500, cancels: { number: r.number }, cancelReason: "Falscher Preis", open: 0 });
    expect(await claimOf(r.id)).toMatchObject({ state: "cancelled", open: 0, payments: [], cancelledBy: { number: c.number } });
    expect((await get(`/finance/parties/${p}`)).credit).toBe(20_000);
    await post(`/invoices/${c.id}/cancel`, { reason: "x" }, 409);
    expect((await pdf(`/invoices/${c.id}/pdf`).expect(200)).headers["content-disposition"]).toContain(`Storno-${c.number}.pdf`);
    const log = await db.select().from(s.financeLog).orderBy(desc(s.financeLog.at)).limit(1);
    expect(log[0]).toMatchObject({ op: "invoice:cancel", userName: expect.any(String) });
  });
});

describe("Adressbuch, Belege und Auskunft", () => {
  let type: string;
  const entry = async (o: Body = {}) => (await admin.post("/address-entries").send({ kind: "person", firstName: "Kim", lastName: "Kufe", street: "Alt 1", postalCode: "12345", city: "Kufenstadt", membership: { typeId: type, validFrom: "2020-01-01" }, ...o }).expect(201)).body.id as string;
  beforeAll(async () => { type = (await db.select().from(s.membershipTypes).limit(1))[0]!.id; });

  it("folgt dem Adressbuch; der Beleg bleibt, und nach dem Löschen ist der Zahler gesperrt (F1)", async () => {
    const e = await entry({ email: "kim@kufe.test" }), p = (await post("/finance/parties", { entryId: e })).id as string;
    expect((await post("/finance/parties", { entryId: e })).id).toBe(p);
    await admin.patch(`/address-entries/${e}`).send({ street: "Neu 2" }).expect(200);
    expect(await get(`/finance/parties/${p}`)).toMatchObject({ name: "Kim Kufe", street: "Neu 2", linked: true });
    await admin.patch(`/finance/parties/${p}`).send({ name: "X" }).expect(409);
    const r = await issued({ partyId: p });
    await admin.patch(`/address-entries/${e}`).send({ street: "Drei 3" }).expect(200);
    await admin.delete(`/address-entries/${e}`).expect((x) => expect([200, 204]).toContain(x.status));
    expect(await get(`/finance/parties/${p}`)).toMatchObject({ blocked: true, linked: false, name: "Kim Kufe" });
    expect((await claimOf(r.id)).recipient).toMatchObject({ name: "Kim Kufe", street: "Neu 2" });
    expect((await get("/finance/parties")).parties.map((x: Body) => x.id)).not.toContain(p);
    await post("/invoices", draft({ partyId: p }), 409);
    await pay(100, [], { partyId: p }); // Zahlungen kommen trotzdem noch an
    expect((await db.select().from(s.financeParties).where(eq(s.financeParties.id, p)))[0]!.email).toBeNull();
  });

  it("ein gelöschter Zahler kommt auf keine neue Rechnung, auch nicht aus einem alten Entwurf", async () => {
    const e = await entry({ lastName: "Zahlt" }), payerId = (await post("/finance/parties", { entryId: e })).id as string, d = await newDraft({ payerId });
    await admin.delete(`/address-entries/${e}`).expect((x) => expect([200, 204]).toContain(x.status));
    await post(`/invoices/${d.id}/issue`, { revision: 1 }, 409);
    expect(await claimOf(d.id)).toMatchObject({ status: "draft", number: null });
  });

  it("nach dem Zusammenführen zweier Einträge gehört der Zahler zum behaltenen", async () => {
    const keepId = await entry({ lastName: "Bleibt" }), dropId = await entry({ lastName: "Geht" }), p = (await post("/finance/parties", { entryId: dropId })).id as string;
    await admin.post("/address-entries/merge").send({ keepId, dropId, take: [] }).expect((x) => expect([200, 201]).toContain(x.status));
    expect(await get(`/finance/parties/${p}`)).toMatchObject({ blocked: false, entryId: keepId, name: "Kim Bleibt" });
  });

  it("Spieler umbenennen und anonymisieren: Der Zahler behält seinen letzten Namen, der Beleg auch", async () => {
    const [pl] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Toni", lastName: "Eis", birthDate: "2001-05-01" }).returning();
    const [e] = await db.insert(s.addressEntries).values({ clubId: ids.clubId, kind: "person", playerId: pl!.id, street: "Weg 1", postalCode: "12345", city: "Ort" }).returning();
    const p = (await post("/finance/parties", { entryId: e!.id })).id as string;
    await db.update(s.players).set({ lastName: "Schnee" }).where(eq(s.players.id, pl!.id));
    expect((await get(`/finance/parties/${p}`)).name).toBe("Toni Schnee");
    await issued({ partyId: p });
    await admin.post(`/players/${pl!.id}/anonymize`).send({}).expect((x) => expect(x.status, JSON.stringify(x.body)).toBeLessThan(300));
    expect(await get(`/finance/parties/${p}`)).toMatchObject({ name: "Toni Schnee", blocked: true });
  });

  it("Belege: Art am Inhalt, kein XML mit DOCTYPE, keine doppelte Datei, nur als Download", async () => {
    const up = (data: Buffer | string, name: string, docDate = today) => admin.put(`/finance/parties/${firm}/files`).query({ name, docDate }).set("Content-Type", "application/octet-stream").send(data);
    const r = (await up(Buffer.from("%PDF-1.7 Vertrag"), "Vertrag Ü.pdf").expect(200)).body;
    await up(Buffer.from("%PDF-1.7 Vertrag"), "Kopie.pdf").expect(409);
    await up(Buffer.from("<html><script>1</script></html>"), "x.pdf").expect(400);
    await up(Buffer.from('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;</a>'), "x.xml").expect(400);
    await up(Buffer.from('<?xml version="1.0"?><a/>'), "x.xml").expect(200);
    await up(Buffer.from("a;b"), "x.csv", addDays(today, 1)).expect(400);
    await up(Buffer.alloc(10 * 1024 * 1024 + 1, 37), "groß.pdf").expect(413);
    const f = await pdf(`/finance/files/${r.id}`).expect(200);
    expect(f.headers["content-disposition"]).toMatch(/^attachment;.*Vertrag%20%C3%9C\.pdf/);
    expect((await get(`/finance/parties/${firm}`)).files).toHaveLength(2);
  });

  it("Auskunft nennt Rechnungen und Zahlungen; für ein Kind fehlen Anschrift, Zahler und Zahlungstext", async () => {
    const { financeExport } = await import("./finance-retention");
    const e = await entry({ firstName: "Auskunft" }), p = (await post("/finance/parties", { entryId: e })).id as string, other = await newParty("Anderer Elternteil");
    await issued({ partyId: p, payerId: other });
    await pay(500, [], { partyId: p, text: "von Papa" });
    const [own] = await financeExport(db, e, false), [child] = await financeExport(db, e, true);
    expect(own!.invoices[0]).toMatchObject({ gross: 59_500, recipient: { payer: "Anderer Elternteil" } });
    expect(own!.payments[0]).toMatchObject({ text: "von Papa" });
    expect(child!.invoices).toHaveLength(1);
    // Wer nur zahlt, erfährt die Anschrift des Empfängers nicht (getrennte Eltern).
    const payer = await entry({ firstName: "Nur", lastName: "Zahler" }), to = await newParty("Empfänger Geheim", { street: "Geheimweg 7" });
    await issued({ partyId: to, payerId: (await post("/finance/parties", { entryId: payer })).id });
    const [paid] = await financeExport(db, payer, false);
    expect(paid!.invoices[0]).toMatchObject({ gross: 59_500, recipient: { name: "Empfänger Geheim" } });
    expect(JSON.stringify(paid)).not.toContain("Geheimweg");
    expect(JSON.stringify(child)).not.toMatch(/Papa|Elternteil|Alt 1/);
    const [boss] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
    await db.update(s.addressEntries).set({ userId: boss!.id }).where(eq(s.addressEntries.id, e));
    const me = JSON.parse((await admin.get("/me/export").expect(200)).text) as Body;
    expect(me.addressBook[0].finance[0].invoices[0].gross).toBe(59_500);
    expect(me.financeEvents.length).toBeGreaterThan(5);
  });
});

describe("Aufbewahrung (F11)", () => {
  const at = (y: number) => new Date(`${y}-01-02T12:00:00Z`);
  const count = async () => ({ i: (await db.select().from(s.invoices)).length, c: (await db.select().from(s.claims)).length, p: (await db.select().from(s.payments)).length });

  it("Belege bis Ende des achten, das Protokoll bis Ende des zehnten Jahres; Offenes und Jahre, die noch gebraucht werden, bleiben", async () => {
    // Alles bisher Ausgestellte ist aus diesem Jahr: in acht Jahren noch da, danach nur, was ausgeglichen ist.
    const r = await issued(), { claimId } = await claimOf(r.id);
    await pay(59_500, [{ claimId, amount: 59_500 }]);
    await pdf(`/invoices/${r.id}/pdf`).expect(200);
    const before = await count(), logs = (await db.select().from(s.financeLog)).length;
    const first = await runRetention(db, at(year + 8));
    expect(first).toMatchObject({ financeRecords: 0, financeFiles: 0, financeLog: 0 });
    expect(first.invoiceDrafts).toBeGreaterThan(0);
    expect((await count()).c).toBe(before.c);

    const fy = (await admin.post("/finance/fiscal-years").send({ startsOn: `${year}-01-01`, endsOn: `${year}-12-31` }).expect(201)).body.id;
    await admin.post("/finance/fiscal-years").send({ startsOn: `${year}-12-31`, endsOn: `${year + 1}-06-30` }).expect(409);
    await admin.patch(`/finance/fiscal-years/${fy}`).send({ stillNeeded: true }).expect(200);
    expect(await runRetention(db, at(year + 11))).toMatchObject({ financeRecords: 0, financeFiles: 0, financeLog: 0 });
    await admin.patch(`/finance/fiscal-years/${fy}`).send({ stillNeeded: false }).expect(200);

    const done = await runRetention(db, at(year + 9));
    expect(done.financeRecords).toBe(6); // Rechnung, Posten, Zahlung; dazu die stornierte Rechnung mit Posten und Storno
    expect(done.financeFiles).toBe(2);
    expect(done.financeLog).toBe(0);
    expect(await db.select().from(s.invoices).where(eq(s.invoices.id, r.id))).toEqual([]);
    // Was bleibt, ist offen oder hängt an etwas Offenem oder an einem Guthaben; Salden stimmen noch.
    const left = await db.select().from(s.claimBalances);
    expect(left.length).toBeGreaterThan(0);
    expect((await db.execute(sql`select 1 from payments p where not exists (select 1 from finance_parties x where x.id = p.party_id)`)).rows).toEqual([]);
    expect((await runRetention(db, at(year + 9))).financeRecords).toBe(0);
    const log = await runRetention(db, at(year + 11));
    expect(log.financeLog).toBeGreaterThanOrEqual(logs);
  });

  it("eine alte Rechnung, die erst später bezahlt wurde, bleibt bis zum Ablauf der Zahlung", async () => {
    const r = await issued(), { claimId } = await claimOf(r.id), p = await pay(59_500, [{ claimId, amount: 59_500 }]);
    await db.execute(sql`alter table payments disable trigger payments_keep`);
    await db.update(s.payments).set({ paidOn: `${year + 1}-02-01` }).where(eq(s.payments.id, p.id));
    await db.execute(sql`alter table payments enable trigger payments_keep`);
    await runRetention(db, at(year + 9));
    expect((await db.select().from(s.invoices).where(eq(s.invoices.id, r.id)))).toHaveLength(1);
    await runRetention(db, at(year + 10));
    expect((await db.select().from(s.invoices).where(eq(s.invoices.id, r.id)))).toEqual([]);
  });

  it("das Löschen des eigenen Kontos lässt das Protokoll stehen", async () => {
    await grant("finance:manage");
    await office.post("/finance/parties").send({ name: "Von der Kasse" }).expect(201);
    const [me] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const { anonymizeAccount } = await import("./privacy.controller");
    await db.transaction((tx) => anonymizeAccount(tx, me!.id, new Date()));
    const [l] = await db.select().from(s.financeLog).where(eq(s.financeLog.userId, me!.id)).orderBy(desc(s.financeLog.at)).limit(1);
    expect(l).toMatchObject({ op: "party:add", userName: me!.name });
  });
});

describe("Nach dem Einspielen einer Sicherung (F5)", () => {
  const sqlFile = new globalThis.URL("../../../scripts/finance-export.sql", import.meta.url);
  const exportList = () => execFileSync("psql", ["-qtA", "-v", "ON_ERROR_STOP=1", URL], { input: readFileSync(sqlFile) }).toString();
  const forget = async (ids: string[]) => db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('openhockey.finance_cleanup', 'on', true)`);
    // Ein vergessenes Storno nimmt seine Gegenzeile am Posten der Rechnung mit.
    await tx.execute(sql`delete from claim_adjustments where claim_id in (select claim_id from invoices where id = any(${sql.param(ids)}::uuid[]) or id in (select cancels_id from invoices where id = any(${sql.param(ids)}::uuid[])))`);
    const gone = await tx.execute<{ claim_id: string }>(sql`delete from invoices where id = any(${sql.param(ids)}::uuid[]) returning claim_id`);
    for (const g of gone.rows) if (g.claim_id) { await tx.execute(sql`delete from claim_lines where claim_id = ${g.claim_id}`); await tx.execute(sql`delete from claims where id = ${g.claim_id}`); }
  });

  it("hebt den Nummernkreis an und sperrt, bis jede verlorene Rechnung geklärt ist", async () => {
    const keep = await issued(), lost = await issued(), lostToo = await issued();
    const storno = await post(`/invoices/${keep.id}/cancel`, { reason: "Irrtum" }, 200);
    const list = exportList();
    expect(list).not.toMatch(/Muster|DE89/);
    expect(() => parseFinanceList(list.split("\n").slice(0, -2).join("\n"))).toThrow(/Ende fehlt/);
    await forget([storno.id, lost.id, lostToo.id]);
    await db.update(s.numberSeries).set({ last: Number(keep.number.slice(5)) }).where(eq(s.numberSeries.kind, "invoice"));
    expect(await applyHold(db, list)).toBe(1);

    const hold = await get("/finance/hold");
    expect(hold).toMatchObject({ known: true, last: [storno.number] });
    expect(hold.missing.map((x: Body) => x.number)).toEqual([lost.number, lostToo.number, storno.number]);
    expect((await get("/finance/overview")).hold).toBe(true);
    const d = await newDraft();
    for (const [p, b] of [[`/invoices/${d.id}/issue`, { revision: 1 }], ["/finance/payments", { partyId: firm, accountId: account, paidOn: today, amount: 5 }], [`/invoices/${keep.id}/cancel`, { reason: "x" }]] as const) expect((await post(p, b, 409)).message).toMatch(/Sicherung/);
    await post("/finance/hold/confirm", {}, 409);

    await post("/finance/hold/invoices", { draftId: d.id, number: `${year}-9999`, issuedOn: today }, 409);
    await post("/finance/hold/invoices", { draftId: d.id, number: lost.number, issuedOn: addDays(today, -1) }, addDays(today, -1).startsWith(String(year)) ? 409 : 400);
    await post("/finance/hold/invoices", { draftId: d.id, number: storno.number, issuedOn: today }, 409);
    const wrong = await newDraft({ lines: [line({ unitPrice: 1 })] });
    await post("/finance/hold/invoices", { draftId: wrong.id, number: lost.number, issuedOn: today }, 409);
    expect(await post("/finance/hold/invoices", { draftId: d.id, number: lost.number, issuedOn: today })).toMatchObject({ number: lost.number });
    await post("/finance/hold/invoices", { cancelsId: keep.id, number: storno.number, issuedOn: today, reason: "Irrtum" });
    await post("/finance/hold/confirm", {}, 409);
    await post("/finance/hold/confirm", { missing: [lostToo.number] }, 200);
    expect(await get("/finance/hold")).toMatchObject({ since: null, missing: [] });
    expect((await claimOf(d.id)).recreated).toBe(true);
    expect(Number((await issued()).number.slice(5))).toBe(Number(storno.number.slice(5)) + 1);
  });

  it("ohne Liste sperrt es jeden Verein mit Finanzen; die letzte Nummer trägt er ein", async () => {
    expect(await applyHold(db, UNKNOWN)).toBe(1);
    expect(await get("/finance/hold")).toMatchObject({ known: false, missing: [] });
    await post("/finance/hold/confirm", {}, 409);
    const d = await newDraft();
    await post("/finance/hold/invoices", { draftId: d.id, number: `${year}-0400`, issuedOn: today });
    await post("/finance/hold/confirm", { last: [`${year}-0500`] }, 200);
    await post("/finance/hold/confirm", {}, 409);
    expect((await issued()).number).toBe(`${year}-0501`);
  });

  it("zwei Wiederherstellungen nacheinander: Was noch ungeklärt war, bleibt ungeklärt", async () => {
    const lost = await issued(), list = exportList();
    await forget([lost.id]);
    expect(await applyHold(db, list)).toBe(1);
    // Vor der Prüfung noch eine Sicherung: Die Liste der jetzigen Datenbank trägt die offene Prüfung weiter, auch in eine Sicherung ohne sie.
    const second = exportList();
    await db.update(s.financeSettings).set({ holdSince: null, hold: null });
    expect(await applyHold(db, second)).toBe(1);
    expect(await get("/finance/hold")).toMatchObject({ known: true, missing: [{ number: lost.number, gross: 59_500 }] });
    // War der alte Stand einmal unbekannt, macht ihn eine spätere Liste nicht bekannt. Was die Sicherung selbst noch offen hatte, bleibt.
    expect(await applyHold(db, UNKNOWN)).toBe(1);
    const third = exportList();
    await db.update(s.financeSettings).set({ holdSince: null, hold: null });
    await applyHold(db, third);
    expect(await get("/finance/hold")).toMatchObject({ known: false, missing: [{ number: lost.number }] });
    await post("/finance/hold/confirm", { missing: [lost.number] }, 409);
    await post("/finance/hold/confirm", { missing: [lost.number], nothingMissing: true }, 200);
    // Abgebrochenes Einspielen: Der Vermerk „unbekannt“ gilt auch neben der Liste, die der zweite Versuch aus der halb eingespielten Sicherung zieht.
    await applyHold(db, UNKNOWN + exportList());
    expect(await get("/finance/hold")).toMatchObject({ known: false });
    await post("/finance/hold/confirm", { nothingMissing: true }, 200);
    // Eine alte Datenbank ohne die Finanzen dieses Vereins sagt über fehlende Nummern nichts.
    await applyHold(db, '{"type":"begin"}\n{"type":"end"}');
    expect(await get("/finance/hold")).toMatchObject({ known: false });
    await post("/finance/hold/confirm", { nothingMissing: true }, 200);
  });

  it("Löschungen danach treffen auch hier nur das Adressbuch, der Zahler bleibt gesperrt stehen", async () => {
    const [t] = await db.select().from(s.membershipTypes).limit(1);
    const e = (await admin.post("/address-entries").send({ kind: "person", firstName: "Weg", lastName: "Damit", membership: { typeId: t!.id, validFrom: "2020-01-01" } }).expect(201)).body.id as string;
    const p = (await post("/finance/parties", { entryId: e })).id as string;
    await pay(300, [], { partyId: p });
    const rows = [{ type: "begin" }, { type: "audit", id: randomUUID(), clubId: ids.clubId, actorId: null, at: new Date(), action: "privacy:erase", subject: { op: "address", addressEntryId: e } }, { type: "end" }];
    expect((await applyErasures(db, rows.map((r) => JSON.stringify(r)).join("\n"))).addressEntries).toBe(1);
    const [row] = await db.select().from(s.financeParties).where(and(eq(s.financeParties.id, p)));
    expect(row).toMatchObject({ entryId: null, name: "Weg Damit", blockedAt: expect.any(Date) });
  });
});
