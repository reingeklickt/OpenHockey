import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { ZodTypeAny, z } from "zod";
import type { ActorContext } from "@openhockey/shared";

export function parse<T extends ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)) });
  return r.data;
}

/** Ohne Vereinskontext (Konto ohne Rolle oder Header fehlt) gibt es keine Rechte. */
export function requireActor(req: { actor?: ActorContext | null; needsClubChoice?: boolean }): ActorContext {
  if (!req.actor && req.needsClubChoice) throw new BadRequestException("Mehrere Vereine: bitte einen Verein wählen (Header X-Club-Id)");
  if (!req.actor) throw new ForbiddenException();
  return req.actor;
}

/** Postgres-Fehlercode (auch wenn Drizzle den Fehler einpackt). */
export function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code ?? err?.cause?.code;
}
