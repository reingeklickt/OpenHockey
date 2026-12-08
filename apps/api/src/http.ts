import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { ZodTypeAny, z } from "zod";
import type { ActorContext } from "@openhockey/shared";

export function parse<T extends ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/** Ohne Vereinskontext (Konto ohne Rolle oder Header fehlt) gibt es keine Rechte. */
export function requireActor(req: { actor?: ActorContext | null }): ActorContext {
  if (!req.actor) throw new ForbiddenException();
  return req.actor;
}
