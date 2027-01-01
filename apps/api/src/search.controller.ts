import { Controller, Get, Inject, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { can, PARTNER_KINDS, searchQuerySchema, teamsWithAction, visiblePlayerIds, visibleTeamIds, type ActorContext } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { readableWhere } from "./announcement-access";
import { teamEventsCond } from "./event-access";
import { seesMembers } from "./address-book";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor } from "./http";
import { orgGroupVisible } from "./organigramm.controller";
import { partnerKindsNamed } from "./partner-kinds";
import { publicPartners, seesPartners } from "./partners.controller";
import { likePattern, nameMatches } from "./person-list";
import { exerciseScope, mayUseCatalog } from "./training.controller";
import { DB } from "./tokens";

/** Treffer je Bereich. */
export const SEARCH_LIMIT = 8;
/** Termine: ab so vielen Tagen zurück (ältere interessieren in der Suche kaum, die Liste bleibt kurz). */
export const SEARCH_EVENTS_PAST_DAYS = 30;
const TYPE_WORDS: Record<string, "training" | "game" | "tournament"> = { training: "training", spiel: "game", turnier: "tournament" };

const ilike = (col: SQL | unknown, p: string) => sql`lower(${col}) like ${p} escape '\\'`;
const inList = (col: unknown, ids: string[]) => (ids.length ? sql`${col} in (${sql.join(ids.map((x) => sql`${x}`), sql`, `)})` : sql`false`);

/**
 * M12 Teil D: Suche über Teams, Termine, Spieler, Personen und Mitteilungen. Der Rechte-Filter steht in jeder Abfrage
 * selbst (nicht erst danach im Code), so stimmen Grenze und Treffer. Kern-Funktion, kein Modul.
 */
@ApiTags("search")
@Controller()
@UseGuards(AuthGuard)
export class SearchController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("search")
  async search(@Query("q") raw: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const { q } = parse(searchQuerySchema, { q: raw ?? "" });
    const p = likePattern(q);
    const now = new Date();
    const [teams, events, players, people, announcements, exercises, partners, members] = await Promise.all([
      this.teams(a, p, now), this.events(a, q, p, now), this.players(a, q, now), this.people(a, q, p, now), this.announcements(a, p, now), this.exercises(a, p), this.partners(a, q, p, now), this.members(a, q, p),
    ]);
    return { teams, events, players, people, announcements, exercises, partners, members };
  }

  private teamScope(a: ActorContext, now: Date): SQL {
    const v = visibleTeamIds(a, now);
    return v === "all" ? sql`true` : inList(s.teams.id, [...v]);
  }

  /** M14 (D1): Termine wie im Kalender, über Kind/eigenen Spieler nur eingeladene. */
  private eventScope(a: ActorContext, now: Date): SQL {
    const v = visibleTeamIds(a, now);
    return v === "all" ? sql`true` : teamEventsCond(a, now, [...v]);
  }

  private async teams(a: ActorContext, p: string, now: Date) {
    const rows = await this.db.select({ id: s.teams.id, name: s.teams.name, archivedAt: s.teams.archivedAt }).from(s.teams)
      .where(and(eq(s.teams.clubId, a.clubId), this.teamScope(a, now), ilike(s.teams.name, p)))
      .orderBy(sql`${s.teams.archivedAt} is not null`, asc(s.teams.name)).limit(SEARCH_LIMIT);
    return rows.map((t) => ({ id: t.id, name: t.name, archived: !!t.archivedAt && t.archivedAt <= now }));
  }

  private async events(a: ActorContext, q: string, p: string, now: Date) {
    const type = Object.entries(TYPE_WORDS).find(([w]) => w.startsWith(q.toLowerCase()))?.[1];
    const rows = await this.db.select({ id: s.events.id, type: s.events.type, startsAt: s.events.startsAt, location: s.events.location, status: s.events.status, teamName: s.teams.name })
      .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(and(eq(s.teams.clubId, a.clubId), this.eventScope(a, now), gte(s.events.endsAt, new Date(now.getTime() - SEARCH_EVENTS_PAST_DAYS * 86_400_000)),
        or(ilike(s.teams.name, p), ilike(s.events.location, p), ilike(s.events.note, p), type ? eq(s.events.type, type) : undefined)))
      .orderBy(asc(s.events.startsAt)).limit(SEARCH_LIMIT);
    return rows;
  }

  /** Spieler: wer `player:view` für ein Team hat (Trainerstab, Kader, Admin) und die eigenen Kinder bzw. man selbst. Ehemalige nur mit `squad:manage`. */
  private async players(a: ActorContext, q: string, now: Date) {
    const teams = teamsWithAction(a, "player:view");
    const own = [...visiblePlayerIds(a, now)];
    const squad = can(a, "squad:manage", { type: "club", clubId: a.clubId }, now);
    if (teams !== "all" && teams.size === 0 && own.length === 0) return [];
    const current = sql`exists (select 1 from team_memberships tm where tm.player_id = ${s.players.id} and tm.valid_from <= ${now} and (tm.valid_to is null or tm.valid_to > ${now})
      ${teams === "all" ? sql`` : sql`and ${inList(sql`tm.team_id`, [...teams])}`})`;
    const scope = squad ? sql`true` : or(current, inList(s.players.id, own))!;
    const rows = await this.db.select({
      id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName,
      teamName: sql<string | null>`(select string_agg(t.name, ', ' order by t.name) from team_memberships tm join teams t on t.id = tm.team_id
        where tm.player_id = "players"."id" and tm.valid_from <= ${now} and (tm.valid_to is null or tm.valid_to > ${now}))`,
    }).from(s.players)
      .where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt), scope,
        nameMatches(sql`${s.players.firstName} || ' ' || ${s.players.lastName}`, q)))
      .orderBy(asc(s.players.lastName), asc(s.players.firstName)).limit(SEARCH_LIMIT);
    return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`, teamName: r.teamName }));
  }

  /**
   * Personen (Konten): Admins finden alle im Verein (mit E-Mail, wie in der Verwaltung). Alle anderen nur Personen aus
   * „Wer ist wer“, deren Gruppe sie sehen dürfen (Modul Gruppen an), ohne E-Mail.
   */
  private async people(a: ActorContext, q: string, p: string, now: Date) {
    if (can(a, "role:manage", { type: "club", clubId: a.clubId }, now)) {
      const rows = await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users)
        .where(and(sql`${s.users.id} in (select user_id from club_people where club_id = ${a.clubId})`, or(nameMatches(s.users.name, q), ilike(s.users.email, p))))
        .orderBy(asc(s.users.name)).limit(SEARCH_LIMIT);
      return rows.map((r) => ({ userId: r.id, name: r.name, detail: r.email, href: `/admin?q=${encodeURIComponent(r.email)}` }));
    }
    if (!a.modules.has("groups") || !can(a, "org:view", { type: "club", clubId: a.clubId }, now)) return [];
    const teamsSeen = visibleTeamIds(a, now);
    const groups = await this.db.select({ g: s.groups, archivedAt: s.teams.archivedAt, teamName: s.teams.name }).from(s.groups)
      .leftJoin(s.teams, eq(s.teams.id, s.groups.teamId)).where(eq(s.groups.clubId, a.clubId));
    const visible = groups.filter(({ g, archivedAt }) => orgGroupVisible(a, g, archivedAt, teamsSeen, false, now));
    if (!visible.length) return [];
    const rows = await this.db.select({ userId: s.users.id, name: s.users.name, groupId: s.groupMembers.groupId, fn: s.groupFunctions.name })
      .from(s.groupMembers).innerJoin(s.users, eq(s.users.id, s.groupMembers.userId))
      .leftJoin(s.groupFunctions, eq(s.groupFunctions.id, s.groupMembers.functionId))
      .where(and(inArray(s.groupMembers.groupId, visible.map((x) => x.g.id)), lte(s.groupMembers.validFrom, now),
        or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now)), nameMatches(s.users.name, q)))
      .orderBy(asc(s.users.name)).limit(SEARCH_LIMIT * 3);
    const byUser = new Map<string, { userId: string; name: string; detail: string; href: string }>();
    for (const r of rows) {
      const g = visible.find((x) => x.g.id === r.groupId)!;
      const label = [g.teamName ? `${g.teamName}: ${g.g.name}` : g.g.name, r.fn].filter(Boolean).join(", ");
      const e = byUser.get(r.userId);
      if (e) e.detail = `${e.detail}; ${label}`; else byUser.set(r.userId, { userId: r.userId, name: r.name, detail: label, href: "/verein" });
    }
    return [...byUser.values()].slice(0, SEARCH_LIMIT);
  }

  /** M13: Übungen aus dem Katalog (Titel oder Schlagwort), nur für wer Training plant und nur sichtbare. */
  private async exercises(a: ActorContext, p: string) {
    if (!a.modules.has("training") || !mayUseCatalog(a)) return [];
    const rows = await this.db.select({ id: s.exercises.id, title: s.exercises.title, tags: s.exercises.tags }).from(s.exercises)
      .where(and(exerciseScope(a), isNull(s.exercises.archivedAt),
        or(ilike(s.exercises.title, p), sql`exists (select 1 from unnest(${s.exercises.tags}) tg where tg like ${p} escape '\\')`)))
      .orderBy(asc(s.exercises.title)).limit(SEARCH_LIMIT);
    return rows.map((r) => ({ id: r.id, title: r.title, tags: r.tags }));
  }

  /**
   * M22: Partner nach Name, Art (wie angezeigt) oder Ansprechperson. Mit Partner-Rechten alle (auch beendete), sonst nur, was „Wer ist wer“ zeigt.
   */
  private async partners(a: ActorContext, q: string, p: string, now: Date) {
    const kinds = partnerKindsNamed(q);
    if (seesPartners(a)) {
      const rows = await this.db.select({ id: s.partners.id, name: s.partners.name, kind: s.partners.kind }).from(s.partners)
        .where(and(eq(s.partners.clubId, a.clubId), or(ilike(s.partners.name, p), inArray(s.partners.kind, kinds), and(notInArray(s.partners.kind, [...PARTNER_KINDS]), ilike(s.partners.kind, p)),
          sql`exists (select 1 from partner_contacts pc where pc.partner_id = "partners"."id" and ${nameMatches(sql`pc.name`, q)})`)))
        .orderBy(asc(s.partners.name)).limit(SEARCH_LIMIT);
      return rows.map((r) => ({ ...r, href: `/partner/${r.id}` }));
    }
    if (!a.modules.has("groups") || !can(a, "org:view", { type: "club", clubId: a.clubId }, now)) return [];
    const needle = q.trim().toLowerCase();
    const named: readonly string[] = kinds, known: readonly string[] = PARTNER_KINDS;
    return (await publicPartners(this.db, a, now))
      .filter((x) => named.includes(x.kind) || [x.name, known.includes(x.kind) ? "" : x.kind, ...x.contacts.map((c) => c.name)].some((v) => v.toLowerCase().includes(needle)))
      .slice(0, SEARCH_LIMIT).map((x) => ({ id: x.id, name: x.name, kind: x.kind, href: "/verein" }));
  }

  /** M27: Adressbuch nach Name oder Mitgliedsnummer, mit demselben Recht wie die Liste. */
  private async members(a: ActorContext, q: string, p: string) {
    if (!seesMembers(a)) return [];
    const { addressEntries: e, addressEntryPeople: v } = s;
    return this.db.select({ id: e.id, name: v.name, city: e.city }).from(e).innerJoin(v, eq(v.id, e.id))
      .where(and(eq(e.clubId, a.clubId), or(nameMatches(v.name, q), ilike(e.memberNumber, p)))).orderBy(asc(v.sortName)).limit(SEARCH_LIMIT);
  }

  private async announcements(a: ActorContext, p: string, now: Date) {
    if (!a.modules.has("announcements")) return [];
    return this.db.select({ id: s.announcements.id, title: s.announcements.title, createdAt: s.announcements.createdAt }).from(s.announcements)
      .where(and(readableWhere(a, now), or(ilike(s.announcements.title, p), ilike(s.announcements.body, p))))
      .orderBy(desc(s.announcements.createdAt)).limit(SEARCH_LIMIT);
  }
}
