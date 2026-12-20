import { BadRequestException, ForbiddenException, ParseUUIDPipe } from "@nestjs/common";
import type { z } from "zod";
import type { ActorContext } from "@openhockey/shared";

/**
 * Deutsche Texte für die Zod-Standardmeldungen. Eigene Meldungen aus den Schemas (z. B. "Ende muss nach dem Beginn liegen" oder die
 * Positivliste der Gruppenrechte, #68) haben in Zod 4 Vorrang vor dieser Karte, sie wird nur für Zods englische Standardtexte gefragt.
 * Die Web-App zeigt die Details an.
 */
export const germanErrorMap: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case "invalid_type":
      if (issue.input === undefined) return "Pflichtfeld fehlt";
      return issue.expected === "date" ? "Ungültiges Datum" : "Ungültiger Wert";
    case "too_small":
      if (issue.origin === "string") return Number(issue.minimum) <= 1 ? "Darf nicht leer sein" : `Mindestens ${issue.minimum} Zeichen`;
      if (issue.origin === "array" || issue.origin === "set") return `Mindestens ${issue.minimum} Einträge`;
      return `Mindestens ${issue.minimum}`;
    case "too_big":
      if (issue.origin === "string") return `Höchstens ${issue.maximum} Zeichen`;
      if (issue.origin === "array" || issue.origin === "set") return `Höchstens ${issue.maximum} Einträge`;
      return `Höchstens ${issue.maximum}`;
    case "invalid_format":
      if (issue.format === "email") return "Ungültige E-Mail-Adresse";
      if (issue.format === "uuid" || issue.format === "guid") return "Ungültige ID";
      if (issue.format === "url") return "Ungültige Adresse";
      return "Ungültiges Format";
    case "invalid_value":
    case "invalid_union":
      // Zod 4 meldet ein fehlendes Auswahlfeld (enum, literal) nicht mehr als invalid_type (QA v0.8.1 ISSUE-002).
      return issue.input === undefined ? "Pflichtfeld fehlt" : "Ungültige Auswahl";
    case "unrecognized_keys":
      return "Unbekannte Felder";
    default:
      return undefined;
  }
};

/** `field`: Name für Einzelwerte aus Pfad oder Query (z. B. „attempt“), damit die Meldung sagt, welcher Wert falsch ist. */
export function parse<T extends z.ZodType>(schema: T, body: unknown, field?: string): z.output<T> {
  const r = schema.safeParse(body, { error: germanErrorMap });
  if (!r.success) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: r.error.issues.map((i) => {
    const path = i.path.length ? i.path.join(".") : field;
    return path ? `${path}: ${i.message}` : i.message;
  }) });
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
