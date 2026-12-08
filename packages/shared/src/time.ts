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
