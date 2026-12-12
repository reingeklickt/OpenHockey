import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, Post, Put, Req, Res, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { and, eq } from "drizzle-orm";
import type { Response } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { can, type ActorContext } from "@openhockey/shared";
import { loadActorContext, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { FEED_FUTURE_DAYS, FEED_LIMIT, FEED_PAST_DAYS, buildFeed } from "./calendar-feed";
import type { Config } from "./config";
import { eventsForActor } from "./event-access";
import { parse, requireActor } from "./http";
import { hashToken, isTokenFormat, newToken } from "./secret-token";
import { CONFIG, DB } from "./tokens";

const DAY_MS = 24 * 3600_000;
/** `last_fetched_at` höchstens so oft schreiben (Kalender-Apps rufen oft ab, das soll keine Schreiblast machen). */
const FETCH_STAMP_MS = 3600_000;
/** Abrufe je Abo-Link und Stunde (Grenze in app.module.ts). */
export const FEED_FETCH_LIMIT = 60;
export const FEED_FETCH_WINDOW_MS = 3600_000;

/** Abruf-Link aus dem Token: über die Web-Adresse, die `/api/*` an die API weiterreicht (next.config.mjs). */
export function feedUrls(webUrl: string, token: string) {
  const url = `${webUrl.replace(/\/+$/, "")}/api/calendar/${token}.ics`;
  return { url, webcalUrl: url.replace(/^https?:\/\//, "webcal://") };
}

/** Kein Bezug mehr zum Verein (alle Rollen, Kinder und der eigene Spieler weg): das Abo hat keinen Sinn mehr. */
const hasClubRelation = (a: ActorContext) => a.clubRoles.length > 0 || a.staff.length > 0 || a.children.length > 0 || a.ownPlayer !== null;

async function feedsEnabled(db: Db, clubId: string) {
  const [cs] = await db.select({ on: s.clubSettings.calendarFeedsEnabled }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return cs?.on ?? false;
}

/**
 * Öffentlicher Abruf für Kalender-Apps (ohne Anmeldung). Der geheime Token ist die einzige Sicherung.
 * Unbekannt, widerrufen, falsches Format, Verein hat das Abo abgeschaltet: überall dieselbe leere 404.
 */
@ApiTags("calendar")
@Controller()
export class CalendarFeedController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  @Get("calendar/:file")
  @UseGuards(ThrottlerGuard) // je Link FEED_FETCH_LIMIT pro Stunde, Zähler in app.module.ts
  async feed(@Param("file") file: string, @Req() req: any, @Res() res: Response) {
    const notFound = () => { res.status(404).setHeader("Cache-Control", "no-store"); res.end(); };
    const token = file.endsWith(".ics") ? file.slice(0, -4) : "";
    if (!isTokenFormat(token)) return notFound();
    const [feed] = await this.db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.tokenHash, hashToken(token)));
    if (!feed || !(await feedsEnabled(this.db, feed.clubId))) return notFound();
    // Rechte bei jedem Abruf neu: Kind gewechselt, 16 geworden, Verknüpfung gelöscht → sofort wirksam.
    const actor = await loadActorContext(this.db, feed.userId, feed.clubId);
    if (!hasClubRelation(actor)) {
      await this.db.delete(s.calendarFeeds).where(eq(s.calendarFeeds.id, feed.id));
      return notFound();
    }
    const now = new Date();
    const rows = await eventsForActor(this.db, actor, {
      now, endsFrom: new Date(now.getTime() - FEED_PAST_DAYS * DAY_MS), startsTo: new Date(now.getTime() + FEED_FUTURE_DAYS * DAY_MS), limit: FEED_LIMIT,
    });
    const [club] = await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, feed.clubId));
    const body = buildFeed(rows.map((r) => ({ ...r.event, teamName: r.teamName })), club!, this.cfg.WEB_URL);
    if (!feed.lastFetchedAt || now.getTime() - feed.lastFetchedAt.getTime() >= FETCH_STAMP_MS) {
      await this.db.update(s.calendarFeeds).set({ lastFetchedAt: now }).where(eq(s.calendarFeeds.id, feed.id));
    }
    // DTSTAMP/LAST-MODIFIED hängen nur an den Terminen, der Inhalt ist also stabil, solange sich nichts ändert.
    const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=900");
    if (req.headers["if-none-match"] === etag) { res.status(304).end(); return; }
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="openhockey.ics"');
    res.status(200).send(body);
  }
}

const enabledSchema = z.object({ enabled: z.boolean() }).strict();

/** Eigenes Abo verwalten (angemeldet, im gewählten Verein). Der Token wird nur beim Erzeugen einmal gezeigt. */
@ApiTags("calendar")
@Controller()
@UseGuards(AuthGuard)
export class CalendarSettingsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  @Get("me/calendar-feed")
  async get(@Req() req: any) {
    const a = requireActor(req);
    const [feed] = await this.db.select({ createdAt: s.calendarFeeds.createdAt, lastFetchedAt: s.calendarFeeds.lastFetchedAt }).from(s.calendarFeeds)
      .where(and(eq(s.calendarFeeds.userId, a.userId), eq(s.calendarFeeds.clubId, a.clubId)));
    return {
      enabled: await feedsEnabled(this.db, a.clubId),
      canEditClub: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()),
      exists: !!feed, createdAt: feed?.createdAt ?? null, lastFetchedAt: feed?.lastFetchedAt ?? null,
    };
  }

  /** Erzeugt den Link oder ersetzt ihn (der alte stirbt sofort). */
  @Post("me/calendar-feed")
  async create(@Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "calendar:subscribe", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    if (!(await feedsEnabled(this.db, a.clubId))) throw new ConflictException("Der Verein hat das Kalender-Abo nicht freigegeben");
    const token = newToken();
    const tokenHash = hashToken(token);
    const replaced = await writeWithAudit(this.db, a, "calendar:subscribe", { op: "create" }, async (tx) => {
      const [old] = await tx.select({ id: s.calendarFeeds.id }).from(s.calendarFeeds)
        .where(and(eq(s.calendarFeeds.userId, a.userId), eq(s.calendarFeeds.clubId, a.clubId)));
      await tx.insert(s.calendarFeeds).values({ userId: a.userId, clubId: a.clubId, tokenHash })
        .onConflictDoUpdate({ target: [s.calendarFeeds.userId, s.calendarFeeds.clubId], set: { tokenHash, createdAt: new Date(), lastFetchedAt: null } });
      return !!old;
    });
    return { ...feedUrls(this.cfg.WEB_URL, token), replaced };
  }

  @Delete("me/calendar-feed")
  @HttpCode(204)
  async revoke(@Req() req: any) {
    const a = requireActor(req);
    await writeWithAudit(this.db, a, "calendar:subscribe", { op: "revoke" }, (tx) =>
      tx.delete(s.calendarFeeds).where(and(eq(s.calendarFeeds.userId, a.userId), eq(s.calendarFeeds.clubId, a.clubId))));
  }

  /** Vereinsschalter (D1 = A): Standard aus. Abschalten lässt die Links bestehen, sie antworten nur 404. */
  @Put("club/calendar-feeds")
  async setEnabled(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const { enabled } = parse(enabledSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "calendar_feeds", enabled }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ calendarFeedsEnabled: enabled }).where(eq(s.clubSettings.clubId, a.clubId));
      return { enabled };
    });
  }
}

