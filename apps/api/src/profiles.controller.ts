import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Put, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import {
  can, jerseyNumberSchema, playerSportSchema, profileSettingsSchema, sportFieldGroups, type ActorContext, type SelfEditField,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { DB } from "./tokens";

/** Profil-Einstellungen eines Vereins (Standard, wenn es noch keine Zeile gibt). */
export async function profileSettings(q: Db | Tx, clubId: string): Promise<{ bodyMetricsEnabled: boolean; selfEditFields: SelfEditField[] }> {
  const [cs] = await q.select({ body: s.clubSettings.bodyMetricsEnabled, fields: s.clubSettings.selfEditFields }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return { bodyMetricsEnabled: cs?.body ?? false, selfEditFields: (cs?.fields ?? []) as SelfEditField[] };
}

/**
 * M10 Kader und Profile: sportliche Angaben, Rückennummern, Selbstpflege.
 * Unbekannt, fremd und nicht sichtbar sehen gleich aus (404); sichtbar, aber nicht änderbar: 403.
 */
@ApiTags("profile")
@Controller()
@UseGuards(AuthGuard)
export class ProfilesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async player(a: ActorContext, id: string) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    return p;
  }

  /**
   * Position, Schusshand, Größe und Gewicht. Trainerstab, Admin und Kader dürfen alles (Größe/Gewicht nur bei eingeschaltetem
   * Vereinsschalter), Spieler selbst und Eltern mit Stellvertretung nur die freigegebenen Felder.
   */
  @Patch("players/:id/sport")
  async setSport(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.player(a, id);
    const now = new Date();
    const res = { type: "player" as const, clubId: a.clubId, playerId: id, teamIds: await playerTeamIdsAt(this.db, id, now) };
    if (!can(a, "player:view", res, now) && !can(a, "profile:sport", res, now)) throw new NotFoundException();
    const input = parse(playerSportSchema, body);
    const settings = await profileSettings(this.db, a.clubId);
    const groups = sportFieldGroups(input);
    if (groups.includes("body") && !settings.bodyMetricsEnabled) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Größe und Gewicht sind im Verein ausgeschaltet"] });
    let action: "profile:sport" | "profile:self";
    if (can(a, "profile:sport", res, now)) action = "profile:sport";
    else if (can(a, "profile:self", res, now) && groups.every((g) => settings.selfEditFields.includes(g))) action = "profile:self";
    else throw new ForbiddenException("Diese Angaben pflegt der Verein");
    return writeWithAudit(this.db, a, action, { playerId: id, fields: Object.keys(input) }, async (tx) => {
      const [p] = await tx.update(s.players).set(input).where(eq(s.players.id, id)).returning();
      return { position: p!.position, shoots: p!.shoots, heightCm: p!.heightCm, weightKg: p!.weightKg };
    });
  }

  /** Rückennummer im Team setzen oder entfernen. Nur für Spieler mit laufender oder künftiger Mitgliedschaft im Team. */
  @Put("teams/:id/numbers/:playerId")
  async setNumber(@Param("id", uuidPipe()) teamId: string, @Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team || !can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now)) throw new NotFoundException();
    await this.player(a, playerId);
    const [m] = await this.db.select({ id: s.teamMemberships.id }).from(s.teamMemberships)
      .where(and(eq(s.teamMemberships.teamId, teamId), eq(s.teamMemberships.playerId, playerId), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    if (!m) throw new NotFoundException();
    if (!can(a, "profile:sport", { type: "player", clubId: a.clubId, playerId, teamIds: [teamId] }, now)) throw new ForbiddenException();
    const { number } = parse(jerseyNumberSchema, body);
    try {
      return await writeWithAudit(this.db, a, "profile:sport", { playerId, teamId, number }, async (tx) => {
        if (number === null) await tx.delete(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, teamId), eq(s.playerNumbers.playerId, playerId)));
        else await tx.insert(s.playerNumbers).values({ teamId, playerId, number })
          .onConflictDoUpdate({ target: [s.playerNumbers.teamId, s.playerNumbers.playerId], set: { number } });
        return { teamId, playerId, number };
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException(`Die Nummer ${number} ist im Team schon vergeben`);
      throw e;
    }
  }

  @Get("club/profile-settings")
  async settings(@Req() req: any) {
    const a = requireActor(req);
    return { ...(await profileSettings(this.db, a.clubId)), canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /** Ausschalten von Größe/Gewicht löscht alle erfassten Werte des Vereins (Datensparsamkeit); die Antwort nennt, wie viele. */
  @Put("club/profile-settings")
  async setSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(profileSettingsSchema, body);
    if (!v.bodyMetricsEnabled && v.selfEditFields.includes("body")) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Größe und Gewicht erst einschalten, dann zur Selbstpflege freigeben"] });
    const before = await profileSettings(this.db, a.clubId);
    const clearing = before.bodyMetricsEnabled && !v.bodyMetricsEnabled;
    return writeWithAudit(this.db, a, "club:settings", { op: "profile-settings", ...v, clearedBodyMetrics: clearing }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ bodyMetricsEnabled: v.bodyMetricsEnabled, selfEditFields: v.selfEditFields }).where(eq(s.clubSettings.clubId, a.clubId));
      let cleared = 0;
      if (!v.bodyMetricsEnabled) {
        const rows = await tx.update(s.players).set({ heightCm: null, weightKg: null })
          .where(and(eq(s.players.clubId, a.clubId), or(isNotNull(s.players.heightCm), isNotNull(s.players.weightKg)))).returning({ id: s.players.id });
        cleared = rows.length;
      }
      return { ...v, canEdit: true, cleared };
    });
  }
}

