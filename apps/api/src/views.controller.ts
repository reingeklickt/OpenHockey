import { BadRequestException, Controller, Get, Inject, NotFoundException, Param, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { can, localDate, visibleTeamIds } from "@openhockey/shared";
import { invitedPairs, playerTeamIdsAt, schema as s, teamPlayersAt, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { latestBody } from "./body-metrics";
import { clubTimezone, groupTaskEventIds, teamEventsCond } from "./event-access";
import { requireActor, uuidPipe } from "./http";
import { assertModule } from "./module-key";
import { DB } from "./tokens";
import { iceSlotsOf, seesOccupancy } from "./venues.controller";
import { passAssociations, passesOf, passHints } from "./passes";
import { profileSettings } from "./profiles.controller";
import { currentLoans, formerReviewMonths, formerSince, reviewDueOn } from "./former";

/** Kalender: höchstens so viele Termine je Abruf; darüber Hinweis „Bitte Team wählen“. */
export const CALENDAR_LIMIT = 500;
/** Kalender: längster Zeitraum je Abruf (ein Monat plus Ränder der Wochenansicht). */
const CALENDAR_MAX_DAYS = 45;
/** Team-Überblick: Vorschau auf die nächsten Tage. */
const OVERVIEW_DAYS = 14;

type Ms = { playerId: string; teamId: string; validFrom: Date; validTo: Date | null };

/**
 * M9 Teil D: drei reine Lese-Endpunkte für Start, Kalender, Kader und Spielerprofil.
 * Alles innerhalb des eigenen Vereins (actor.clubId); unbekannt, fremd und nicht erlaubt sehen gleich aus (404).
 */
@ApiTags("views")
@Controller()
@UseGuards(AuthGuard)
export class ViewsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Termine im Zeitraum [from, to) aller sichtbaren Teams (optional ein Team), aufsteigend. */
  @Get("events")
  async calendar(@Query("from") from: string, @Query("to") to: string, @Query("team") teamId: string | undefined, @Query("venue") venueId: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const start = new Date(from), end = new Date(to);
    if (!from || !to || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new BadRequestException("Zeitraum ungültig");
    if (end.getTime() - start.getTime() > CALENDAR_MAX_DAYS * 86400_000) throw new BadRequestException(`Zeitraum höchstens ${CALENDAR_MAX_DAYS} Tage`);
    const now = new Date();
    const v = visibleTeamIds(a, now);
    let teams: string[] | "all" = v === "all" ? "all" : [...v];
    if (teamId) {
      const ok = /^[0-9a-f-]{36}$/i.test(teamId) && (v === "all" || v.has(teamId));
      const [t] = ok ? await this.db.select({ clubId: s.teams.clubId }).from(s.teams).where(eq(s.teams.id, teamId)) : [];
      if (!t || t.clubId !== a.clubId) throw new NotFoundException();
      teams = [teamId];
    }
    // M10: Hallenfilter. Der Stab sieht damit die Belegung aller Teams (ohne Teamfilter), alle anderen nur ihre Teams.
    if (venueId) {
      assertModule(a, "venues");
      const ok = /^[0-9a-f-]{36}$/i.test(venueId);
      const [v] = ok ? await this.db.select({ clubId: s.venues.clubId }).from(s.venues).where(eq(s.venues.id, venueId)) : [];
      if (!v || v.clubId !== a.clubId) throw new NotFoundException();
      if (!teamId && seesOccupancy(a)) teams = "all";
    }
    // M12: ohne Teamfilter auch Termine mit einem Dienst einer eigenen Gruppe (wie „Termine“ und Kalender-Abo).
    const groupTasks = teams !== "all" && !teamId ? groupTaskEventIds(a) : null;
    if (teams !== "all" && teams.length === 0 && !groupTasks) return { events: [], truncated: false };
    const rows = await this.db
      .select({ event: s.events, teamName: s.teams.name, venueName: s.venues.name, subgroupName: s.teamSubgroups.name })
      .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .leftJoin(s.venues, eq(s.venues.id, s.events.venueId))
      .leftJoin(s.teamSubgroups, eq(s.teamSubgroups.id, s.events.subgroupId))
      .where(and(
        eq(s.teams.clubId, a.clubId),
        // M14 (D1): über Kind/eigenen Spieler nur Termine, zu denen er eingeladen ist.
        teams === "all" ? undefined : groupTasks
          ? or(teams.length ? teamEventsCond(a, now, teams) : undefined, sql`${s.events.id} in (${groupTasks})`)
          : teamEventsCond(a, now, teams),
        venueId ? eq(s.events.venueId, venueId) : undefined,
        gt(s.events.endsAt, start), lt(s.events.startsAt, end),
      ))
      .orderBy(asc(s.events.startsAt)).limit(CALENDAR_LIMIT + 1);
    const list = rows.slice(0, CALENDAR_LIMIT);
    // Ohne Teambezug kann ein Termin nur über einen Gruppendienst in der Liste sein: dann darf die Person ihn öffnen.
    const visible = (tid: string) => v === "all" || v.has(tid) || !!groupTasks;
    return {
      truncated: rows.length > CALENDAR_LIMIT,
      events: list.map((r) => ({
        id: r.event.id, teamId: r.event.teamId, teamName: r.teamName, type: r.event.type, startsAt: r.event.startsAt, endsAt: r.event.endsAt,
        location: r.event.location, status: r.event.status, venueId: r.event.venueId, venueName: r.venueName,
        // Belegung fremder Teams: nur Team, Art und Zeit, ohne Link auf den Termin.
        visible: visible(r.event.teamId),
        /** 0.9.0: Termin nur für eine Teilgruppe (Name nur, wenn der Termin geöffnet werden darf). */
        subgroupName: visible(r.event.teamId) ? r.subgroupName : null,
        nominatedOnly: visible(r.event.teamId) && r.event.nominatedOnly,
        canEdit: can(a, "event:update", { type: "event", clubId: a.clubId, teamId: r.event.teamId }, now),
      })),
    };
  }

  /**
   * Kader eines Teams für Trainerstab, Admin und Kaderverantwortliche (rsvp:view_names):
   * Spieler mit Beteiligung (Zusagen an vergangenen, nicht abgesagten Terminen des Teams), Ausfall,
   * dazu die Termine der nächsten 14 Tage mit offenen Antworten und freien Dienstplätzen.
   * Kein Geburtsdatum, keine Eltern, kein Konto (D2).
   */
  @Get("teams/:id/overview")
  async overview(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const [team] = await this.db.select().from(s.teams).where(eq(s.teams.id, teamId));
    const now = new Date();
    if (!team || team.clubId !== a.clubId || !can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now)) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const players = (await teamPlayersAt(this.db, teamId, now)).sort((x, y) => x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de"));
    const ids = players.map((p) => p.id);

    const past = await this.db.select({ id: s.events.id, startsAt: s.events.startsAt }).from(s.events)
      .where(and(eq(s.events.teamId, teamId), ne(s.events.status, "cancelled"), lt(s.events.endsAt, now)));
    const horizon = new Date(now.getTime() + OVERVIEW_DAYS * 86400_000);
    const upcoming = await this.db.select().from(s.events)
      .where(and(eq(s.events.teamId, teamId), gte(s.events.endsAt, now), lte(s.events.startsAt, horizon))).orderBy(asc(s.events.startsAt));
    const evIds = [...past.map((e) => e.id), ...upcoming.map((e) => e.id)];

    const msFull = ids.length ? await this.db.select({ playerId: s.teamMemberships.playerId, teamId: s.teamMemberships.teamId, validFrom: s.teamMemberships.validFrom, validTo: s.teamMemberships.validTo,
      kind: s.teamMemberships.kind, eventsScope: s.teamMemberships.eventsScope, position: s.teamMemberships.position })
      .from(s.teamMemberships).where(and(inArray(s.teamMemberships.playerId, ids), eq(s.teamMemberships.teamId, teamId))) : [];
    // M14: Zahlen nur über Termine, zu denen der Spieler eingeladen war bzw. ist (Teilgruppe, Nominierung).
    const invitedSet = await invitedPairs(this.db, evIds, ids);
    const current = (p: string) => msFull.find((m) => m.playerId === p && m.validFrom <= now && (m.validTo === null || m.validTo > now));
    const answers = ids.length && evIds.length ? await this.db.select({ eventId: s.rsvps.eventId, playerId: s.rsvps.playerId, status: s.rsvps.status }).from(s.rsvps)
      .where(and(inArray(s.rsvps.eventId, evIds), inArray(s.rsvps.playerId, ids))) : [];
    const status = (e: string, p: string) => answers.find((r) => r.eventId === e && r.playerId === p)?.status ?? "open";
    const avail = ids.length ? await this.db.select({ playerId: s.availabilityNotices.playerId, until: s.availabilityNotices.untilDate }).from(s.availabilityNotices)
      .where(and(inArray(s.availabilityNotices.playerId, ids), isNull(s.availabilityNotices.clearedAt), gte(s.availabilityNotices.untilDate, localDate(now, tz)))) : [];

    const numbers = ids.length ? await this.db.select({ playerId: s.playerNumbers.playerId, number: s.playerNumbers.number }).from(s.playerNumbers)
      .where(and(eq(s.playerNumbers.teamId, teamId), inArray(s.playerNumbers.playerId, ids))) : [];
    const loans = await currentLoans(this.db, ids, localDate(now, tz));
    // M23: nur wer Spielerpässe dieses Teams sehen darf (nicht jede Gruppe mit Blick auf Zusagen).
    const seesPasses = can(a, "pass:view", { type: "player", clubId: a.clubId, playerId: "", teamIds: [teamId] }, now);
    const passes = seesPasses ? await passHints(this.db, ids, localDate(now, tz)) : new Map<string, never>();
    const upIds = upcoming.map((e) => e.id);
    const subIds = [...new Set(upcoming.map((e) => e.subgroupId).filter((x): x is string => !!x))];
    const subNames = new Map(subIds.length ? (await this.db.select({ id: s.teamSubgroups.id, name: s.teamSubgroups.name }).from(s.teamSubgroups)
      .where(inArray(s.teamSubgroups.id, subIds))).map((x) => [x.id, x.name] as const) : []);
    const slots = upIds.length && a.modules.has("duties") ? (await this.db.execute<{ event_id: string; free: number }>(sql`
      select t.event_id, sum(greatest(t.slots - (select count(*) from ${s.helperSignups} h where h.task_id = t.id), 0))::int as free
      from ${s.helperTasks} t where t.event_id in (${sql.join(upIds.map((i) => sql`${i}`), sql`, `)}) group by t.event_id`)).rows : [];

    // Termine nur für Nominierte, für die schon jemand ausgewählt ist: nach der Einladungsregel zum Termin, nicht nach dem Kader von heute.
    const squadIds = upcoming.filter((e) => e.nominatedOnly).map((e) => e.id);
    const nominees = squadIds.length ? await this.db.selectDistinct({ playerId: s.eventNominations.playerId }).from(s.eventNominations).where(inArray(s.eventNominations.eventId, squadIds)) : [];
    const withNominee = new Set([...await invitedPairs(this.db, squadIds, nominees.map((n) => n.playerId))].map((pair) => pair.split(":")[0]));

    // M10 Teil E: Eiszeiten des Teams (nur gültige oder künftige Blöcke).
    const slotDay = localDate(now, tz);
    const iceSlots = (await iceSlotsOf(this.db, { teamId })).filter((x) => !x.validTo || x.validTo >= slotDay);
    return {
      team: { id: team.id, name: team.name, ageGroup: team.ageGroup },
      iceSlots,
      players: players.map((p) => {
        const mine = past.filter((e) => invitedSet.has(`${e.id}:${p.id}`));
        const m = current(p.id);
        const yes = mine.filter((e) => status(e.id, p.id) === "yes").length;
        return {
          id: p.id, firstName: p.firstName, lastName: p.lastName,
          number: numbers.find((n) => n.playerId === p.id)?.number ?? null,
          // M14: Position im Team geht vor der allgemeinen Position des Spielers.
          position: m?.position ?? p.position, kind: m?.kind ?? "primary", eventsScope: m?.eventsScope ?? "all",
          loan: loans.find((l) => l.playerId === p.id) ?? null,
          pass: passes.get(p.id) ?? null,
          participation: { yes, total: mine.length },
          unavailableUntil: avail.find((x) => x.playerId === p.id)?.until ?? null,
        };
      }),
      upcoming: upcoming.map((e) => {
        const invited = ids.filter((p) => invitedSet.has(`${e.id}:${p}`));
        const count = (st: string) => invited.filter((p) => status(e.id, p) === st).length;
        return {
          id: e.id, type: e.type, startsAt: e.startsAt, endsAt: e.endsAt, location: e.location, status: e.status,
          subgroupName: e.subgroupId ? subNames.get(e.subgroupId) ?? null : null, nominatedOnly: e.nominatedOnly, nobodyNominated: e.nominatedOnly && !withNominee.has(e.id),
          counts: { yes: count("yes"), maybe: count("maybe"), no: count("no"), open: count("open") },
          freeHelperSlots: Number(slots.find((x) => x.event_id === e.id)?.free ?? 0),
        };
      }),
    };
  }

  /**
   * Spielerprofil. Sehen darf, wer player:view hat (Trainerstab der Teams, Admin, Kader, der Spieler selbst, Eltern mit Sicht).
   * Termine nur aus Teams, die die Person sehen darf. Geburtsdatum, Eltern und Konto nur mit player:manage (D2), je Feld auf dem Server.
   */
  @Get("players/:id/profile")
  async profile(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const [p] = await this.db.select().from(s.players).where(eq(s.players.id, id));
    const now = new Date();
    if (!p || p.clubId !== a.clubId || p.anonymizedAt) throw new NotFoundException();
    const teamIds = await playerTeamIdsAt(this.db, id, now);
    const res = { type: "player" as const, clubId: a.clubId, playerId: id, teamIds };
    if (!can(a, "player:view", res, now)) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);

    const teams = teamIds.length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, teamIds)).orderBy(asc(s.teams.name)) : [];
    const ms: Ms[] = await this.db.select({ playerId: s.teamMemberships.playerId, teamId: s.teamMemberships.teamId, validFrom: s.teamMemberships.validFrom, validTo: s.teamMemberships.validTo })
      .from(s.teamMemberships).where(eq(s.teamMemberships.playerId, id));
    const v = visibleTeamIds(a, now);
    const allTeams = [...new Set(ms.map((m) => m.teamId))].filter((t) => v === "all" || v.has(t));
    const evs = async (dir: "next" | "last") => {
      if (allTeams.length === 0) return [];
      const rows = await this.db.select({ event: s.events, teamName: s.teams.name }).from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
        .where(and(inArray(s.events.teamId, allTeams), dir === "next" ? gte(s.events.endsAt, now) : lt(s.events.endsAt, now)))
        .orderBy(dir === "next" ? asc(s.events.startsAt) : desc(s.events.startsAt)).limit(40);
      // M14: nur Termine, zu denen der Spieler eingeladen ist (Teilgruppe, Nominierung), wie „Meine Termine“.
      const inv = await invitedPairs(this.db, rows.map((r) => r.event.id), [id]);
      return rows.filter((r) => inv.has(`${r.event.id}:${id}`)).slice(0, 5);
    };
    const [next, last] = await Promise.all([evs("next"), evs("last")]);
    const evIds = [...next, ...last].map((r) => r.event.id);
    const answers = evIds.length ? await this.db.select({ eventId: s.rsvps.eventId, status: s.rsvps.status }).from(s.rsvps)
      .where(and(inArray(s.rsvps.eventId, evIds), eq(s.rsvps.playerId, id))) : [];
    const shape = (r: { event: typeof s.events.$inferSelect; teamName: string }) => ({
      id: r.event.id, teamName: r.teamName, type: r.event.type, startsAt: r.event.startsAt, endsAt: r.event.endsAt, location: r.event.location,
      status: r.event.status, answer: answers.find((x) => x.eventId === r.event.id)?.status ?? "open",
    });

    // Beteiligung: vergangene, nicht abgesagte Termine der sichtbaren Teams, an denen der Spieler im Team war.
    let participation: { yes: number; total: number } | null = null;
    if (allTeams.length) {
      const past = await this.db.select({ id: s.events.id, teamId: s.events.teamId, startsAt: s.events.startsAt }).from(s.events)
        .where(and(inArray(s.events.teamId, allTeams), ne(s.events.status, "cancelled"), lt(s.events.endsAt, now)));
      const inv = await invitedPairs(this.db, past.map((e) => e.id), [id]);
      const mine = past.filter((e) => inv.has(`${e.id}:${id}`));
      const yes = mine.length ? (await this.db.select({ eventId: s.rsvps.eventId }).from(s.rsvps)
        .where(and(eq(s.rsvps.playerId, id), eq(s.rsvps.status, "yes"), inArray(s.rsvps.eventId, mine.map((e) => e.id))))).length : 0;
      participation = { yes, total: mine.length };
    }

    let unavailableUntil: string | null = null;
    if (can(a, "availability:view", res, now)) {
      const [n] = await this.db.select({ until: s.availabilityNotices.untilDate }).from(s.availabilityNotices)
        .where(and(eq(s.availabilityNotices.playerId, id), isNull(s.availabilityNotices.clearedAt), gte(s.availabilityNotices.untilDate, localDate(now, tz))));
      unavailableUntil = n?.until ?? null;
    }

    let manage: {
      birthDate: string; parents: { name: string; email: string }[]; account: "active" | "invited" | null;
      history: { team: string; season: string; from: Date; to: Date | null }[]; reviewDueOn: string | null;
    } | null = null;
    if (can(a, "player:manage", { type: "club", clubId: a.clubId }, now)) {
      const parents = await this.db.select({ name: s.users.name, email: s.users.email }).from(s.parentPlayerLinks)
        .innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
        .where(and(eq(s.parentPlayerLinks.playerId, id), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))))
        .orderBy(asc(s.users.name));
      let account: "active" | "invited" | null = null;
      if (p.userId) {
        const [acc] = await this.db.select({ id: s.accounts.id }).from(s.accounts).where(and(eq(s.accounts.userId, p.userId), sql`${s.accounts.password} is not null`));
        account = acc ? "active" : "invited";
      }
      // M10: Historie aller Mitgliedschaften (auch Ehemalige), nur für Verwaltung.
      const history = await this.db.select({ team: s.teams.name, season: s.seasons.name, from: s.teamMemberships.validFrom, to: s.teamMemberships.validTo })
        .from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId))
        .where(eq(s.teamMemberships.playerId, id)).orderBy(desc(s.teamMemberships.validFrom));
      const since = (await formerSince(this.db, [id], now, tz)).get(id);
      manage = { birthDate: p.birthDate, parents, account, history, reviewDueOn: reviewDueOn(since, await formerReviewMonths(this.db, a.clubId)) };
    }

    // M10: sportliche Angaben für alle, die das Profil sehen; Größe/Gewicht nur bei eingeschaltetem Vereinsschalter.
    const settings = await profileSettings(this.db, a.clubId);
    const numbers = teamIds.length ? await this.db.select({ teamId: s.playerNumbers.teamId, number: s.playerNumbers.number }).from(s.playerNumbers)
      .where(and(eq(s.playerNumbers.playerId, id), inArray(s.playerNumbers.teamId, teamIds))) : [];
    const canSport = can(a, "profile:sport", res, now);
    const sport = {
      position: p.position, shoots: p.shoots,
      // M16: letzter Wert aus dem Verlauf (Messungen), mit Datum.
      ...(settings.bodyMetricsEnabled ? await latestBody(this.db, a.clubId, id) : { heightCm: null, weightKg: null, heightOn: null, weightOn: null }),
      numbers: teams.map((t) => ({ teamId: t.id, teamName: t.name, number: numbers.find((n) => n.teamId === t.id)?.number ?? null })),
    };
    // M10: Ehemalig seit (letzte Mitgliedschaft beendet) und Leihen (laufend und künftig) für alle Profil-Berechtigten.
    const formerSinceDay = (await formerSince(this.db, [id], now, tz)).get(id) ?? null;
    const loans = await this.db.select({ id: s.playerLoans.id, direction: s.playerLoans.direction, otherClub: s.playerLoans.otherClub, startsOn: s.playerLoans.startsOn, endsOn: s.playerLoans.endsOn, note: s.playerLoans.note })
      .from(s.playerLoans).where(and(eq(s.playerLoans.playerId, id), sql`${s.playerLoans.endsOn} >= ${localDate(now, tz)}`)).orderBy(asc(s.playerLoans.startsOn));
    const canManage = can(a, "player:manage", { type: "club", clubId: a.clubId }, now);
    // Vereinswechsel sehen alle Profil-Berechtigten, die Notiz dazu nur, wer sie pflegt.
    const clubTransfers = (await this.db.select({ id: s.playerClubTransfers.id, direction: s.playerClubTransfers.direction, otherClub: s.playerClubTransfers.otherClub, transferredOn: s.playerClubTransfers.transferredOn, note: s.playerClubTransfers.note })
      .from(s.playerClubTransfers).where(eq(s.playerClubTransfers.playerId, id)).orderBy(asc(s.playerClubTransfers.transferredOn))).map((x) => ({ ...x, note: canManage ? x.note : null }));
    // M23: `null` = darf Pässe nicht sehen. Die Verbände zur Auswahl braucht nur, wer Pässe pflegt.
    const passes = can(a, "pass:view", res, now) ? await passesOf(this.db, id, localDate(now, tz)) : null;
    const associations = canManage ? await passAssociations(this.db, a.clubId) : [];
    const selfFields = !canSport && can(a, "profile:self", res, now) ? settings.selfEditFields.filter((f) => f !== "body" || settings.bodyMetricsEnabled) : [];

    return {
      id: p.id, firstName: p.firstName, lastName: p.lastName, teams, participation, unavailableUntil,
      next: next.map(shape), last: last.map(shape), manage, sport, formerSince: formerSinceDay, loans, clubTransfers, passes, passAssociations: associations, canManage,
      edit: {
        /** Alle sportlichen Angaben und Rückennummern (Trainerstab, Admin, Kader). */
        sport: canSport,
        /** Felder, die Spieler bzw. Eltern selbst pflegen dürfen (leer, wenn `sport` gilt). */
        selfFields,
        bodyMetrics: settings.bodyMetricsEnabled,
      },
      canEditAvailability: can(a, "availability:create", res, now),
    };
  }
}

