import { Body, Controller, ForbiddenException, Get, Inject, Patch, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { can, visiblePlayerIds } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor } from "./http";
import { DB } from "./tokens";

@ApiTags("system")
@Controller()
export class HealthController {
  @Get("health") health() { return { status: "ok" }; }
}

@ApiTags("me")
@Controller()
@UseGuards(AuthGuard)
export class MeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("me")
  async me(@Req() req: any) {
    const a = req.actor;
    const now = new Date();
    const [row] = await this.db.select({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders }).from(s.users).where(eq(s.users.id, req.user.id));
    let club: { id: string; name: string; timezone: string } | null = null;
    let teams: { id: string; name: string; canCreateEvents: boolean }[] = [];
    let all: { id: string; name: string }[] = [];
    if (a) {
      const [c] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
      club = c ?? null;
      all = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
      teams = all
        .filter((t) => can(a, "event:view", { type: "event", clubId: a.clubId, teamId: t.id }, now))
        .map((t) => ({ ...t, canCreateEvents: can(a, "event:create", { type: "event", clubId: a.clubId, teamId: t.id }, now) }));
    }
    const kidIds = a ? [...visiblePlayerIds(a, now)] : [];
    const kids = kidIds.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(inArray(s.players.id, kidIds)) : [];
    const clubRows = req.clubs.length
      ? await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(inArray(s.clubs.id, req.clubs))
      : [];
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email, notifyEmail: row?.notifyEmail ?? true, notifyPush: row?.notifyPush ?? true, notifyReminders: row?.notifyReminders ?? true },
      clubIds: req.clubs,
      clubs: clubRows,
      activeClubId: a?.clubId ?? null,
      club,
      teams,
      canTransfer: !!a && all.some((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now)),
      isAdmin: !!a && can(a, "user:invite", { type: "club", clubId: a.clubId }, now),
      // M4: Stammdaten (Spieler/Kader) und Saisons/Teams; die Oberfläche blendet danach ein, der Server prüft weiter alles.
      canManagePlayers: !!a && can(a, "player:manage", { type: "club", clubId: a.clubId }, now),
      canManageTeams: !!a && can(a, "team:manage", { type: "club", clubId: a.clubId }, now),
      clubRoles: a?.clubRoles ?? [],
      staff: a?.staff ?? [],
      children: kidIds,
      /** Vornamen der eigenen Kinder bzw. des eigenen Spielers (für Auskunft und Einwilligung). */
      kids,
    };
  }

  /** Eigene Einstellung, kein Vereinsdatum: nur die eigene Zeile, kein Audit nötig. */
  @Patch("me/settings")
  async settings(@Body() body: unknown, @Req() req: any) {
    const input = parse(z.object({ notifyEmail: z.boolean().optional(), notifyPush: z.boolean().optional(), notifyReminders: z.boolean().optional() })
      .refine((v) => v.notifyEmail !== undefined || v.notifyPush !== undefined || v.notifyReminders !== undefined, "Mindestens ein Schalter"), body);
    const set = {
      ...(input.notifyEmail !== undefined && { notifyEmail: input.notifyEmail }),
      ...(input.notifyPush !== undefined && { notifyPush: input.notifyPush }),
      ...(input.notifyReminders !== undefined && { notifyReminders: input.notifyReminders }),
    };
    const [row] = await this.db.update(s.users).set(set).where(eq(s.users.id, req.user.id))
      .returning({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders });
    return row;
  }
}

/** M5: Vorlaufzeiten der Erinnerungen je Verein (Stunden, 0 = aus). Lesen alle im Verein, ändern nur mit `club:settings`. */
export const reminderSettingsSchema = z.object({
  rsvpHours: z.number().int().min(0).max(336),
  helperHours: z.number().int().min(0).max(336),
  openHours: z.number().int().min(0).max(336),
}).strict();

@ApiTags("club")
@Controller()
@UseGuards(AuthGuard)
export class ClubRemindersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("club/reminders")
  async get(@Req() req: any) {
    const a = requireActor(req);
    const [cs] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    return {
      rsvpHours: cs?.reminderRsvpHours ?? 48, helperHours: cs?.reminderHelperHours ?? 24, openHours: cs?.reminderOpenHours ?? 72,
      canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()),
    };
  }

  @Put("club/reminders")
  async set(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(reminderSettingsSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "reminders", ...v }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      const [cs] = await tx.update(s.clubSettings).set({ reminderRsvpHours: v.rsvpHours, reminderHelperHours: v.helperHours, reminderOpenHours: v.openHours })
        .where(eq(s.clubSettings.clubId, a.clubId)).returning();
      return { rsvpHours: cs!.reminderRsvpHours, helperHours: cs!.reminderHelperHours, openHours: cs!.reminderOpenHours, canEdit: true };
    });
  }
}
