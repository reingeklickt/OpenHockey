import { ArgumentsHost, Catch, HttpException } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Request, Response } from "express";
import { LOCALE_COOKIE, pickLocale, translateServerText, type Locale } from "@openhockey/shared";

/** Sprache einer Anfrage: Cookie der Web-App vor Browsersprache vor Deutsch (wie in der Web-App). */
export function requestLocale(req: Pick<Request, "headers">): Locale {
  const cookie = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${LOCALE_COOKIE}=`))?.slice(LOCALE_COOKIE.length + 1);
  const accept = req.headers["accept-language"];
  return pickLocale(cookie, Array.isArray(accept) ? accept[0] : accept);
}

/** Übersetzt `message` und `details` eines Fehlerkörpers, alle anderen Felder bleiben. */
export function translateBody(body: unknown, locale: Locale): unknown {
  if (locale === "de" || !body || typeof body !== "object") return typeof body === "string" ? translateServerText(body, locale) : body;
  const b = { ...(body as Record<string, unknown>) };
  const tr = (v: unknown) => (typeof v === "string" ? translateServerText(v, locale) : v);
  if (typeof b.message === "string") b.message = tr(b.message);
  else if (Array.isArray(b.message)) b.message = b.message.map(tr);
  if (Array.isArray(b.details)) b.details = b.details.map(tr);
  return b;
}

/**
 * v0.9.0 Teil C: Fehlermeldungen in der Sprache der Person. Die API wirft weiter deutsche Texte; nur die Antwort wird übersetzt.
 * Bei Deutsch und bei Fehlern ohne HTTP-Status (500er) bleibt alles wie bisher (Standardfilter von Nest).
 */
@Catch()
export class I18nExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() === "http" && exception instanceof HttpException) {
      const ctx = host.switchToHttp();
      const req = ctx.getRequest<Request>();
      const locale = requestLocale(req);
      if (locale !== "de") {
        const res = ctx.getResponse<Response>();
        const raw = exception.getResponse();
        const body = typeof raw === "string" ? { statusCode: exception.getStatus(), message: raw } : raw;
        if (!res.headersSent) res.status(exception.getStatus()).json(translateBody(body, locale));
        return;
      }
    }
    super.catch(exception, host);
  }
}
