import { Inject, Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { getIP } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";
import { trustedProxies, type Config } from "./config";
import { CONFIG } from "./tokens";

/** Adresse der anfragenden Person hinter den vertrauten Proxys (`TRUSTED_PROXIES`), wie bei der Anmeldung. IPv6 zählt je /64. */
export function clientIp(req: Pick<Request, "headers" | "ip">, cfg: Config): string {
  return getIP(fromNodeHeaders(req.headers), { advanced: { ipAddress: { trustedProxies: trustedProxies(cfg) } } }) ?? req.ip ?? "?";
}

/** Grenzen für Seiten ohne Konto je Absenderadresse. Ohne das zählten hinter dem Web-Server alle als eine Person (F8). */
@Injectable()
export class PublicThrottlerGuard extends ThrottlerGuard {
  @Inject(CONFIG) private readonly cfg!: Config;
  protected override handleRequest(props: Parameters<ThrottlerGuard["handleRequest"]>[0]) {
    return super.handleRequest({ ...props, getTracker: (req) => `public:${clientIp(req as Request, this.cfg)}` });
  }
}
