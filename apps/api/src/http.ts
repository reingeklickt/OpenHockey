import { BadRequestException, ForbiddenException, ParseUUIDPipe } from "@nestjs/common";
import { ZodIssueCode, type ZodErrorMap, type ZodTypeAny, type z } from "zod";
import type { ActorContext } from "@openhockey/shared";

/**
 * Deutsche Texte für die Zod-Standardmeldungen. Eigene Meldungen aus den Schemas (z. B. "Ende muss nach dem Beginn liegen") bleiben unverändert,
 * denn Zod nutzt die Fehlerkarte nur, wenn das Schema keinen eigenen Text setzt. Die Web-App zeigt die Details an.
 */
export const germanErrorMap: ZodErrorMap = (issue, ctx) => {
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      return { message: issue.received === "undefined" ? "Pflichtfeld fehlt" : "Ungültiger Wert" };
    case ZodIssueCode.too_small:
      if (issue.type === "string") return { message: Number(issue.minimum) <= 1 ? "Darf nicht leer sein" : `Mindestens ${issue.minimum} Zeichen` };
      if (issue.type === "array") return { message: `Mindestens ${issue.minimum} Einträge` };
      return { message: `Mindestens ${issue.minimum}` };
    case ZodIssueCode.too_big:
      if (issue.type === "string") return { message: `Höchstens ${issue.maximum} Zeichen` };
      if (issue.type === "array") return { message: `Höchstens ${issue.maximum} Einträge` };
      return { message: `Höchstens ${issue.maximum}` };
    case ZodIssueCode.invalid_string:
      if (issue.validation === "email") return { message: "Ungültige E-Mail-Adresse" };
      if (issue.validation === "uuid") return { message: "Ungültige ID" };
      if (issue.validation === "url") return { message: "Ungültige Adresse" };
      return { message: "Ungültiges Format" };
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_literal:
    case ZodIssueCode.invalid_union:
    case ZodIssueCode.invalid_union_discriminator:
      // Ein eigener Text am Schema (z. B. bei der Positivliste der Gruppenrechte) kommt als defaultError an und hat Vorrang
      // vor dem allgemeinen Text; nur Zods englische Standardtexte werden ersetzt (#68).
      return { message: /^(Invalid|Expected)/.test(ctx.defaultError) ? "Ungültige Auswahl" : ctx.defaultError };
    case ZodIssueCode.invalid_date:
      return { message: "Ungültiges Datum" };
    case ZodIssueCode.unrecognized_keys:
      return { message: "Unbekannte Felder" };
    default:
      return { message: issue.message ?? ctx.defaultError };
  }
};

export function parse<T extends ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body, { errorMap: germanErrorMap });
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
