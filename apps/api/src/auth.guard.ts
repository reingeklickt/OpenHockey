import { BadRequestException, CanActivate, ExecutionContext, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { ModuleId } from "@openhockey/shared";
import { fromNodeHeaders } from "better-auth/node";
import { clubsOf, loadActorContext, type Db } from "@openhockey/db";
import { MODULE_KEY, MODULE_OFF_TEXT } from "./module-key";
import type { Auth } from "./auth";
import { AUTH, DB } from "./tokens";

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
    req.clubs = clubs;
    req.needsClubChoice = !clubId && clubs.length > 1;
    req.actor = clubId ? await loadActorContext(this.db, user.id, clubId) : null;
    // M11: Endpunkte eines ausgeschalteten Moduls gibt es für diesen Verein nicht (Daten bleiben erhalten).
    const mod = this.reflector.getAllAndOverride<ModuleId | undefined>(MODULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (mod && req.actor && !req.actor.modules.has(mod)) throw new NotFoundException(MODULE_OFF_TEXT);
    return true;
  }

  /** Vereine der Person aus der einen Quelle `club_people` (Rolle, Trainerstab, laufende Elternverknüpfung, eigener Spieler, laufende Gruppe). */
  private async clubsOfUser(userId: string): Promise<string[]> {
    return clubsOf(this.db, userId);
  }
}
