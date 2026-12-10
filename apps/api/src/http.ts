import { BadRequestException, ForbiddenException, ParseUUIDPipe } from "@nestjs/common";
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

/** Einheitliches Fehlerformat für fachliche 400er (wie bei Zod-Fehlern). */
export function invalidInput(message: string): BadRequestException {
  return new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [message] });
}

/** UUID-Prüfung für Pfad- und Query-Parameter mit deutscher Fehlermeldung. */
export const uuidPipe = () => new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Ungültige ID"] }) });

/** Strikte UUID-Prüfung für Werte, die nicht über Pfad-Pipes laufen (z. B. optionale Query-Parameter). */
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
