import { BadRequestException, CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { fromNodeHeaders } from "better-auth/node";
import { schema as s, loadActorContext, type Db } from "@openhockey/db";
import type { Auth } from "./auth";
import { AUTH, DB } from "./tokens";

/** Prüft Session (Better Auth) und lädt den Rechte-Kontext pro Anfrage, ohne Cache. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AUTH) private readonly auth: Auth, @Inject(DB) private readonly db: Db) {}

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
    req.clubs = clubs;
    req.needsClubChoice = !clubId && clubs.length > 1;
    req.actor = clubId ? await loadActorContext(this.db, user.id, clubId) : null;
    return true;
  }

  private async clubsOfUser(userId: string): Promise<string[]> {
    const a = await this.db.select({ id: s.clubRoles.clubId }).from(s.clubRoles).where(eq(s.clubRoles.userId, userId));
    const b = await this.db
      .select({ id: s.teams.clubId }).from(s.staffAssignments)
      .innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId)).where(eq(s.staffAssignments.userId, userId));
    const c = await this.db
      .select({ id: s.players.clubId }).from(s.parentPlayerLinks)
      .innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId))
      // Beendete Verknüpfungen (Person entfernt, Kind anonymisiert) machen niemanden mehr zum Mitglied des Vereins.
      .where(and(eq(s.parentPlayerLinks.parentUserId, userId), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, new Date()))));
    const d = await this.db.select({ id: s.players.clubId }).from(s.players).where(eq(s.players.userId, userId));
    return [...new Set([...a, ...b, ...c, ...d].map((r) => r.id))];
  }
}
