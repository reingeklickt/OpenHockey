import { and, eq, inArray, sql } from "drizzle-orm";
import {
  ageOn, clubTransferSchema, exerciseSchema, helperTaskSchema, iceSlotSchema, licensesSchema, localDate, passSchema, PLAYER_ACCOUNT_MIN_AGE, planSchema, seasonSchema, teamSchema, testValueProblem, utcToLocal, venueSchema,
  type License, type MembershipKind, type PlayerPosition, type StaffRole, type VenueKind,
} from "@openhockey/shared";
import { addStaffEntry, personInClub, releasePlayersFromTeam, schema as s, seedMetricTemplate, type Tx } from "@openhockey/db";
import { z } from "zod";
import { DEFAULT_GAME_MINUTES } from "../adapters/game-data";
import { addLicenses, invitePerson, mergeLicenses, type Grants } from "../admin.controller";
import { parseDecimal } from "../csv-import";
import { parse } from "../http";
import { findPass, holdPlayer } from "../passes";
import { exerciseScope } from "../training.controller";
import { dotted, nameKey, nextDay, pickPlayer, RowError, sameName, type ImportContext, type ImportKind, type ImportRow, type Team } from "./framework";
import { SAMPLES } from "./samples";

const email = z.string().trim().toLowerCase().email().max(200);
const YES = { ja: true, nein: false } as const;
const insertAll = async (rows: unknown[], insert: (part: never[]) => Promise<unknown>) => {
  for (let i = 0; i < rows.length; i += 500) await insert(rows.slice(i, i + 500) as never[]);
};
const cleanEmail = (row: ImportRow, column: string) => {
  const r = email.safeParse(row.get(column));
  if (!r.success) throw new RowError(`Spalte ${column}: ungültige E-Mail`);
  return r.data;
};
/** Doppelte Zeilen einer Datei erkennen. */
const once = () => {
  const seen = new Map<string, number>();
  return (row: ImportRow, key: string) => {
    if (seen.has(key)) throw new RowError(`Doppelt in der Datei (wie Zeile ${seen.get(key)})`);
    seen.set(key, row.line);
  };
};
/** Ist die Person schon Elternteil des Spielers oder dafür eingeladen? Eine beendete Verknüpfung zählt mit, der Import belebt sie nicht wieder. */
const isParentOrInvited = async (ctx: ImportContext, tx: Tx, userId: string, playerId: string) => {
  const linked = await tx.select({ id: s.parentPlayerLinks.id }).from(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.parentPlayerLinks.playerId, playerId)));
  const invited = await tx.select({ grants: s.clubInvitations.grants }).from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, ctx.actor.clubId), eq(s.clubInvitations.userId, userId)));
  return linked.length > 0 || invited.some((i) => (i.grants as Grants).parentOfPlayerIds.includes(playerId));
};
const findUser = async (tx: Tx, mail: string) => (await tx.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${mail}`))[0];

// ---------- Saisons, Teams, Hallen ----------

const teams: ImportKind = {
  id: "teams", sample: SAMPLES.teams, action: "season:manage",
  columns: [{ key: "saison", required: true }, { key: "saison_beginn" }, { key: "saison_ende" }, { key: "wechselfrist_von" }, { key: "wechselfrist_bis" }, { key: "team" }, { key: "altersklasse" }, { key: "abteilung" }],
  async run(ctx, rows) {
    const { clubId } = ctx.actor;
    const areas = await ctx.tx.select().from(s.areas).where(eq(s.areas.clubId, clubId));
    await ctx.each(rows, async (row, tx) => {
      let changed = false;
      const name = ctx.needText(row, "saison", 60);
      const window = { transferFrom: ctx.day(row, "wechselfrist_von"), transferTo: ctx.day(row, "wechselfrist_bis") };
      if (!window.transferFrom !== !window.transferTo || (window.transferFrom && window.transferFrom > window.transferTo!)) throw new RowError("Wechselfrist: beide Tage angeben, der erste nicht nach dem zweiten");
      let season = ctx.seasons.find((x) => sameName(x.name, name));
      if (!season) {
        const v = parse(seasonSchema, { name, startDate: ctx.needDay(row, "saison_beginn"), endDate: ctx.needDay(row, "saison_ende") });
        season = (await tx.insert(s.seasons).values({ clubId, name: v.name, startDate: v.startDate, endDate: v.endDate, ...window }).returning())[0]!;
        ctx.seasons.push(season);
        changed = true;
      } else if (window.transferFrom && (window.transferFrom !== season.transferFrom || window.transferTo !== season.transferTo)) {
        await tx.update(s.seasons).set(window).where(eq(s.seasons.id, season.id));
        Object.assign(season, window);
        if (!row.get("team")) return "updated";
        changed = true;
      }
      const teamName = ctx.text(row, "team", 60);
      if (!teamName) return changed ? "new" : "exists";
      if (ctx.teams.some((t) => t.seasonId === season.id && sameName(t.name, teamName))) return changed ? "updated" : "exists";
      const areaName = ctx.text(row, "abteilung", 60);
      let area = areaName ? areas.find((x) => sameName(x.name, areaName)) : undefined;
      if (areaName && !area) {
        area = (await tx.insert(s.areas).values({ clubId, name: areaName, sort: areas.length + 1 }).returning())[0]!;
        areas.push(area);
      }
      const v = parse(teamSchema, { seasonId: season.id, name: teamName, ageGroup: ctx.text(row, "altersklasse", 20) || teamName.slice(0, 20), areaId: area?.id });
      // Teams einer abgelaufenen Saison sind wie nach dem Saisonwechsel archiviert.
      const over = season.endDate < localDate(ctx.now, ctx.tz);
      const [team] = await tx.insert(s.teams).values({ clubId, seasonId: season.id, name: v.name, ageGroup: v.ageGroup, areaId: v.areaId ?? null, archivedAt: over ? ctx.at(nextDay(season.endDate), "00:00") : null }).returning();
      ctx.teams.push({ ...team!, season });
      return "new";
    });
  },
};

const VENUE_KIND: Readonly<Record<string, VenueKind>> = { eis: "ice", eishalle: "ice", halle: "hall", sporthalle: "hall", sonstige: "other" };
const venues: ImportKind = {
  id: "venues", sample: SAMPLES.venues, action: "venue:manage",
  columns: [{ key: "halle", required: true }, { key: "art" }, { key: "adresse" }],
  async run(ctx, rows) {
    await ctx.each(rows, async (row, tx) => {
      const v = parse(venueSchema, { name: ctx.needText(row, "halle", 100), kind: ctx.choice(row, "art", VENUE_KIND), address: ctx.text(row, "adresse", 200) || null });
      if (ctx.venue(v.name)) return "exists";
      ctx.venues.push((await tx.insert(s.venues).values({ clubId: ctx.actor.clubId, ...v }).returning())[0]!);
      return "new";
    });
  },
};

const WEEKDAY: Readonly<Record<string, number>> = Object.fromEntries(["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"].flatMap((d, i) => [[d, i + 1], [d.slice(0, 2), i + 1], [String(i + 1), i + 1]]));
const iceTimes: ImportKind = {
  id: "ice-times", sample: SAMPLES["ice-times"], action: "venue:manage",
  columns: [{ key: "halle", required: true }, { key: "team", required: true }, { key: "saison" }, { key: "wochentag", required: true }, { key: "beginn", required: true }, { key: "ende", required: true }, { key: "gueltig_ab" }, { key: "gueltig_bis" }, { key: "hinweis" }],
  async run(ctx, rows) {
    const existing = ctx.venues.length ? await ctx.tx.select().from(s.iceSlots).where(inArray(s.iceSlots.venueId, ctx.venues.map((v) => v.id))) : [];
    const key = (x: { venueId: string; teamId: string; weekday: number; startsAt: string; validFrom: string }) => `${x.venueId}|${x.teamId}|${x.weekday}|${x.startsAt.slice(0, 5)}|${x.validFrom}`;
    const have = new Set(existing.map(key));
    await ctx.each(rows, async (row, tx) => {
      const venue = needVenue(ctx, ctx.needText(row, "halle", 100));
      const team = ctx.team(row);
      const v = parse(iceSlotSchema, {
        teamId: team.id, weekday: ctx.choice(row, "wochentag", WEEKDAY), startsAt: ctx.time(row, "beginn"), endsAt: ctx.time(row, "ende"),
        validFrom: ctx.day(row, "gueltig_ab") ?? team.season.startDate, validTo: ctx.day(row, "gueltig_bis") ?? team.season.endDate, note: ctx.text(row, "hinweis", 200) || null,
      });
      const slot = { venueId: venue.id, ...v };
      if (have.has(key(slot))) return "exists";
      have.add(key(slot));
      await tx.insert(s.iceSlots).values(slot);
      return "new";
    });
  },
};
function needVenue(ctx: ImportContext, name: string) {
  const v = ctx.venue(name);
  if (!v) throw new RowError(`Halle „${name}“ gibt es nicht. Bitte zuerst unter „Hallen“ einlesen.`);
  return v;
}

// ---------- Personen ----------

/** Zeitraum aus `von` und `bis`, ohne Angabe die Saison des Teams. */
function periodOf(ctx: ImportContext, row: ImportRow, team: Team): { validFrom: Date; validTo: Date | null } {
  const period = ctx.teamPeriod(team);
  const from = ctx.day(row, "von"), to = ctx.day(row, "bis");
  const validFrom = from ? ctx.at(from, "00:00") : period.from, validTo = to ? ctx.at(nextDay(to), "00:00") : period.to;
  if (validTo && validTo <= validFrom) throw new RowError("Ende muss nach dem Beginn liegen");
  if (team.archivedAt && (!validTo || validTo > team.archivedAt)) throw new RowError("Liegt nach dem Ende der Saison des Teams");
  return { validFrom, validTo };
}

const POSITION: Readonly<Record<string, PlayerPosition>> = { torhüter: "goalie", torhueter: "goalie", tor: "goalie", verteidigung: "defense", verteidiger: "defense", sturm: "forward", stürmer: "forward", stuermer: "forward" };
const SHOT: Readonly<Record<string, "left" | "right">> = { links: "left", rechts: "right" };
const MEMBERSHIP: Readonly<Record<string, MembershipKind>> = { stamm: "primary", stammteam: "primary", zweitteam: "secondary", gast: "guest" };
const players: ImportKind = {
  id: "players", sample: SAMPLES.players, action: "player:manage",
  columns: [
    { key: "vorname", required: true }, { key: "nachname", required: true }, { key: "geburtsdatum", required: true }, { key: "saison" }, { key: "team" }, { key: "nummer" }, { key: "position" }, { key: "schusshand" },
    { key: "kaderart" }, { key: "von" }, { key: "bis" }, { key: "email" }, { key: "eltern_name_1" }, { key: "eltern_email_1" }, { key: "eltern_name_2" }, { key: "eltern_email_2" },
  ],
  async run(ctx, rows) {
    const { clubId, userId } = ctx.actor;
    const all = await ctx.allPlayers();
    /** Eltern je E-Mail bündeln (Geschwister): eine Einladung mit allen Kindern. */
    const invites = new Map<string, { name: string; players: Set<string>; row: ImportRow }>();
    /** Eigene Spielerkonten dieser Datei. Vor der Suche nach Konten geprüft, damit neue und bekannte E-Mails gleich behandelt sind. */
    const ownMail = new Map<string, string>(), mailOwner = new Map<string, string>();
    await ctx.each(rows, async (row, tx) => {
      const firstName = ctx.needText(row, "vorname", 60), lastName = ctx.needText(row, "nachname", 60), birthDate = ctx.needDay(row, "geburtsdatum");
      if (birthDate > localDate(ctx.now, ctx.tz)) throw new RowError("Geburtsdatum liegt in der Zukunft");
      const team = row.get("team") ? ctx.team(row) : null;
      let result: "new" | "updated" | "exists" = "exists";
      const parents = ["1", "2"].filter((n) => row.get(`eltern_email_${n}`)).map((n) => ({ email: cleanEmail(row, `eltern_email_${n}`), name: ctx.text(row, `eltern_name_${n}`, 120) || `Eltern von ${firstName}` }));
      const position = ctx.choice(row, "position", POSITION) ?? null, shoots = ctx.choice(row, "schusshand", SHOT) ?? null;
      let player = all.find((p) => nameKey(p.firstName, p.lastName) === nameKey(firstName, lastName) && p.birthDate === birthDate);
      const isNew = !player;
      if (!player) {
        player = (await tx.insert(s.players).values({ clubId, firstName, lastName, birthDate, position, shoots }).returning())[0]!;
        result = "new";
      }
      if (team) {
        const kind = ctx.choice(row, "kaderart", MEMBERSHIP) ?? "primary";
        const { validFrom, validTo } = periodOf(ctx, row, team);
        const there = await tx.select({ id: s.teamMemberships.id }).from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, player.id), eq(s.teamMemberships.teamId, team.id)));
        if (!there.length) {
          await tx.insert(s.teamMemberships).values({ playerId: player.id, teamId: team.id, validFrom, validTo, kind, eventsScope: kind === "primary" ? "all" : "nominated" });
          if (!isNew) result = "updated";
        }
        const number = ctx.int(row, "nummer", 0, 99);
        if (number !== null) {
          const [old] = await tx.select({ n: s.playerNumbers.number }).from(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, team.id), eq(s.playerNumbers.playerId, player.id)));
          if (!old) { await tx.insert(s.playerNumbers).values({ teamId: team.id, playerId: player.id, number }); if (!isNew) result = "updated"; }
        }
      }
      const own = row.get("email") ? cleanEmail(row, "email") : null;
      if (own) {
        if ((mailOwner.get(own) ?? player.id) !== player.id) throw new RowError("Dieses Konto ist schon das Spielerkonto eines anderen Spielers.");
        if ((ownMail.get(player.id) ?? own) !== own) throw new RowError("Für diesen Spieler steht schon eine andere E-Mail in der Datei");
        mailOwner.set(own, player.id);
        ownMail.set(player.id, own);
      }
      if (own && !player.userId) {
        if (ageOn(new Date(birthDate), ctx.now) < PLAYER_ACCOUNT_MIN_AGE) throw new RowError(`Ein eigenes Spielerkonto gibt es erst ab ${PLAYER_ACCOUNT_MIN_AGE} Jahren.`);
        const known = await findUser(tx, own);
        const waiting = known ? await tx.select({ grants: s.clubInvitations.grants }).from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, clubId), eq(s.clubInvitations.userId, known.id))) : [];
        if (!waiting.some((w) => (w.grants as Grants).playerSelfId === player!.id)) {
          const r = await invitePerson(tx, clubId, userId, { email: own, name: `${firstName} ${lastName}`, staff: [], parentOfPlayerIds: [], playerSelfId: player.id });
          if (r.created) player.userId = r.userId;
          ctx.counts.invites++;
          if (!isNew) result = "updated";
        }
      }
      for (const p of parents) {
        const known = await findUser(tx, p.email);
        if (known && await isParentOrInvited(ctx, tx, known.id, player.id)) continue;
        const entry = invites.get(p.email) ?? { name: p.name, players: new Set<string>(), row };
        if (!entry.players.has(player.id)) { entry.players.add(player.id); if (!isNew) result = "updated"; }
        invites.set(p.email, entry);
      }
      if (isNew) all.push(player);
      return result;
    });
    // Eine fehlerhafte Zeile nimmt ihren Spieler zurück, dann passt die Einladung nicht mehr. Es wird ohnehin nichts geschrieben.
    if (ctx.errors.length) return;
    for (const [mail, x] of invites) {
      const before = ctx.errors.length;
      await inviteRow(ctx, x.row, (tx) => invitePerson(tx, clubId, userId, { email: mail, name: x.name, staff: [], parentOfPlayerIds: [...x.players] }));
      if (ctx.errors.length === before) ctx.counts.invites++;
    }
  },
};
/** Einladung außerhalb einer Zeile, Fehler landen bei der Zeile, aus der sie stammt. */
async function inviteRow(ctx: ImportContext, row: ImportRow, fn: (tx: Tx) => Promise<unknown>) {
  const counts = { ...ctx.counts };
  await ctx.each([row], async (_, tx) => { await fn(tx); return "exists"; });
  Object.assign(ctx.counts, counts);
}

const STAFF: Readonly<Record<string, StaffRole>> = {
  cheftrainer: "head_coach", trainer: "head_coach", "co-trainer": "assistant_coach", cotrainer: "assistant_coach", teammanager: "team_manager", mannschaftsleitung: "team_manager", betreuer: "caretaker", betreuung: "caretaker",
};
const LICENCE_COLUMNS = ["1", "2", "3"].flatMap((n) => [{ key: `lizenz_${n}` }, { key: `lizenz_${n}_bis` }]);
const staff: ImportKind = {
  id: "staff", sample: SAMPLES.staff, action: "team:manage",
  columns: [{ key: "name", required: true }, { key: "email", required: true }, { key: "saison" }, { key: "team" }, { key: "aufgabe" }, { key: "funktion" }, { key: "von" }, { key: "bis" }, ...LICENCE_COLUMNS],
  async run(ctx, rows) {
    const { clubId, userId: by } = ctx.actor;
    /** Konten, die diese Datei angelegt hat: gehören zum Verein, auch wenn erst eine spätere Zeile das Team bringt. */
    const created = new Set<string>();
    /** Konten mit offener Einladung aus dieser Datei: je Person zählt eine. */
    const invited = new Set<string>();
    await ctx.each(rows, async (row, tx) => {
      const name = ctx.needText(row, "name", 120), mail = cleanEmail(row, "email");
      const team = row.get("team") ? ctx.team(row) : null;
      const role = ctx.choice(row, "aufgabe", STAFF);
      if (team && !role) throw new RowError("Spalte aufgabe ist leer");
      // Vor der Suche nach dem Konto prüfen: Sonst hängen Fehler und Zahl der Einladungen davon ab, ob es die E-Mail schon gibt.
      const title = (team && ctx.text(row, "funktion", 60)) || null;
      const licences: License[] = ["1", "2", "3"].filter((n) => row.get(`lizenz_${n}`)).map((n) => ({ name: ctx.needText(row, `lizenz_${n}`, 100), validUntil: ctx.day(row, `lizenz_${n}_bis`) }));
      let result: "new" | "updated" | "exists" = "exists";
      let user = await findUser(tx, mail);
      const member = !!user && (created.has(user.id) || await personInClub(tx, user.id, clubId));
      // Ehemalige (frühere Aufgabe oder Lizenzen in diesem Verein) sind bekannt, solange es nur um Vergangenes oder Lizenzen geht.
      // Für ein laufendes Team brauchen auch sie eine Einladung.
      const period = team && periodOf(ctx, row, team);
      const over = !period || (!!period.validTo && period.validTo <= ctx.now);
      const former = !!user && !member && over && await hasStaffHistory(tx, user.id, clubId);
      if (user && !member && !former) {
        // Konto aus einem anderen Verein: Alles gilt erst, wenn die Person die Einladung bestätigt. Zahlen und Meldungen müssen genau
        // die einer neuen E-Mail sein, sonst verrät schon die Vorschau, wer anderswo ein Konto hat.
        const [waiting] = await tx.select({ grants: s.clubInvitations.grants }).from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, clubId), eq(s.clubInvitations.userId, user.id)));
        const open = waiting?.grants as Grants | undefined;
        const task = team && role && period && !open?.staff.some((x) => x.teamId === team.id && x.role === role
          && (!x.validTo || new Date(x.validTo) > period.validFrom) && (!period.validTo || (x.validFrom ? new Date(x.validFrom) : ctx.now) < period.validTo))
          ? [{ teamId: team.id, role, title, validFrom: period.validFrom.toISOString(), validTo: period.validTo?.toISOString() ?? null }] : [];
        const merged = mergeLicenses(open?.licenses ?? [], licences);
        if (merged) parse(licensesSchema, { licenses: merged });
        if (open && !task.length && !merged) return "exists";
        await invitePerson(tx, clubId, by, { email: mail, name, staff: task, parentOfPlayerIds: [], licenses: merged ? licences : [] });
        if (!invited.has(user.id)) { invited.add(user.id); ctx.counts.invites++; }
        return open ? "updated" : "new";
      }
      if (!user) {
        const r = await invitePerson(tx, clubId, by, { email: mail, name, staff: [], parentOfPlayerIds: [] });
        user = { id: r.userId };
        ctx.counts.invites++;
        result = "new";
      }
      if (team && role && period) {
        const { validFrom, validTo } = period;
        if (await addStaffEntry(tx, { userId: user.id, teamId: team.id, role, title, validFrom, validTo }) && result === "exists") result = "updated";
      }
      if (await addLicenses(tx, user.id, clubId, licences) && result === "exists") result = "updated";
      if (result === "new") created.add(user.id);
      return result;
    });
  },
};

/** War die Person schon einmal im Trainerstab dieses Vereins, oder hat sie hier Lizenzen? (`club_people` kennt nur laufende Aufgaben.) */
async function hasStaffHistory(tx: Tx, userId: string, clubId: string): Promise<boolean> {
  const [staffed] = await tx.select({ id: s.staffAssignments.id }).from(s.staffAssignments).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId))
    .where(and(eq(s.staffAssignments.userId, userId), eq(s.teams.clubId, clubId))).limit(1);
  const [profile] = await tx.select({ id: s.personProfiles.userId }).from(s.personProfiles).where(and(eq(s.personProfiles.userId, userId), eq(s.personProfiles.clubId, clubId))).limit(1);
  return !!staffed || !!profile;
}

const DIRECTION: Readonly<Record<string, "in" | "out">> = { zugang: "in", abgang: "out" };
const transfers: ImportKind = {
  id: "transfers", sample: SAMPLES.transfers, action: "player:manage",
  columns: [{ key: "vorname", required: true }, { key: "nachname", required: true }, { key: "geburtsdatum", required: true }, { key: "richtung", required: true }, { key: "verein", required: true }, { key: "datum", required: true }, { key: "hinweis" }],
  async run(ctx, rows) {
    const all = await ctx.allPlayers();
    const windows = ctx.seasons.filter((x) => x.transferFrom && x.transferTo);
    await ctx.each(rows, async (row, tx) => {
      const player = ctx.player(row, all);
      const direction = ctx.choice(row, "richtung", DIRECTION);
      if (!direction) throw new RowError("Spalte richtung ist leer");
      const day = ctx.eventDay(row);
      const v = parse(clubTransferSchema, { direction, otherClub: ctx.needText(row, "verein", 100), transferredOn: day, note: ctx.text(row, "hinweis", 300) || undefined });
      const same = await tx.select({ id: s.playerClubTransfers.id }).from(s.playerClubTransfers).where(and(eq(s.playerClubTransfers.playerId, player.id), eq(s.playerClubTransfers.direction, direction), eq(s.playerClubTransfers.transferredOn, day)));
      if (same.length) return "exists";
      await tx.insert(s.playerClubTransfers).values({ playerId: player.id, direction, otherClub: v.otherClub, transferredOn: day, note: v.note ?? null, createdBy: ctx.actor.userId });
      if (windows.length && !windows.some((w) => w.transferFrom! <= day && day <= w.transferTo!)) ctx.warn(row, `${player.firstName} ${player.lastName}: Der ${dotted(day)} liegt in keiner Wechselfrist`);
      if (direction === "out") {
        // Wie „Aus dem Team nehmen“: Kader endet mit dem Wechsel, künftige Zusagen, Dienste und Fahrten werden frei.
        const at = ctx.at(day, "00:00");
        const running = await tx.select({ teamId: s.teamMemberships.teamId }).from(s.teamMemberships)
          .where(and(eq(s.teamMemberships.playerId, player.id), sql`${s.teamMemberships.validFrom} < ${at} and (${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > ${at})`));
        // Bei einem Abgang in der Vergangenheit bleibt der Verlauf (Zusagen, Aufstellungen, Dienste): frei wird nur, was noch kommt.
        for (const m of running) await releasePlayersFromTeam(tx, m.teamId, [player.id], at, at > ctx.now ? at : ctx.now);
        const ended = running.map((m) => ctx.teams.find((t) => t.id === m.teamId)?.name).join(", ");
        if (ended) ctx.warn(row, `${player.firstName} ${player.lastName}: Kader endet mit dem ${dotted(day)} (${ended})`);
        const later = await tx.select({ id: s.teamMemberships.id }).from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, player.id), sql`${s.teamMemberships.validFrom} >= ${at}`)).limit(1);
        if (later.length) ctx.warn(row, `${player.firstName} ${player.lastName} steht nach dem Abgang noch in einem Kader`);
      }
      return "new";
    });
  },
};

// ---------- Spielerpässe (M23) ----------

/** Sagt die Spalte der Datei statt des Feldnamens aus dem Schema. */
const passPeriod = (from: string | null, to: string | null) => {
  if (from && to && to < from) throw new RowError("Spalte bis: Ende darf nicht vor dem Beginn liegen");
};

const passes: ImportKind = {
  id: "passes", sample: SAMPLES.passes, action: "player:manage",
  columns: [{ key: "vorname", required: true }, { key: "nachname", required: true }, { key: "geburtsdatum", required: true }, { key: "verband", required: true }, { key: "nummer", required: true }, { key: "von" }, { key: "bis" }],
  async run(ctx, rows) {
    const all = await ctx.allPlayers();
    const first = once();
    await ctx.each(rows, async (row, tx) => {
      const player = ctx.player(row, all);
      const file = { association: ctx.needText(row, "verband", 100), number: ctx.needText(row, "nummer", 40), validFrom: ctx.day(row, "von"), validTo: ctx.day(row, "bis") };
      passPeriod(file.validFrom, file.validTo);
      const v = parse(passSchema, file);
      first(row, `${v.association}|${v.number}`.toLowerCase());
      const same = await findPass(tx, ctx.actor.clubId, v);
      if (!same) {
        if (!(await holdPlayer(tx, player.id))) throw new RowError("Der Spieler wurde gerade gelöscht");
        await tx.insert(s.playerPasses).values({ clubId: ctx.actor.clubId, playerId: player.id, ...v, updatedBy: ctx.actor.userId });
        return "new";
      }
      if (same.playerId !== player.id) throw new RowError("Diese Passnummer ist schon bei einem anderen Spieler eingetragen");
      // Verlängerung: Bei der Gültigkeit gilt die Datei. Eine leere Zelle heißt „keine Angabe“ und löscht nichts.
      const next = { validFrom: v.validFrom ?? same.validFrom, validTo: v.validTo ?? same.validTo };
      passPeriod(next.validFrom, next.validTo);
      if (next.validFrom === same.validFrom && next.validTo === same.validTo) return "exists";
      await tx.update(s.playerPasses).set({ validFrom: next.validFrom, validTo: next.validTo, updatedBy: ctx.actor.userId, updatedAt: ctx.now }).where(eq(s.playerPasses.id, same.id));
      return "updated";
    });
  },
};

// ---------- Termine ----------

interface KnownEvent { id: string; teamId: string; type: string; startsAt: Date; attendancePresent: number | null }
const teamEvents = (ctx: ImportContext): Promise<KnownEvent[]> => (ctx.teams.length
  ? ctx.tx.select({ id: s.events.id, teamId: s.events.teamId, type: s.events.type, startsAt: s.events.startsAt, attendancePresent: s.events.attendancePresent }).from(s.events).where(inArray(s.events.teamId, ctx.teams.map((t) => t.id)))
  : Promise.resolve([]));
const eventKey = (teamId: string, startsAt: Date) => `${teamId}|${startsAt.getTime()}`;
/** Der Termin gehört in die Saison des Teams, sonst landet er still im falschen Jahr. */
function inSeason(team: Team, day: string) {
  if (day < team.season.startDate || day > team.season.endDate) throw new RowError(`Der ${dotted(day)} liegt nicht in der Saison ${team.season.name}`);
}

const trainings: ImportKind = {
  id: "trainings", sample: SAMPLES.trainings, action: "event:create",
  columns: [{ key: "saison" }, { key: "team", required: true }, { key: "datum", required: true }, { key: "beginn", required: true }, { key: "ende", required: true }, { key: "halle", required: true }, { key: "hinweis" }, { key: "anwesend" }, { key: "eingeladen" }],
  async run(ctx, rows) {
    const have = new Map((await teamEvents(ctx)).filter((e) => e.type === "training").map((e) => [eventKey(e.teamId, e.startsAt), e]));
    const unique = once();
    const plan = ctx.check(rows, (row) => {
      const day = ctx.eventDay(row);
      const team = ctx.team(row, day);
      inSeason(team, day);
      const from = ctx.time(row, "beginn"), to = ctx.time(row, "ende");
      if (!from || !to) throw new RowError("Beginn und Ende angeben");
      const { startsAt, endsAt } = ctx.range(day, from, to, 0);
      const present = ctx.int(row, "anwesend", 0, 200), total = ctx.int(row, "eingeladen", 0, 200);
      if ((present === null) !== (total === null) || (present !== null && present > total!)) throw new RowError("anwesend und eingeladen gehören zusammen, anwesend höchstens so groß wie eingeladen");
      if (present !== null && startsAt > ctx.now) throw new RowError("Anwesenheit gibt es erst nach dem Beginn");
      const place = ctx.needText(row, "halle", 200);
      const key = eventKey(team.id, startsAt);
      unique(row, key);
      return { old: have.get(key), present, values: {
        teamId: team.id, type: "training" as const, startsAt, endsAt, location: ctx.venue(place)?.name ?? place, venueId: ctx.venue(place)?.id ?? null, note: ctx.text(row, "hinweis", 1000) || null,
        attendancePresent: present, attendanceTotal: total, createdBy: ctx.actor.userId,
      } };
    });
    const fresh = plan.filter((p) => !p.old).map((p) => p.values);
    await insertAll(fresh, (part) => ctx.tx.insert(s.events).values(part));
    ctx.counts.new += fresh.length;
    for (const p of plan) {
      if (!p.old) continue;
      // Zahlen nachtragen, aber nie über eine vorhandene Anwesenheit schreiben.
      if (p.present === null || p.old.attendancePresent !== null) { ctx.counts.exists++; continue; }
      await ctx.tx.update(s.events).set({ attendancePresent: p.present, attendanceTotal: p.values.attendanceTotal }).where(eq(s.events.id, p.old.id));
      ctx.counts.updated++;
    }
  },
};

const HOME: Readonly<Record<string, boolean>> = { heim: true, h: true, ja: true, auswärts: false, auswaerts: false, a: false, nein: false };
const COMPETITION: Readonly<Record<string, string>> = { liga: "league", pokal: "cup", turnier: "tournament", freundschaftsspiel: "friendly" };
const DECIDED: Readonly<Record<string, string>> = { verlängerung: "ot", verlaengerung: "ot", penalty: "so", penaltyschießen: "so", penaltyschiessen: "so" };
const games: ImportKind = {
  id: "games", sample: SAMPLES.games, module: "games", action: "game:manage",
  columns: [
    { key: "saison" }, { key: "team", required: true }, { key: "datum", required: true }, { key: "uhrzeit", required: true }, { key: "ende" }, { key: "gegner", required: true }, { key: "heim" }, { key: "halle" },
    { key: "wettbewerb" }, { key: "art" }, { key: "tore" }, { key: "gegentore" }, { key: "entscheidung" }, { key: "spielnummer" },
  ],
  async run(ctx, rows) {
    const { clubId, userId } = ctx.actor;
    const existing = await ctx.tx.select({ g: s.games, startsAt: s.events.startsAt }).from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId)).where(eq(s.games.clubId, clubId));
    const byId = new Map(existing.filter((x) => x.g.externalId).map((x) => [x.g.externalId!, x.g]));
    const matchKey = (teamId: string, day: string, opponent: string) => `${teamId}|${day}|${opponent.trim().toLowerCase()}`;
    const byMatch = new Map<string, { g: typeof s.games.$inferSelect; at: number }[]>();
    for (const x of existing) {
      const at = x.g.startsAt ?? x.startsAt, key = matchKey(x.g.teamId, localDate(at, ctx.tz), x.g.opponent);
      byMatch.set(key, [...(byMatch.get(key) ?? []), { g: x.g, at: at.getTime() }]);
    }
    const comps = new Map((await ctx.tx.select().from(s.competitions).where(eq(s.competitions.clubId, clubId))).filter((c) => !c.archivedAt).map((c) => [`${c.teamId}|${c.name.toLowerCase()}`, c.id]));
    const unique = once();
    const plan = ctx.check(rows, (row) => {
      const day = ctx.eventDay(row);
      const team = ctx.team(row, day);
      inSeason(team, day);
      const from = ctx.time(row, "uhrzeit");
      if (!from) throw new RowError("Spalte uhrzeit ist leer");
      const { startsAt, endsAt } = ctx.range(day, from, ctx.time(row, "ende"), DEFAULT_GAME_MINUTES);
      const opponent = ctx.needText(row, "gegner", 80);
      const home = ctx.choice(row, "heim", { ...HOME, neutral: null }) ?? null;
      const goalsFor = ctx.int(row, "tore", 0, 99), goalsAgainst = ctx.int(row, "gegentore", 0, 99);
      const overtime = ctx.choice(row, "entscheidung", DECIDED) ?? null;
      if ((goalsFor === null) !== (goalsAgainst === null)) throw new RowError("tore und gegentore gehören zusammen");
      if (overtime && goalsFor === null) throw new RowError("entscheidung geht nur mit einem Ergebnis");
      if (goalsFor !== null && startsAt > ctx.now) throw new RowError("Ein Ergebnis gibt es erst nach dem Spiel");
      // Dieselbe Kennung wie der Spielplan-Import unter „Spiele“: beide erkennen dasselbe Spiel wieder.
      const number = ctx.text(row, "spielnummer", 60);
      const externalId = `csv:${team.id}:${number ? `id:${number}` : `${day}|${opponent.toLowerCase()}`}`.slice(0, 200);
      unique(row, externalId);
      const place = ctx.text(row, "halle", 200);
      return {
        row, old: byId.get(externalId), numbered: !!number, match: matchKey(team.id, day, opponent), team, startsAt, endsAt, externalId, opponent, home, competition: ctx.text(row, "wettbewerb", 80), kind: ctx.choice(row, "art", COMPETITION) ?? "league",
        location: (place && (ctx.venue(place)?.name ?? place)) || (home === false ? `Auswärts bei ${opponent}` : "Heimspiel"), venueId: (place && home !== false && ctx.venue(place)?.id) || null,
        result: goalsFor === null ? {} : { status: "final", goalsFor, goalsAgainst, overtime, scoreSource: "manual", finishedAt: endsAt },
      };
    });
    // Ohne Treffer über die Kennung: dasselbe Team, derselbe Tag, derselbe Gegner. Zwei verschiedene Spielnummern sind nie dasselbe
    // Spiel, und jedes vorhandene Spiel gehört zu höchstens einer Zeile. Zuerst zählt die gleiche Anfangszeit.
    const taken = new Set(plan.flatMap((p) => (p.old ? [p.old.id] : [])));
    for (const sameTime of [true, false]) {
      for (const p of plan) {
        if (p.old) continue;
        const found = (byMatch.get(p.match) ?? []).filter((x) => !taken.has(x.g.id) && (!sameTime || x.at === p.startsAt.getTime())
          && !(p.numbered && x.g.externalId?.startsWith(`csv:${p.team.id}:id:`)));
        if (found.length > 1) { if (!sameTime) ctx.errors.push({ line: p.row.line, message: "An dem Tag gibt es mehrere Spiele gegen diesen Gegner, bitte Uhrzeit und Spielnummer prüfen" }); continue; }
        if (found[0]) { p.old = found[0].g; taken.add(found[0].g.id); }
      }
    }
    if (ctx.errors.length) return;
    const fresh = plan.filter((p) => !p.old);
    for (const p of fresh) {
      const key = `${p.team.id}|${p.competition.toLowerCase()}`;
      if (!p.competition || comps.has(key)) continue;
      const [c] = await ctx.tx.insert(s.competitions).values({ clubId, teamId: p.team.id, seasonId: p.team.seasonId, name: p.competition, kind: p.kind }).returning();
      comps.set(key, c!.id);
    }
    const withEvent = fresh.map((p) => ({ ...p, eventId: crypto.randomUUID() }));
    await insertAll(withEvent.map((p) => ({ id: p.eventId, teamId: p.team.id, type: p.kind === "tournament" ? "tournament" : "game", startsAt: p.startsAt, endsAt: p.endsAt, location: p.location, venueId: p.venueId, createdBy: userId })), (part) => ctx.tx.insert(s.events).values(part));
    await insertAll(withEvent.map((p) => ({
      clubId, eventId: p.eventId, teamId: p.team.id, competitionId: comps.get(`${p.team.id}|${p.competition.toLowerCase()}`) ?? null, opponent: p.opponent, home: p.home, source: "import", externalId: p.externalId, createdBy: userId, ...p.result,
    })), (part) => ctx.tx.insert(s.games).values(part));
    ctx.counts.new += fresh.length;
    // Spiele mit Ergebnis sperren und erst danach prüfen: Währenddessen kann jemand live erfassen oder das Spiel beenden.
    const ids = plan.flatMap((p) => (p.old && "status" in p.result ? [p.old.id] : []));
    const open = new Set(ids.length ? (await ctx.tx.select({ id: s.games.id, status: s.games.status }).from(s.games).where(inArray(s.games.id, ids)).orderBy(s.games.id).for("update")).filter((g) => g.status === "scheduled").map((g) => g.id) : []);
    const recorded = new Set(ids.length ? (await ctx.tx.selectDistinct({ id: s.gameEvents.gameId }).from(s.gameEvents).where(inArray(s.gameEvents.gameId, ids))).map((x) => x.id) : []);
    for (const p of plan) {
      if (!p.old) continue;
      // Ergebnis nachtragen. Ein live erfasstes oder schon beendetes Spiel bleibt, wie es ist.
      if (!("status" in p.result) || !open.has(p.old.id) || recorded.has(p.old.id)) { ctx.counts.exists++; continue; }
      await ctx.tx.update(s.games).set({ ...p.result, updatedAt: new Date() }).where(eq(s.games.id, p.old.id));
      ctx.counts.updated++;
    }
  },
};

const duties: ImportKind = {
  id: "duties", sample: SAMPLES.duties, action: "helper:manage",
  columns: [{ key: "saison" }, { key: "team", required: true }, { key: "datum", required: true }, { key: "uhrzeit" }, { key: "dienst", required: true }, { key: "plaetze" }, { key: "hinweis" }, { key: "uebernommen_von" }],
  async run(ctx, rows) {
    const { clubId } = ctx.actor;
    const events = await teamEvents(ctx);
    const byDay = new Map<string, KnownEvent[]>();
    for (const e of events) { const k = `${e.teamId}|${localDate(e.startsAt, ctx.tz)}`; byDay.set(k, [...(byDay.get(k) ?? []), e]); }
    const tasks = events.length ? await ctx.tx.select({ id: s.helperTasks.id, eventId: s.helperTasks.eventId, kind: s.helperTasks.kind }).from(s.helperTasks).innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.teams.clubId, clubId)) : [];
    const taskOf = new Map(tasks.map((t) => [`${t.eventId}|${t.kind.toLowerCase()}`, t.id]));
    const people = new Map((await ctx.tx.execute(sql`select distinct u.id, lower(u.email) as email from users u join club_people cp on cp.user_id = u.id where cp.club_id = ${clubId}
      union select u.id, lower(u.email) from users u join staff_assignments sa on sa.user_id = u.id join teams t on t.id = sa.team_id where t.club_id = ${clubId}`)).rows.map((r) => [r.email as string, r.id as string]));
    // Für wen jemand hilft: eigenes Konto als Spieler, sonst das Kind in diesem Team.
    const kids = await ctx.tx.select({ userId: s.parentPlayerLinks.parentUserId, playerId: s.players.id, teamId: s.teamMemberships.teamId }).from(s.parentPlayerLinks)
      .innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId)).innerJoin(s.teamMemberships, eq(s.teamMemberships.playerId, s.players.id)).where(eq(s.players.clubId, clubId));
    const selves = await ctx.tx.select({ userId: s.players.userId, playerId: s.players.id, teamId: s.teamMemberships.teamId }).from(s.players)
      .innerJoin(s.teamMemberships, eq(s.teamMemberships.playerId, s.players.id)).where(and(eq(s.players.clubId, clubId), sql`${s.players.userId} is not null`));
    const playerFor = new Map([...kids, ...selves].map((x) => [`${x.userId}|${x.teamId}`, x.playerId]));
    const unique = once();
    const plan = ctx.check(rows, (row) => {
      const day = ctx.eventDay(row);
      const team = ctx.team(row, day);
      const time = ctx.time(row, "uhrzeit");
      const found = (byDay.get(`${team.id}|${day}`) ?? []).filter((e) => (time ? utcToLocal(e.startsAt, ctx.tz).slice(11, 16) === time : e.type !== "training"));
      if (found.length !== 1) throw new RowError(found.length ? "An dem Tag gibt es mehrere Termine, bitte die Uhrzeit angeben" : `Für ${team.name} gibt es am ${dotted(day)} keinen passenden Termin. Bitte zuerst den Spielplan einlesen.`);
      const v = parse(helperTaskSchema, { kind: ctx.needText(row, "dienst", 60), slots: ctx.int(row, "plaetze", 1, 50) ?? 1, note: ctx.text(row, "hinweis", 300) || undefined });
      const key = `${found[0]!.id}|${v.kind.toLowerCase()}`;
      unique(row, key);
      const helpers = [...new Set(row.get("uebernommen_von").split(/[|,]/).map((x) => x.trim().toLowerCase()).filter(Boolean))].map((mail) => {
        const id = people.get(mail);
        if (!id) throw new RowError(`${mail.slice(0, 100)} gehört nicht zum Verein`);
        return id;
      });
      if (helpers.length > v.slots) throw new RowError("Mehr Personen als Plätze");
      return { id: taskOf.get(key), eventId: found[0]!.id, teamId: team.id, v, helpers };
    });
    const fresh = plan.filter((p) => !p.id).map((p) => Object.assign(p, { id: crypto.randomUUID() as string, isNew: true }));
    await insertAll(fresh.map((p) => ({ id: p.id, eventId: p.eventId, kind: p.v.kind, slots: p.v.slots, note: p.v.note ?? null, createdBy: ctx.actor.userId })), (part) => ctx.tx.insert(s.helperTasks).values(part));
    const signups = fresh.flatMap((p) => p.helpers.map((userId) => ({ taskId: p.id, userId, forPlayerId: playerFor.get(`${userId}|${p.teamId}`) ?? null })));
    await insertAll(signups, (part) => ctx.tx.insert(s.helperSignups).values(part));
    ctx.counts.new += fresh.length;
    ctx.counts.exists += plan.length - fresh.length;
  },
};

// ---------- Leistungstests und Training ----------

const tests: ImportKind = {
  id: "tests", sample: SAMPLES.tests, module: "tests", action: "test:record",
  columns: [{ key: "saison" }, { key: "team", required: true }, { key: "datum", required: true }, { key: "testtag" }, { key: "vorname", required: true }, { key: "nachname", required: true }, { key: "geburtsdatum" }, { key: "test", required: true }, { key: "versuch" }, { key: "wert", required: true }],
  async run(ctx, rows) {
    const { clubId, userId } = ctx.actor;
    await seedMetricTemplate(ctx.tx, clubId);
    const metrics = (await ctx.tx.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test")))).filter((m) => !m.archivedAt);
    const players = await ctx.allPlayers();
    // Wie beim Erfassen am Testtag: Werte gibt es nur für Spieler, die an dem Tag zum Team gehören.
    const members = new Map<string, { from: Date; to: Date | null }[]>();
    for (const m of ctx.teams.length ? await ctx.tx.select().from(s.teamMemberships).where(inArray(s.teamMemberships.teamId, ctx.teams.map((t) => t.id))) : []) {
      const key = `${m.playerId}|${m.teamId}`;
      members.set(key, [...(members.get(key) ?? []), { from: m.validFrom, to: m.validTo }]);
    }
    const days = await ctx.tx.select().from(s.testDays).where(eq(s.testDays.clubId, clubId));
    const unique = once();
    const plan = ctx.check(rows, (row) => {
      const day = ctx.eventDay(row);
      if (day > localDate(ctx.now, ctx.tz)) throw new RowError("Der Testtag liegt in der Zukunft");
      const team = ctx.team(row, day);
      inSeason(team, day);
      const player = ctx.player(row, players);
      const noon = new Date(`${day}T12:00:00Z`);
      if (!members.get(`${player.id}|${team.id}`)?.some((m) => m.from <= noon && (!m.to || m.to > noon))) throw new RowError(`${player.firstName} ${player.lastName} gehört am ${dotted(day)} nicht zu ${team.name}`);
      const wanted = ctx.needText(row, "test", 80);
      const metric = metrics.filter((m) => m.key === wanted.toLowerCase() || sameName(m.name, wanted));
      if (metric.length !== 1) throw new RowError(metric.length ? `Test „${wanted}“ ist nicht eindeutig, bitte den Schlüssel angeben` : `Test „${wanted}“ gibt es nicht im Testkatalog`);
      const m = metric[0]!;
      const def = m.definition as { attempts?: number; min?: number; max?: number; decimals?: number };
      const attempt = ctx.int(row, "versuch", 1, def.attempts ?? 1) ?? 1;
      const value = parseDecimal(row.get("wert"));
      if (value === null || Number.isNaN(value)) throw new RowError("Spalte wert: Zahl angeben");
      const problem = testValueProblem(value, { valueType: m.valueType, min: def.min, max: def.max, decimals: def.decimals, unit: m.unit });
      if (problem) throw new RowError(problem);
      const name = ctx.text(row, "testtag", 120) || "Leistungstest";
      const dayKey = `${team.id}|${day}|${name.toLowerCase()}`;
      unique(row, `${dayKey}|${player.id}|${m.id}|${attempt}`);
      const old = days.find((d) => d.teamId === team.id && d.heldOn === day && sameName(d.name, name));
      return { row, dayKey, old, team, day, name, playerId: player.id, metric: m, attempt, value };
    });
    if (ctx.errors.length) return;
    const dayIds = new Map<string, string>();
    for (const p of plan) {
      if (dayIds.has(p.dayKey)) continue;
      const metricsOfDay = [...new Map(plan.filter((x) => x.dayKey === p.dayKey).map((x) => [x.metric.id, x.metric])).values()].sort((a, b) => a.sort - b.sort);
      const id = p.old?.id ?? (await ctx.tx.insert(s.testDays).values({ clubId, teamId: p.team.id, heldOn: p.day, name: p.name, createdBy: userId }).returning({ id: s.testDays.id }))[0]!.id;
      dayIds.set(p.dayKey, id);
      await ctx.tx.insert(s.testDayMetrics).values(metricsOfDay.map((m, i) => ({ testDayId: id, metricId: m.id, clubId, sort: 1000 * (p.old ? 1 : 0) + (i + 1) * 10 }))).onConflictDoNothing();
    }
    const known = new Set((await ctx.tx.select({ d: s.measurements.testDayId, p: s.measurements.playerId, m: s.measurements.metricId, a: s.measurements.attempt }).from(s.measurements)
      .where(and(eq(s.measurements.clubId, clubId), inArray(s.measurements.testDayId, [...dayIds.values()])))).map((x) => `${x.d}|${x.p}|${x.m}|${x.a}`));
    const fresh = plan.filter((p) => !known.has(`${dayIds.get(p.dayKey)}|${p.playerId}|${p.metric.id}|${p.attempt}`));
    const closed = fresh.find((p) => p.old?.closedAt);
    if (closed) { ctx.errors.push({ line: closed.row.line, message: "Der Testtag ist abgeschlossen." }); return; }
    await insertAll(fresh.map((p) => ({
      clubId, metricId: p.metric.id, playerId: p.playerId, measuredAt: new Date(`${p.day}T12:00:00Z`), value: String(p.value), testDayId: dayIds.get(p.dayKey)!, attempt: p.attempt, recordedBy: userId,
    })), (part) => ctx.tx.insert(s.measurements).values(part));
    ctx.counts.new += fresh.length;
    ctx.counts.exists += plan.length - fresh.length;
  },
};

const exercises: ImportKind = {
  id: "exercises", sample: SAMPLES.exercises, module: "training", action: "training:plan",
  columns: [{ key: "uebung", required: true }, { key: "beschreibung" }, { key: "dauer" }, { key: "schlagworte" }],
  async run(ctx, rows) {
    const { clubId, userId } = ctx.actor;
    // Nur, was die Person sieht: Die private Übung einer anderen Person zählt nicht als vorhanden.
    const have = new Set((await ctx.tx.select({ t: s.exercises.title }).from(s.exercises).where(exerciseScope(ctx.actor))).map((e) => e.t.trim().toLowerCase()));
    const unique = once();
    const plan = ctx.check(rows, (row) => {
      const v = parse(exerciseSchema, { title: ctx.needText(row, "uebung", 120), description: row.get("beschreibung"), durationMin: ctx.int(row, "dauer", 1, 240), tags: row.get("schlagworte").split(/[|,]/) });
      unique(row, v.title.toLowerCase());
      return v;
    });
    const fresh = plan.filter((v) => !have.has(v.title.toLowerCase()));
    await insertAll(fresh.map((v) => ({ clubId, authorUserId: userId, ...v })), (part) => ctx.tx.insert(s.exercises).values(part));
    ctx.counts.new += fresh.length;
    ctx.counts.exists += plan.length - fresh.length;
  },
};

const plans: ImportKind = {
  id: "plans", sample: SAMPLES.plans, module: "training", action: "training:plan",
  columns: [{ key: "plan", required: true }, { key: "saison" }, { key: "team" }, { key: "datum" }, { key: "uhrzeit" }, { key: "spieler" }, { key: "hinweis" }, { key: "sichtbar" }, { key: "uebung", required: true }, { key: "dauer" }, { key: "notiz" }],
  async run(ctx, rows) {
    const { clubId, userId } = ctx.actor;
    const players = await ctx.allPlayers();
    const members = new Set((ctx.teams.length ? await ctx.tx.select({ p: s.teamMemberships.playerId, t: s.teamMemberships.teamId }).from(s.teamMemberships).where(inArray(s.teamMemberships.teamId, ctx.teams.map((t) => t.id))) : []).map((m) => `${m.p}|${m.t}`));
    const events = (await teamEvents(ctx)).filter((e) => e.type === "training");
    // Private Übungen anderer nie verknüpfen: Über den Plan wäre ihre Beschreibung für alle Leser des Plans sichtbar.
    const exerciseByTitle = new Map((await ctx.tx.select().from(s.exercises).where(exerciseScope(ctx.actor))).filter((e) => !e.archivedAt).map((e) => [e.title.trim().toLowerCase(), e]));
    const planPlayers = new Map<string, string[]>();
    for (const x of await ctx.tx.select({ plan: s.trainingPlanPlayers.planId, player: s.trainingPlanPlayers.playerId }).from(s.trainingPlanPlayers).innerJoin(s.trainingPlans, eq(s.trainingPlans.id, s.trainingPlanPlayers.planId)).where(eq(s.trainingPlans.clubId, clubId))) {
      planPlayers.set(x.plan, [...(planPlayers.get(x.plan) ?? []), x.player]);
    }
    const keyOf = (title: string, teamId: string | null, eventId: string | null, ids: string[]) => [title.trim().toLowerCase(), teamId, eventId, [...ids].sort().join(",")].join("|");
    const have = new Set((await ctx.tx.select().from(s.trainingPlans).where(eq(s.trainingPlans.clubId, clubId))).map((p) => keyOf(p.title, p.teamId, p.eventId, planPlayers.get(p.id) ?? [])));
    // Aufeinander folgende Zeilen mit denselben Angaben bilden einen Plan, jede Zeile ist eine Übung.
    interface Group { row: ImportRow; key: string; title: string; teamId: string | null; eventId: string | null; playerIds: string[]; note: string; visible: boolean; items: { exerciseId: string | null; title: string; durationMin: number | null; note: string }[] }
    const groups = new Map<string, Group>();
    ctx.check(rows, (row) => {
      const title = ctx.needText(row, "plan", 120);
      const day = row.get("datum") ? ctx.eventDay(row) : null;
      const team = row.get("team") ? ctx.team(row, day ?? undefined) : null;
      if (!team && (day || row.get("spieler"))) throw new RowError("Für einen Plan mit Datum oder Spielern bitte das Team angeben");
      let eventId: string | null = null;
      if (day) {
        const time = ctx.time(row, "uhrzeit");
        const found = events.filter((e) => e.teamId === team!.id && localDate(e.startsAt, ctx.tz) === day && (!time || utcToLocal(e.startsAt, ctx.tz).slice(11, 16) === time));
        if (found.length !== 1) throw new RowError(found.length ? "An dem Tag gibt es mehrere Termine, bitte die Uhrzeit angeben" : `Für ${team!.name} gibt es am ${dotted(day)} kein passendes Training. Bitte zuerst die Trainings einlesen.`);
        eventId = found[0]!.id;
      }
      const playerIds = row.get("spieler").split("|").map((x) => x.trim()).filter(Boolean).map((full) => {
        // „Vorname Nachname“, bei gleichen Namen mit Geburtsdatum dahinter in Klammern.
        const m = /^(.+?)\s*(?:\((\d{1,2}\.\d{1,2}\.\d{4})\))?$/.exec(full)!;
        const inTeam = players.filter((p) => members.has(`${p.id}|${team!.id}`) && sameName(`${p.firstName} ${p.lastName}`, m[1]!));
        const born = m[2]?.split(".").map((x) => x.padStart(2, "0")).reverse().join("-") ?? null;
        if (!inTeam.length) throw new RowError(`${full.slice(0, 80)} gehört nicht zu ${team!.name}`);
        return pickPlayer(inTeam, inTeam[0]!.firstName, inTeam[0]!.lastName, born).id;
      });
      const key = keyOf(title, team?.id ?? null, eventId, playerIds);
      let g = groups.get(key);
      if (!g) {
        g = { row, key, title, teamId: team?.id ?? null, eventId, playerIds, note: row.get("hinweis"), visible: ctx.choice(row, "sichtbar", YES) ?? false, items: [] };
        groups.set(key, g);
      }
      const wanted = ctx.needText(row, "uebung", 120);
      const exercise = exerciseByTitle.get(wanted.toLowerCase());
      g.items.push({ exerciseId: exercise?.id ?? null, title: exercise?.title ?? wanted, durationMin: ctx.int(row, "dauer", 1, 240) ?? exercise?.durationMin ?? null, note: ctx.text(row, "notiz", 500) });
    });
    if (ctx.errors.length) return;
    await ctx.each([...groups.values()].map((g) => g.row), async (row, tx) => {
      const g = [...groups.values()].find((x) => x.row === row)!;
      // Ohne Termin und ohne Spieler ist es eine Vorlage zum Wiederverwenden.
      const v = parse(planSchema, { teamId: g.teamId, title: g.title, note: g.note, isTemplate: !g.eventId && !g.playerIds.length, eventId: g.eventId, playerIds: g.playerIds, visibleToPlayers: g.visible, items: g.items });
      if (have.has(g.key)) return "exists";
      const [p] = await tx.insert(s.trainingPlans).values({ clubId, teamId: v.teamId, eventId: v.eventId, title: v.title, note: v.note, isTemplate: v.isTemplate, visibleToPlayers: v.visibleToPlayers, createdBy: userId }).returning({ id: s.trainingPlans.id });
      await tx.insert(s.trainingPlanItems).values(v.items.map((i, sort) => ({ planId: p!.id, sort, exerciseId: i.exerciseId, titleSnapshot: i.title, durationMin: i.durationMin, note: i.note })));
      if (v.playerIds.length) await tx.insert(s.trainingPlanPlayers).values([...new Set(v.playerIds)].map((playerId) => ({ planId: p!.id, playerId })));
      return "new";
    });
  },
};

/** Reihenfolge der Seite und zugleich die Reihenfolge, in der man einen Verein einliest: Bezüge zeigen nur nach oben. */
export const IMPORT_KINDS: readonly ImportKind[] = [teams, venues, iceTimes, players, staff, transfers, passes, trainings, games, duties, exercises, plans, tests];
