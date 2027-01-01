import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { IncomingHttpHeaders } from "node:http";
import type { ActorContext, ModuleId } from "@openhockey/shared";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq } from "drizzle-orm";
import { loadActorContext, schema as s, type Db } from "@openhockey/db";
import { ACCOUNT_KEY, MODULE_KEY, MODULE_OFF_TEXT, PASSWORD_ONLY_TEXT } from "./module-key";
import type { Auth } from "./auth";
import { sessionScope, type SessionScope } from "./office";
import { checkSwitch } from "./role-switch";
import type { Config } from "./config";
import { AUTH, CONFIG, DB } from "./tokens";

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
  /** M26: Anmeldung mit dem Vereinskonto (gilt nur für diesen Verein), sonst `null`. */
  office: SessionScope["office"];
  /** Alle Vereine, für die die Sitzung gilt, auch ohne gewählten Verein. */
  clubs: string[];
  actor: ActorContext | null;
  needsClubChoice?: boolean;
}

/** Prüft Session (Better Auth) und lädt den Rechte-Kontext pro Anfrage, ohne Cache. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AUTH) private readonly auth: Auth, @Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new UnauthorizedException();
    const user = session.user;

    const scope = await sessionScope(this.db, user.id, session.session);
    if (!scope) throw new UnauthorizedException();
    if (scope.office && this.reflector.getAllAndOverride<boolean | undefined>(ACCOUNT_KEY, [ctx.getHandler(), ctx.getClass()])) throw new ForbiddenException(PASSWORD_ONLY_TEXT);
    const clubs = scope.clubs;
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
    const switched = switchedFrom ? await checkSwitch(this.db, this.cfg, switchedFrom, clubs) : undefined;
    if (switched === null) throw new UnauthorizedException();
    req.switchedFrom = switchedFrom;
    req.office = scope.office;
    req.clubs = clubs;
    req.needsClubChoice = !clubId && clubs.length > 1;
    req.actor = clubId ? await loadActorContext(this.db, user.id, clubId, { ignoreMfa: switched?.ignoreMfa }) : null;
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
}
