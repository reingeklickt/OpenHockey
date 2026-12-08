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
