/** Zeitzonen-Hilfen ohne Fremdbibliothek. Termine liegen als UTC-Zeitpunkt in der Datenbank. */

function offsetMs(at: Date, tz: string): number {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Verschiebt um ganze Kalendertage und behält die Uhrzeit in `tz` (auch über die Zeitumstellung). */
export function addDaysKeepLocalTime(at: Date, days: number, tz: string): Date {
  const local = new Date(at.getTime() + offsetMs(at, tz));
  const guess = Date.UTC(
    local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days,
    local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds(),
  );
  let utc = guess - offsetMs(new Date(guess), tz);
  utc = guess - offsetMs(new Date(utc), tz);
  return new Date(utc);
}

export function formatLocal(at: Date, tz: string, locale = "de-DE"): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(at);
}

/** "2026-12-13T09:30" (Uhrzeit in `tz`, wie ein Browser-Feld datetime-local) -> UTC-Zeitpunkt. */
export function localToUtc(local: string, tz: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) throw new Error(`Ungültige Zeit: ${local}`);
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  let utc = guess - offsetMs(new Date(guess), tz);
  utc = guess - offsetMs(new Date(utc), tz);
  return new Date(utc);
}

/** UTC-Zeitpunkt -> "YYYY-MM-DDTHH:mm" in `tz` (für datetime-local). */
export function utcToLocal(at: Date, tz: string): string {
  return new Date(at.getTime() + offsetMs(at, tz)).toISOString().slice(0, 16);
}

/** Kalendertag (YYYY-MM-DD) eines Zeitpunkts in der Zeitzone `tz`. */
export function localDate(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Kalendertag `days` Tage vor `day` (JJJJ-MM-TT). Rechnet nur mit dem Datum, eine Zeitumstellung verschiebt also nichts. */
export const dayBefore = (day: string, days: number): string => new Date(Date.parse(`${day}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/** M5: Erinnerungen werden in Vereinszeit zwischen 08:00 und 19:00 fällig und dürfen bis 21:00 gesendet werden. */
export const REMINDER_DUE_WINDOW = { from: "08:00", to: "19:00" } as const;
export const REMINDER_SEND_WINDOW = { from: "08:00", to: "21:00" } as const;
/** Näher als so viele Millisekunden vor Beginn geht keine Erinnerung mehr raus. */
export const REMINDER_MIN_LEAD_MS = 2 * 3600_000;

/**
 * Fälligkeit einer Erinnerung: `startsAt - leadHours`, in Vereinszeit in das Fenster 08:00 bis 19:00 geschoben, und zwar
 * immer früher, nie später (06:00 wird 19:00 am Vortag, 22:00 wird 19:00 am selben Tag). `null`, wenn die Erinnerung aus ist (Vorlauf 0).
 */
export function reminderDueAt(startsAt: Date, leadHours: number, tz: string): Date | null {
  if (!(leadHours > 0)) return null;
  const raw = new Date(startsAt.getTime() - leadHours * 3600_000);
  const local = utcToLocal(raw, tz); // YYYY-MM-DDTHH:mm
  const day = local.slice(0, 10), hm = local.slice(11, 16);
  if (hm >= REMINDER_DUE_WINDOW.from && hm <= REMINDER_DUE_WINDOW.to) return raw;
  if (hm > REMINDER_DUE_WINDOW.to) return localToUtc(`${day}T${REMINDER_DUE_WINDOW.to}`, tz);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const prev = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  return localToUtc(`${prev}T${REMINDER_DUE_WINDOW.to}`, tz);
}

/** Darf jetzt eine Erinnerung zu einem Termin mit Beginn `startsAt` raus? Nur 08:00 bis 21:00 Vereinszeit und mehr als 2 h vor Beginn. */
export function isSendableNow(now: Date, startsAt: Date, tz: string): boolean {
  if (startsAt.getTime() - now.getTime() <= REMINDER_MIN_LEAD_MS) return false;
  const hm = utcToLocal(now, tz).slice(11, 16);
  return hm >= REMINDER_SEND_WINDOW.from && hm < REMINDER_SEND_WINDOW.to;
}
