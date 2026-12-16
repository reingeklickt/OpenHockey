import { formatLocal } from "@openhockey/shared";
import type { UserNoticeKind } from "@openhockey/db";

export const TYPE_DE = { training: "Training", game: "Spiel", tournament: "Turnier" } as const;

/** Inhalt einer Outbox-Zeile für Termin-Mails und Hinweise. Nur Vornamen von Kindern, keine Gesundheitsdaten, kein Token. */
export interface MailPayload {
  eventId?: string; teamName: string; type: keyof typeof TYPE_DE; startsAt: string; location: string; note?: string | null;
  timezone: string; count?: number; fromTeamName?: string; toTeamName?: string; effectiveAt?: string;
  freed?: { rsvps: number; helpers: number; rides: number }; changes?: string[]; oldStartsAt?: string; oldLocation?: string; children?: string[];
  /** M5: Dienst (Art, z. B. "Zeitnahme"); bei "Dein Dienst" mehrere möglich. */
  taskKind?: string; taskKinds?: string[];
  /** M5: Dienst ist noch zum Tausch angeboten. */
  offered?: boolean;
  /** M5: offene Plätze je Dienst ("Offene Dienste"). */
  open?: { kind: string; open: number }[];
  /** M5: Name des Kontos, das einen Dienst übernommen hat (wie im Helferplan sichtbar). */
  byName?: string;
  /** M5: Fahrgemeinschaft. */
  departurePlace?: string; departsAt?: string; forDriver?: boolean;
  /** M7: Vorname des Spielers, wenn die Mail an sein eigenes Konto geht (Text sagt dann "du"/"dich"). */
  selfName?: string;
  /** M12: Mitteilung (Titel und Text nur in der Mail, nie im Push), Absender, Ziel, Abstimmung. */
  announcementId?: string; title?: string; body?: string; from?: string; targetLabel?: string; pollQuestion?: string | null; closesAt?: string | null;
}

interface Ctx { fmt: (iso: string) => string; what: string; webUrl: string; extra: string }
type Text = { subject: string; body: string };

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} und ${xs[xs.length - 1]}`);
/** M7: "für Ben" an Eltern, "für dich" an Ben selbst (eigener Spieler zuerst). */
const forWhom = (p: MailPayload) => {
  const kids = p.children ?? [];
  if (!p.selfName || !kids.includes(p.selfName)) return list(kids) || "dein Kind";
  return list(["dich", ...kids.filter((k, i) => i !== kids.indexOf(p.selfName!))]);
};
/** M7: Die Mail betrifft nur den eigenen Spieler selbst. */
const onlySelf = (p: MailPayload) => !!p.selfName && (p.children ?? []).length === 1 && p.children![0] === p.selfName;
const ride = (p: MailPayload, c: Ctx) => `ab ${p.departurePlace ?? "?"}${p.departsAt ? `, ${c.fmt(p.departsAt)}` : ""}`;

/**
 * Alle Texte nach Art an einem Ort (M5). Eine fehlende Art fällt im Typecheck auf (`Record<MailKind, ...>`).
 * Systemmails (Einladungen, Hinweise an Admins) bleiben in `NotificationWorker.systemMail`, weil sie beim Versand Links erzeugen.
 */
export type EventMailKind = "event_created" | "event_updated" | "event_cancelled" | "player_transferred" | "player_left";
export type MailKind = EventMailKind | UserNoticeKind;

export const MAIL_TEXTS: Record<MailKind, (p: MailPayload, c: Ctx) => Text> = {
  event_created: (p, c) => p.count && p.count > 1
    ? { subject: `Neue Termine: ${c.what}`, body: `${p.count} neue Termine, wöchentlich ab ${c.fmt(p.startsAt)}.\nOrt: ${p.location}${c.extra}` }
    : { subject: `Neuer Termin: ${c.what}, ${c.fmt(p.startsAt)}`, body: `${c.what}\nWann: ${c.fmt(p.startsAt)}\nOrt: ${p.location}${c.extra}` },
  event_updated: (p, c) => ({
    subject: `Geändert: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: [`${c.what} wurde geändert.`, `Wann: ${c.fmt(p.startsAt)}${p.changes?.includes("time") && p.oldStartsAt ? ` (vorher ${c.fmt(p.oldStartsAt)})` : ""}`,
      `Ort: ${p.location}${p.changes?.includes("location") && p.oldLocation ? ` (vorher ${p.oldLocation})` : ""}`].join("\n") + c.extra,
  }),
  event_cancelled: (p, c) => ({ subject: `Abgesagt: ${c.what}, ${c.fmt(p.startsAt)}`, body: `${c.what} am ${c.fmt(p.startsAt)} (${p.location}) wurde abgesagt.${c.extra}` }),
  player_left: (p, c) => {
    const kid = p.children?.[0] ?? "Dein Kind";
    const f = p.freed;
    const reset = f && (f.rsvps || f.helpers || f.rides)
      ? `\nFür künftige Termine wurden ${f.rsvps} Zusagen, ${f.helpers} Helferdienste und ${f.rides} Mitfahrten zurückgesetzt.` : "";
    if (onlySelf(p)) return { subject: `Du bist nicht mehr im Team ${p.teamName}`, body: `Du bist ab ${c.fmt(p.effectiveAt ?? p.startsAt)} nicht mehr im Team ${p.teamName}.${reset}` };
    return { subject: `${kid} ist nicht mehr im Team ${p.teamName}`, body: `${kid} ist ab ${c.fmt(p.effectiveAt ?? p.startsAt)} nicht mehr im Team ${p.teamName}.${reset}` };
  },
  player_transferred: (p, c) => {
    const kid = p.children?.[0] ?? "Dein Kind";
    const f = p.freed;
    const reset = f && (f.rsvps || f.helpers || f.rides)
      ? `\nFür künftige Termine von ${p.fromTeamName} wurden ${f.rsvps} Zusagen, ${f.helpers} Helferdienste und ${f.rides} Mitfahrten zurückgesetzt.` : "";
    if (onlySelf(p)) return {
      subject: `Teamwechsel: Du wechselst zu ${p.toTeamName}`,
      body: `Du wechselst von ${p.fromTeamName} zu ${p.toTeamName}, ab ${c.fmt(p.effectiveAt ?? p.startsAt)}.${reset}\nBitte für die Termine des neuen Teams neu zu- oder absagen.`,
    };
    return {
      subject: `Teamwechsel: ${kid} wechselt zu ${p.toTeamName}`,
      body: `${kid} wechselt von ${p.fromTeamName} zu ${p.toTeamName}, ab ${c.fmt(p.effectiveAt ?? p.startsAt)}.${reset}\nBitte für die Termine des neuen Teams neu zu- oder absagen.`,
    };
  },

  // ---- M5: Erinnerungen ----
  reminder_rsvp: (p, c) => ({
    subject: `Zusage fehlt: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Für ${forWhom(p)} fehlt noch eine Zu- oder Absage.\n${c.what}\nWann: ${c.fmt(p.startsAt)}\nOrt: ${p.location}\nBitte kurz in der App antworten.`,
  }),
  reminder_helper: (p, c) => ({
    subject: `Dein Dienst: ${list(p.taskKinds ?? [])}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Erinnerung an deinen Helferdienst (${list(p.taskKinds ?? [])}).\n${c.what}\nWann: ${c.fmt(p.startsAt)}\nOrt: ${p.location}`
      + (p.offered ? "\nDu hast den Dienst zum Tausch angeboten, bisher hat ihn niemand übernommen. Bis dahin bist du eingeteilt." : ""),
  }),
  reminder_open: (p, c) => ({
    subject: `Offene Dienste: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Für ${c.what} am ${c.fmt(p.startsAt)} sind noch Dienste offen:\n${(p.open ?? []).map((o) => `- ${o.kind}: ${o.open} frei`).join("\n")}\nBitte besetzen.`,
  }),

  // ---- M5: Änderungen an Diensten und Fahrten ----
  helper_removed: (p, c) => ({
    subject: `Ausgetragen: ${p.taskKind ?? "Helferdienst"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Der Trainerstab hat dich aus dem Helferdienst „${p.taskKind ?? "?"}“ ausgetragen.\n${c.what}\nWann: ${c.fmt(p.startsAt)}\nDu musst diesen Dienst nicht übernehmen.`,
  }),
  helper_task_deleted: (p, c) => ({
    subject: `Dienst gestrichen: ${p.taskKind ?? "Helferdienst"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Der Helferdienst „${p.taskKind ?? "?"}“ zum Termin ${c.what} am ${c.fmt(p.startsAt)} wurde gestrichen. Du bist dafür nicht mehr eingeteilt.`,
  }),
  helper_reopened: (p, c) => ({
    subject: `Dienst wieder offen: ${p.taskKind ?? "Helferdienst"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Für den Helferdienst „${p.taskKind ?? "?"}“ zum Termin ${c.what} am ${c.fmt(p.startsAt)} hat sich jemand ausgetragen. Der Platz ist wieder frei.\nBitte neu besetzen.`,
  }),
  helper_taken: (p, c) => ({
    subject: `Dienst übernommen: ${p.taskKind ?? "Helferdienst"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Dein Helferdienst „${p.taskKind ?? "?"}“ zum Termin ${c.what} am ${c.fmt(p.startsAt)} wurde von ${p.byName ?? "einer anderen Person"} übernommen. Du bist dafür nicht mehr eingeteilt.`,
  }),
  helper_takeover: (p, c) => ({
    subject: `Dein Dienst: ${p.taskKind ?? "Helferdienst"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Du hast den Helferdienst „${p.taskKind ?? "?"}“ übernommen.\n${c.what}\nWann: ${c.fmt(p.startsAt)}\nOrt: ${p.location}`,
  }),
  carpool_deleted: (p, c) => p.forDriver
    ? { subject: `Fahrgemeinschaft gestrichen: ${c.what}, ${c.fmt(p.startsAt)}`, body: `Der Trainerstab hat deine Fahrgemeinschaft zum Termin ${c.what} am ${c.fmt(p.startsAt)} (${ride(p, c)}) gestrichen.` }
    : {
      subject: `Fahrgemeinschaft entfällt: ${c.what}, ${c.fmt(p.startsAt)}`,
      body: `Die Fahrgemeinschaft für ${forWhom(p)} zum Termin ${c.what} am ${c.fmt(p.startsAt)} (${ride(p, c)}) wurde gestrichen.\nBitte die Fahrt neu organisieren.`,
    },
  announcement: (p, c) => ({
    subject: `Mitteilung: ${p.title ?? ""}`,
    body: `${p.from ?? "Dein Verein"} an ${p.targetLabel ?? "den Verein"}:\n\n${p.title ?? ""}\n\n${p.body ?? ""}`
      + (p.pollQuestion ? `\n\nAbstimmung: ${p.pollQuestion}${p.closesAt ? ` (bis ${c.fmt(p.closesAt)})` : ""}\nAbstimmen in der App.` : ""),
  }),
  poll_reminder: (p, c) => ({
    subject: `Abstimmung endet bald: ${p.title ?? ""}`,
    body: `Die Abstimmung „${p.pollQuestion ?? p.title ?? ""}“ an ${p.targetLabel ?? "den Verein"} endet${p.closesAt ? ` am ${c.fmt(p.closesAt)}` : " bald"}. ${p.children?.length ? `Es fehlt noch eine Stimme für ${list(p.children)}.` : "Es fehlt noch deine Stimme."}`,
  }),
  carpool_rider_removed: (p, c) => ({
    subject: `Mitfahrt entfällt: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `${onlySelf(p) ? "Du wurdest" : `${list(p.children ?? []) || "Dein Kind"} wurde`} aus der Fahrgemeinschaft zum Termin ${c.what} am ${c.fmt(p.startsAt)} (${ride(p, c)}) ausgetragen.\nBitte die Fahrt neu organisieren.`,
  }),
};

export function renderMail(kind: string, p: MailPayload, webUrl: string): Text {
  const ctx: Ctx = {
    fmt: (iso) => formatLocal(new Date(iso), p.timezone),
    what: `${TYPE_DE[p.type] ?? "Termin"} ${p.teamName}`,
    webUrl,
    extra: p.note ? `\nHinweis: ${p.note}` : "",
  };
  // Unbekannte Art: wie bisher als Absage behandeln wäre irreführend, deshalb neutraler Text.
  const f = MAIL_TEXTS[kind as MailKind];
  return f ? f(p, ctx) : { subject: `Hinweis: ${ctx.what}`, body: `${ctx.what}\nWann: ${ctx.fmt(p.startsAt)}` };
}
