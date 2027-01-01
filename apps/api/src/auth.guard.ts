import { BadRequestException, CanActivate, ExecutionContext, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { IncomingHttpHeaders } from "node:http";
import type { ActorContext, ModuleId } from "@openhockey/shared";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq } from "drizzle-orm";
import { clubsOf, loadActorContext, schema as s, type Db } from "@openhockey/db";
import { MODULE_KEY, MODULE_OFF_TEXT } from "./module-key";
import type { Auth } from "./auth";
import { AUTH, DB } from "./tokens";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Team-ID aus der Adresse: jede Route `teams/:id…` und jede mit `:teamId`. */
export function teamIdOf(req: { route?: { path?: unknown }; params?: Record<string, unknown> }): string | null {
  const path = req.route?.path;
  const id = req.params?.teamId ?? (typeof path === "string" && path.startsWith("/teams/:id") ? req.params?.id : undefined);
  return typeof id === "string" && UUID.test(id) ? id : null;
}

/** Anfrage hinter dem `AuthGuard`. */
export interface SignedInRequest {
  headers: IncomingHttpHeaders;
  user: { id: string; twoFactorEnabled?: boolean | null };
  sessionId: string;
  /** Rollenwechsel im Testsystem: Sitzung der Admin-Person, sonst `null`. */
  switchedFrom: string | null;
  /** Alle Vereine der Person, auch ohne gewählten Verein. */
  clubs: string[];
  actor: ActorContext | null;
  needsClubChoice?: boolean;
}

/** Prüft Session (Better Auth) und lädt den Rechte-Kontext pro Anfrage, ohne Cache. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AUTH) private readonly auth: Auth, @Inject(DB) private readonly db: Db, @Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new UnauthorizedException();
    const user = session.user;

    const clubs = await this.clubsOfUser(user.id);
    const wanted = req.header("x-club-id") as string | undefined;
    let clubId: string | undefined;
    if (wanted) {
      if (!clubs.includes(wanted)) throw new BadRequestException("Kein Zugang zu diesem Verein");
      clubId = wanted;
    } else if (clubs.length === 1) clubId = clubs[0];
    // Mehrere Vereine ohne Header: kein Kontext. /me funktioniert (liefert die Vereinsliste), alles andere antwortet 400 (requireActor).
    req.user = user;
    req.sessionId = session.session.id;
    const switchedFrom = session.session.switchedFrom ?? null;
    req.switchedFrom = switchedFrom;
    req.clubs = clubs;
    req.needsClubChoice = !clubId && clubs.length > 1;
    req.actor = clubId ? await loadActorContext(this.db, user.id, clubId, { ignoreMfa: !!switchedFrom && await this.hasSecondFactor(switchedFrom) }) : null;
    // M11: Endpunkte eines ausgeschalteten Moduls gibt es für diesen Verein nicht (Daten bleiben erhalten).
    const mod = this.reflector.getAllAndOverride<ModuleId | undefined>(MODULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (mod && req.actor && !req.actor.modules.has(mod)) throw new NotFoundException(MODULE_OFF_TEXT);
    // Ein vereinsweites Recht passt in `can()` zu jeder Team-ID, weil der Verein der Ressource vom Aufrufer kommt. Deshalb hier zentral:
    // Teams anderer Vereine gibt es nicht. Ungültige IDs lehnt die Route selbst ab (400).
    const teamId = req.actor ? teamIdOf(req) : null;
    if (teamId) {
      const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, req.actor.clubId)));
      if (!team) throw new NotFoundException();
    }
    return true;
  }

  /** Rollenwechsel im Testsystem: Der zweite Faktor der Admin-Person zählt auch im Testkonto, sonst ruhten dort Rechte. */
  private async hasSecondFactor(sessionId: string): Promise<boolean> {
    const [u] = await this.db.select({ on: s.users.twoFactorEnabled }).from(s.sessions).innerJoin(s.users, eq(s.users.id, s.sessions.userId)).where(eq(s.sessions.id, sessionId));
    return !!u?.on;
  }

  /** Vereine der Person aus der einen Quelle `club_people` (Rolle, Trainerstab, laufende Elternverknüpfung, eigener Spieler, laufende Gruppe). */
  private async clubsOfUser(userId: string): Promise<string[]> {
    return clubsOf(this.db, userId);
  }
}
