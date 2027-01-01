import { applyDecorators, UseGuards } from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";

/** Je Konto und Route in 15 Minuten. Großzügig: Niemand lädt im Alltag so oft herunter, ein Programm in einer Schleife schon. */
export const DOWNLOAD_LIMIT = 20;
/** Mehr als bei Downloads, weil jemand beim Anlegen der Übungen viele Bilder nacheinander hochlädt. */
export const IMAGE_LIMIT = 60;

/** #481: Grenze je Konto für Abrufe, die viel Rechenzeit kosten. Der Zähler steht in `app.module.ts`, `AuthGuard` muss davor laufen. */
export const CostlyRoute = (limit: number) => applyDecorators(UseGuards(ThrottlerGuard), Throttle({ default: { limit, ttl: 15 * 60_000 } }));
