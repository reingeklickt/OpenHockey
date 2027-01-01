import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import {
  APPLICATION_DECLINED_DAYS, APPLICATION_OPEN_DAYS, APPLICATION_REMIND_DAYS, applicationAcceptSchema, applicationHints, applicationPeople, applicationSettingsSchema, can, isMinorOn, localDate, plainName, slugOf,
  type ActorContext, type ApplicationData,
} from "@openhockey/shared";
import { enqueueApplicationMail, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { managesMembers } from "./address-book";
import { addGuardian, assertPlayer, dbError, entryRow, insertArea, insertMembership, joinFamily, mayPlayers } from "./address-write";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { CONFIG, DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
type Person = ReturnType<typeof applicationPeople>[number];
const DAY = 86_400_000;
const a = s.memberApplications, c = s.applicationConfirmations, e = s.addressEntries, v = s.addressEntryPeople, ms = s.memberSettings, mt = s.membershipTypes, texts = s.applicationTexts;
const maySettings = (x: ActorContext) => can(x, "club:settings", { type: "club", clubId: x.clubId }, new Date());

interface Known { firstName: string; lastName: string; birthDate: string | null; email: string | null }
/** Vielleicht dieselbe Person: gleicher Name ohne Widerspruch beim Geburtsdatum oder gleiche E-Mail und ähnlicher Vorname (wie bei doppelten Einträgen). */
function maybeSame(p: Person, x: Known): boolean {
  if (p.birthDate && x.birthDate && p.birthDate !== x.birthDate) return false;
  const first = plainName(p.firstName), other = plainName(x.firstName);
  return (first === other && plainName(p.lastName) === plainName(x.lastName)) || (!!p.email && p.email === x.email?.toLowerCase() && first.slice(0, 3) === other.slice(0, 3));
}

/** M27 Teil D, Seite der Geschäftsstelle: Aufnahmeanträge entscheiden (`member:manage`) und das Formular einrichten (`club:settings`). */
@ApiTags("members")
@Controller("membership-applications")
@UseGuards(AuthGuard)
@RequiresModule("member_applications")
export class MemberApplicationsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private actor(req: Request, may: (x: ActorContext) => boolean) {
    const x = requireActor(req);
    if (!may(x)) throw new ForbiddenException();
    return x;
  }

  // ---------- Formular einrichten ----------

  @Get("settings")
  async settings(@Req() req: Request) {
    const x = this.actor(req, maySettings);
    const [[set], [text], types, [club]] = await Promise.all([
      this.db.select({ slug: ms.applicationSlug, published: ms.applicationPublished }).from(ms).where(eq(ms.clubId, x.clubId)),
      this.db.select().from(texts).where(eq(texts.clubId, x.clubId)).orderBy(desc(texts.version)).limit(1),
      this.db.select({ id: mt.id, name: mt.name, offered: mt.inApplication }).from(mt).where(and(eq(mt.clubId, x.clubId), isNull(mt.archivedAt))).orderBy(asc(mt.sort), asc(mt.name)),
      this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, x.clubId)),
    ]);
    return {
      slug: set?.slug ?? null, suggested: slugOf(club!.name), published: set?.published ?? false, url: set?.slug ? `${this.cfg.WEB_URL}/aufnahme/${set.slug}` : null,
      statutes: text?.statutes ?? "", privacy: text?.privacy ?? "", version: text?.version ?? 0, types, canPublish: !!this.cfg.TRUSTED_PROXIES,
    };
  }

  @Put("settings")
  async saveSettings(@Body() body: unknown, @Req() req: Request) {
    const x = this.actor(req, maySettings);
    const input = parse(applicationSettingsSchema, body);
    // Ohne diese Angabe zählten alle Anfragen als eine Adresse; die Grenze gegen Missbrauch wirkte nicht (F8).
    if (input.published && !this.cfg.TRUSTED_PROXIES) throw new ConflictException("Auf dem Server fehlt TRUSTED_PROXIES. Erst damit lässt sich das Formular veröffentlichen, siehe docs/Betrieb.md.");
    return writeWithAudit(this.db, x, "club:settings", { op: "member-settings", form: input.published ? "published" : "offline" }, async (tx) => {
      const set = { applicationSlug: input.slug, applicationPublished: input.published };
      await tx.insert(ms).values({ clubId: x.clubId, ...set }).onConflictDoUpdate({ target: ms.clubId, set }).catch((err) => {
        if (pgCode(err) === "23505") throw new ConflictException("Diese Adresse ist vergeben. Bitte eine andere wählen.");
        throw err;
      });
      const types = await tx.select({ id: mt.id }).from(mt).where(and(eq(mt.clubId, x.clubId), isNull(mt.archivedAt), inArray(mt.id, input.typeIds)));
      if (types.length !== new Set(input.typeIds).size) throw new NotFoundException();
      await tx.update(mt).set({ inApplication: sql`${mt.id} in ${input.typeIds}` }).where(eq(mt.clubId, x.clubId));
      const [old] = await tx.select().from(texts).where(eq(texts.clubId, x.clubId)).orderBy(desc(texts.version)).limit(1);
      if (old?.statutes !== input.statutes || old.privacy !== input.privacy) await tx.insert(texts).values({ clubId: x.clubId, version: (old?.version ?? 0) + 1, statutes: input.statutes, privacy: input.privacy });
      return { ok: true };
    });
  }

  // ---------- Anträge ----------

  /** Bestätigte Anträge, älteste zuerst, mit möglichen Treffern im Adressbuch und im Kader; dazu abgelehnte bis zu ihrer Löschung. */
  @Get()
  async list(@Req() req: Request) {
    const x = this.actor(req, managesMembers);
    const tz = await clubTimezone(this.db, x.clubId), today = localDate(new Date(), tz), players = mayPlayers(x);
    const rows = await this.db.select().from(a).where(and(eq(a.clubId, x.clubId), inArray(a.status, ["open", "declined"]))).orderBy(sql`${a.status} <> 'open'`, asc(a.completedAt)).limit(200);
    const [pending] = await this.db.select({ n: count() }).from(a).where(and(eq(a.clubId, x.clubId), eq(a.status, "unconfirmed"), gt(a.expiresAt, new Date())));
    const open = rows.filter((r) => r.status === "open");
    const [types, areas, confirmed, entries, squad] = await Promise.all([
      this.db.select({ id: mt.id, name: mt.name, archivedAt: mt.archivedAt }).from(mt).where(eq(mt.clubId, x.clubId)).orderBy(asc(mt.sort), asc(mt.name)),
      this.db.select({ id: s.areas.id, name: s.areas.name }).from(s.areas).where(and(eq(s.areas.clubId, x.clubId), isNull(s.areas.archivedAt))),
      open.length ? this.db.select({ applicationId: c.applicationId, name: c.name, guardian: c.guardian, at: c.confirmedAt }).from(c).where(inArray(c.applicationId, open.map((r) => r.id))).orderBy(asc(c.position)) : [],
      open.length ? this.db.select({
        id: e.id, name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, email: e.email, street: e.street, postalCode: e.postalCode, city: e.city, playerLinked: sql<boolean>`${e.playerId} is not null`,
        membership: sql<"running" | "ended" | null>`(select case when bool_or(m.valid_to is null or m.valid_to >= ${today}) then 'running' when count(*) > 0 then 'ended' end from club_memberships m where m.entry_id = ${e.id})`,
        memberUntil: sql<string | null>`(select case when not bool_or(m.valid_to is null) then max(m.valid_to)::text end from club_memberships m where m.entry_id = ${e.id})`,
        guardians: sql<string[]>`array(select g.name from entry_guardians l join address_entry_people g on g.id = l.guardian_entry_id where l.child_entry_id = ${e.id} order by g.name)`,
      }).from(e).innerJoin(v, eq(v.id, e.id)).where(and(eq(e.clubId, x.clubId), eq(e.kind, "person"))) : [],
      open.length && players ? this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate }).from(s.players)
        .where(and(eq(s.players.clubId, x.clubId), isNull(s.players.anonymizedAt), sql`not exists (select 1 from address_entries l where l.player_id = players.id)`)) : [],
    ]);
    return {
      today, pending: pending!.n, types: types.filter((t) => !t.archivedAt).map(({ id, name }) => ({ id, name })),
      open: open.map((r) => {
        const d = r.data!, day = localDate(r.createdAt, tz);
        return {
          id: r.id, createdAt: r.createdAt, completedAt: r.completedAt, waiting: Date.now() - +r.completedAt! > APPLICATION_REMIND_DAYS * DAY, deletesAt: new Date(+r.completedAt! + APPLICATION_OPEN_DAYS * DAY),
          street: d.street, postalCode: d.postalCode, city: d.city, country: d.country, startsOn: d.startsOn, hints: applicationHints(d, day), textVersion: r.textVersion,
          confirmations: confirmed.filter((y) => y.applicationId === r.id).map(({ applicationId: _, ...y }) => y),
          people: applicationPeople(d).map((p, i) => {
            const wish = d.persons[i], type = wish && types.find((t) => t.id === wish.typeId);
            return {
              ...p, name: `${p.firstName} ${p.lastName}`, minor: !!p.birthDate && isMinorOn(p.birthDate, today), guardian: p.role === "guardian" || d.guardians.some((g) => "person" in g && g.person === i),
              typeId: type && !type.archivedAt ? type.id : null, type: type?.name ?? null, areas: wish ? areas.filter((y) => wish.areaIds.includes(y.id)).map((y) => y.name) : [],
              entries: entries.filter((y) => maybeSame(p, y as Known)).slice(0, 5).map(({ firstName: _, lastName: __, ...y }) => y),
              players: p.role === "guardian" ? [] : squad.filter((y) => maybeSame(p, { ...y, email: null })).slice(0, 5).map((y) => ({ id: y.id, name: `${y.firstName} ${y.lastName}`, birthDate: y.birthDate })),
            };
          }),
        };
      }),
      declined: rows.filter((r) => r.status === "declined").map((r) => ({ id: r.id, names: r.data!.persons.map((p) => `${p.firstName} ${p.lastName}`), decidedAt: r.decidedAt, deletesAt: new Date(+r.decidedAt! + APPLICATION_DECLINED_DAYS * DAY) })),
    };
  }

  /** Gesperrt gelesen: Von zwei Entscheidungen zugleich gewinnt die erste. */
  private async openApplication(tx: Tx, x: ActorContext, id: string) {
    const [row] = await tx.select().from(a).where(and(eq(a.id, id), eq(a.clubId, x.clubId))).for("update");
    if (!row || row.status === "unconfirmed") throw new NotFoundException();
    if (row.status !== "open") throw new ConflictException("Über diesen Antrag wurde schon entschieden.");
    return row as typeof row & { data: ApplicationData };
  }

  /**
   * Annehmen: Einträge, Familie, Sorgeberechtigte und Mitgliedschaften in einer Transaktion. Bei einem vorhandenen Eintrag werden nur leere Angaben
   * ergänzt, denn die Bestätigung beweist ein Postfach, keine Identität. Danach bleibt vom Antrag nur der Nachweis am Eintrag.
   */
  @Post(":id/accept")
  @HttpCode(200)
  async accept(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const x = this.actor(req, managesMembers);
    const input = parse(applicationAcceptSchema, body);
    const tz = await clubTimezone(this.db, x.clubId), today = localDate(new Date(), tz);
    const subject: Record<string, unknown> = { op: "application:accept", applicationId: id };
    return writeWithAudit(this.db, x, "member:manage", subject, async (tx) => {
      const app = await this.openApplication(tx, x, id), d = app.data, day = localDate(app.createdAt, tz);
      if (applicationHints(d, day).length && !input.checked) throw invalidInput("Bitte die Prüfhinweise ansehen und mit „geprüft“ bestätigen");
      const people = applicationPeople(d);
      if (input.people.length !== people.length) throw invalidInput("Bitte für jede Person im Antrag entscheiden");
      const chosen = input.people.flatMap((p) => p.entryId ?? p.playerId ?? []);
      if (new Set(chosen).size < chosen.length) throw invalidInput("Zwei Personen im Antrag können nicht derselbe Eintrag sein");
      // Immer in derselben Reihenfolge sperren, sonst warten zwei gleichzeitige Läufe aufeinander.
      for (const entryId of input.people.flatMap((p) => p.entryId ?? []).sort()) await entryRow(tx, x, entryId, true);

      const kids = d.persons.flatMap((p, i) => (isMinorOn(p.birthDate, today) ? [i] : []));
      const ids: (string | null)[] = [];
      for (const [i, p] of people.entries()) {
        // Inzwischen alle volljährig: Eine nur sorgeberechtigte Person hätte keinen Zweck mehr im Adressbuch.
        if (p.role === "guardian" && !kids.length) { ids.push(null); continue; }
        ids.push(await this.writePerson(tx, x, p, d, input.people[i]!));
      }
      const areas = new Set((await tx.select({ id: s.areas.id }).from(s.areas).where(and(eq(s.areas.clubId, x.clubId), isNull(s.areas.archivedAt)))).map((r) => r.id));
      for (const [i, p] of d.persons.entries()) {
        const entryId = ids[i]!, m = s.clubMemberships;
        const [has] = await tx.select({ until: m.validTo }).from(m).where(and(eq(m.entryId, entryId), or(isNull(m.validTo), sql`${m.validTo} >= ${input.startsOn}`))).orderBy(sql`${m.validTo} desc nulls first`).limit(1);
        // Wer schon unbefristet Mitglied ist (auch als 31.12.9999 eingetragen), bekommt keine zweite Mitgliedschaft; ein Wechsel der Art läuft über den Eintrag.
        if (has && (!has.until || has.until >= "9999-12-31")) continue;
        // Ausgetreten, aber noch nicht draußen: Die neue Mitgliedschaft schließt am Tag nach dem letzten an, sonst endete sie trotz Zusage.
        const validFrom = has ? new Date(Date.parse(has.until!) + DAY).toISOString().slice(0, 10) : input.startsOn;
        await insertMembership(tx, x, entryId, { typeId: input.people[i]!.typeId ?? p.typeId, validFrom });
        const ma = s.membershipAreas;
        const running = new Set((await tx.select({ id: ma.areaId }).from(ma).where(and(eq(ma.entryId, entryId), or(isNull(ma.validTo), sql`${ma.validTo} >= ${validFrom}`)))).map((r) => r.id));
        for (const areaId of p.areaIds) if (areas.has(areaId) && !running.has(areaId)) await insertArea(tx, x, entryId, { areaId, validFrom });
      }
      await this.family(tx, x, people.flatMap((p, i) => (p.sameAddress && ids[i] ? [ids[i]] : [])));
      const guardians = d.guardians.map((g, i) => ("person" in g ? g.person : d.persons.length + d.guardians.slice(0, i).filter((y) => !("person" in y)).length));
      // Wer sorgeberechtigt wird, darf für das Kind handeln. Bei einem Kind, das der Verein schon kennt, reicht die Angabe im Antrag dafür nicht, jemand muss hinsehen.
      for (const k of kids) {
        const choice = input.people[k]!, known = new Set((await tx.select({ id: s.entryGuardians.guardianEntryId }).from(s.entryGuardians).where(eq(s.entryGuardians.childEntryId, ids[k]!))).map((r) => r.id));
        if (!input.checked && (choice.entryId || choice.playerId) && guardians.some((g) => !known.has(ids[g]!))) throw invalidInput("Das Kind gibt es schon im Verein. Bitte prüfen, ob die Sorgeberechtigten im Antrag stimmen, und mit „geprüft“ bestätigen");
        for (const g of guardians) await addGuardian(tx, x, ids[k]!, ids[g]!, today);
      }

      const confirmed = await tx.select().from(c).where(eq(c.applicationId, id)).orderBy(asc(c.position));
      await tx.insert(s.entryApplications).values(d.persons.map((p, i) => ({
        clubId: x.clubId, entryId: ids[i]!, appliedAt: app.createdAt, textVersion: app.textVersion,
        confirmations: confirmed.filter((y) => (isMinorOn(p.birthDate, day) ? y.guardian : y.self && y.email === p.email && y.name === `${p.firstName} ${p.lastName}`)).map((y) => ({ name: y.name, guardian: isMinorOn(p.birthDate, day), at: y.confirmedAt!.toISOString() })),
      })));
      const done = ids.filter((y) => y !== null);
      Object.assign(subject, { count: done.length, addressEntryIds: done });
      await tx.update(a).set({ status: "accepted", data: null, decidedBy: x.userId, decidedAt: new Date() }).where(eq(a.id, id));
      await this.finish(tx, x, id);
      return { entryIds: done };
    });
  }

  /** Neuer Eintrag, Eintrag zu einem Athleten im Kader oder ein vorhandener, bei dem nur Leeres ergänzt wird. */
  private async writePerson(tx: Tx, x: ActorContext, p: Person, d: ApplicationData, choice: { entryId?: string; playerId?: string }): Promise<string> {
    const address = p.sameAddress ? { street: d.street, postalCode: d.postalCode, city: d.city, country: d.country } : {};
    if (choice.entryId) {
      const old = await entryRow(tx, x, choice.entryId);
      if (old.kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
      await tx.update(e).set({
        ...(old.street || old.postalCode || old.city ? {} : address), email: old.email ?? p.email, phone: old.phone ?? p.phone, gender: old.gender ?? p.gender,
        ...(old.playerId ? {} : { birthDate: old.birthDate ?? p.birthDate }), updatedAt: new Date(), updatedBySelf: false,
      }).where(eq(e.id, old.id)).catch((err) => dbError(err));
      return old.id;
    }
    if (choice.playerId) {
      if (p.role === "guardian") throw invalidInput("Nur eine Person, die Mitglied wird, lässt sich mit einem Athleten verknüpfen");
      await assertPlayer(tx, x, choice.playerId);
    }
    const names = choice.playerId ? { playerId: choice.playerId } : { firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate };
    const [row] = await tx.insert(e).values({ clubId: x.clubId, kind: "person", ...names, ...address, gender: p.gender, email: p.email, phone: p.phone }).returning({ id: e.id }).catch((err) => dbError(err));
    return row!.id;
  }

  /** Wer zusammen wohnt, kommt in eine Familie. Gibt es schon eine, kommen die Neuen dazu; niemand wechselt dabei die Familie. */
  private async family(tx: Tx, x: ActorContext, ids: string[]) {
    if (ids.length < 2) return;
    const rows = await tx.select({ id: e.id, familyId: e.familyId }).from(e).where(and(eq(e.clubId, x.clubId), inArray(e.id, ids)));
    const anchor = ids.find((id) => rows.find((r) => r.id === id)!.familyId) ?? ids[0]!;
    for (const r of rows) if (r.id !== anchor && !r.familyId) await joinFamily(tx, x, r.id, anchor);
  }

  /** Nur die Person, die den Antrag gestellt hat, bekommt die Entscheidung; die Adressen der übrigen braucht niemand mehr. */
  private async finish(tx: Tx, x: ActorContext, id: string) {
    await tx.delete(c).where(and(eq(c.applicationId, id), gt(c.position, 0)));
    const first = await tx.update(c).set({ tokenHash: null }).where(eq(c.applicationId, id)).returning({ id: c.id });
    await enqueueApplicationMail(tx, x.clubId, first.map((y) => y.id), "application_decided");
  }

  /** Ablehnen ohne Begründung in der E-Mail. Die Angaben bleiben 90 Tage für Rückfragen. */
  @Post(":id/decline")
  @HttpCode(200)
  async decline(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const x = this.actor(req, managesMembers);
    return writeWithAudit(this.db, x, "member:manage", { op: "application:decline", applicationId: id }, async (tx) => {
      await this.openApplication(tx, x, id);
      await tx.update(a).set({ status: "declined", decidedBy: x.userId, decidedAt: new Date() }).where(eq(a.id, id));
      await this.finish(tx, x, id);
      return { ok: true };
    });
  }

  /** Abgelehnten Antrag vor Ablauf der Frist löschen, etwa auf Wunsch der Person (Art. 17 DSGVO). */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const x = this.actor(req, managesMembers);
    await writeWithAudit(this.db, x, "member:manage", { op: "application:delete", applicationId: id }, async (tx) => {
      const gone = await tx.delete(a).where(and(eq(a.id, id), eq(a.clubId, x.clubId), eq(a.status, "declined"))).returning({ id: a.id });
      if (!gone.length) throw new NotFoundException();
    });
  }
}
