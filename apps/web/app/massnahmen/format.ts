import { appLocale } from "../../lib/locale";

/** Kalendertag (JJJJ-MM-TT) ohne Zeitzonenverschiebung anzeigen; Zeitraum als „von – bis“, ein Tag nur einmal. */
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
export const dateRange = (from: string, to: string) => (from === to ? dayText(from) : `${dayText(from)} – ${dayText(to)}`);
export const dayLabel = dayText;
