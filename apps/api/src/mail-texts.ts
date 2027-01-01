import { formatLocal, intlLocale, translateServerText, type Locale } from "@openhockey/shared";
import type { UserNoticeKind } from "@openhockey/db";

export const TYPE_DE = { training: "Training", game: "Spiel", tournament: "Turnier" } as const;
/** v0.9.0 Teil C: Terminarten je Sprache (Mail, Push, Kalender-Abo). */
export const TYPE_L: Record<Locale, Record<keyof typeof TYPE_DE, string>> = { de: TYPE_DE, en: { training: "Practice", game: "Game", tournament: "Tournament" } };

/** M26: steht vor dem Link an jedem Termin im Vereinskalender beim Anbieter. */
export const CALENDAR_HINT: Record<Locale, string> = { de: "Änderungen nur in OpenHockey", en: "Changes are made in OpenHockey only" };

/** Inhalt einer Outbox-Zeile für Termin-Mails und Hinweise. Nur Vornamen von Kindern, keine Gesundheitsdaten, kein Token. */
export interface MailPayload {
  eventId?: string; teamName: string; type: keyof typeof TYPE_DE; startsAt: string; location: string; note?: string | null;
  timezone: string; count?: number; fromTeamName?: string; toTeamName?: string; effectiveAt?: string;
  freed?: { rsvps: number; helpers: number; rides: number }; changes?: string[]; oldStartsAt?: string; oldLocation?: string; children?: string[];
  /** M23: mehrere Termine auf einmal geändert (Zahl in `count`). */
  updates?: { type: keyof typeof TYPE_DE; startsAt: string; location: string; changes: string[]; oldStartsAt: string; oldLocation: string }[];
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
  /** v0.9.0 Teil D: Durchgang eines Fragebogens (Titel steht in `title`, Schluss in `closesAt`). */
  surveyRoundId?: string;
  /** #49: Team, dessen Videos zu prüfen sind (Zahl in `count`, Frist in `closesAt`, Vorname in `children`). */
  teamId?: string;
  /** #49: Im Team verwaltet niemand Videos, der Hinweis geht an die Admins. */
  unassigned?: boolean;
  /** Die Person sieht den Termin nicht mehr, der Link führt zu den eigenen Terminen. */
  withoutAccess?: boolean;
}

interface Ctx { fmt: (iso: string) => string; what: string; webUrl: string; extra: string }
type Text = { subject: string; body: string };

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} und ${xs[xs.length - 1]}`);
/** M23: eine Zeile je geändertem Termin. */
const changedLines = (updates: NonNullable<MailPayload["updates"]>, c: Ctx, l: Locale) => updates.map((u) => {
  const before = l === "en" ? "before" : "vorher";
  return `- ${TYPE_L[l][u.type]}, ${c.fmt(u.startsAt)}${u.changes.includes("time") ? ` (${before} ${c.fmt(u.oldStartsAt)})` : ""}, ${u.location}${u.changes.includes("location") ? ` (${before} ${u.oldLocation})` : ""}`;
});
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
  event_updated: (p, c) => (p.updates && p.updates.length > 1 ? {
    subject: `Geändert: ${p.updates.length} Termine ${p.teamName}`,
    body: [`${p.updates.length} Termine von ${p.teamName} wurden geändert:`, ...changedLines(p.updates, c, "de")].join("\n"),
  } : {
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
  survey_open: (p, c) => ({
    subject: `Fragebogen: ${p.title ?? ""}`,
    body: `Neuer Fragebogen an ${p.teamName}: „${p.title ?? ""}“${p.children?.length ? ` für ${forWhom(p)}` : ""}.${p.closesAt ? `\nOffen bis ${c.fmt(p.closesAt)}.` : ""}\nAntworten in der App.`,
  }),
  survey_reminder: (p, c) => ({
    subject: `Fragebogen offen: ${p.title ?? ""}`,
    body: `Der Fragebogen „${p.title ?? ""}“ an ${p.teamName} ist noch offen${p.closesAt ? ` bis ${c.fmt(p.closesAt)}` : ""}. Es fehlt noch eine Antwort ${p.children?.length ? `für ${forWhom(p)}` : "von dir"}.`,
  }),
  video_review: (p, c) => ({
    subject: `Videos prüfen: ${p.teamName}`,
    body: `Die Einwilligung zu Video-Aufnahmen für ${list(p.children ?? []) || "ein Kind"} liegt nicht mehr vor. Bitte ${p.count === 1 ? "ein Video" : `${p.count ?? 0} Videos`} von ${p.teamName} prüfen: Ist das Kind nicht zu erkennen, durch eine geschnittene Fassung ersetzen oder löschen?${p.closesAt ? `\nOhne Entscheidung wird ein Video am ${c.fmt(p.closesAt)} gesperrt.` : ""}${p.unassigned ? "\nIm Team verwaltet gerade niemand Videos. Bitte dort einen Trainer eintragen, der entscheidet." : ""}`,
  }),
  carpool_rider_removed: (p, c) => ({
    subject: `Mitfahrt entfällt: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `${onlySelf(p) ? "Du wurdest" : `${list(p.children ?? []) || "Dein Kind"} wurde`} aus der Fahrgemeinschaft zum Termin ${c.what} am ${c.fmt(p.startsAt)} (${ride(p, c)}) ausgetragen.\nBitte die Fahrt neu organisieren.`,
  }),
};

// ---- v0.9.0 Teil C: dieselben Texte auf Englisch (Konto-Sprache des Empfängers). Eine fehlende Art fällt im Typecheck auf. ----
const listEn = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const forWhomEn = (p: MailPayload) => {
  const kids = p.children ?? [];
  if (!p.selfName || !kids.includes(p.selfName)) return listEn(kids) || "your child";
  return listEn(["you", ...kids.filter((k, i) => i !== kids.indexOf(p.selfName!))]);
};
const rideEn = (p: MailPayload, c: Ctx) => `from ${p.departurePlace ?? "?"}${p.departsAt ? `, ${c.fmt(p.departsAt)}` : ""}`;
const resetEn = (p: MailPayload, from?: string) => {
  const f = p.freed;
  return f && (f.rsvps || f.helpers || f.rides)
    ? `\nFor upcoming events${from ? ` of ${from}` : ""}, ${f.rsvps} replies, ${f.helpers} helper duties and ${f.rides} rides were reset.` : "";
};

export const MAIL_TEXTS_EN: Record<MailKind, (p: MailPayload, c: Ctx) => Text> = {
  event_created: (p, c) => p.count && p.count > 1
    ? { subject: `New events: ${c.what}`, body: `${p.count} new events, weekly from ${c.fmt(p.startsAt)}.\nWhere: ${p.location}${c.extra}` }
    : { subject: `New event: ${c.what}, ${c.fmt(p.startsAt)}`, body: `${c.what}\nWhen: ${c.fmt(p.startsAt)}\nWhere: ${p.location}${c.extra}` },
  event_updated: (p, c) => (p.updates && p.updates.length > 1 ? {
    subject: `Changed: ${p.updates.length} events ${p.teamName}`,
    body: [`${p.updates.length} events of ${p.teamName} were changed:`, ...changedLines(p.updates, c, "en")].join("\n"),
  } : {
    subject: `Changed: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: [`${c.what} was changed.`, `When: ${c.fmt(p.startsAt)}${p.changes?.includes("time") && p.oldStartsAt ? ` (before: ${c.fmt(p.oldStartsAt)})` : ""}`,
      `Where: ${p.location}${p.changes?.includes("location") && p.oldLocation ? ` (before: ${p.oldLocation})` : ""}`].join("\n") + c.extra,
  }),
  event_cancelled: (p, c) => ({ subject: `Cancelled: ${c.what}, ${c.fmt(p.startsAt)}`, body: `${c.what} on ${c.fmt(p.startsAt)} (${p.location}) was cancelled.${c.extra}` }),
  player_left: (p, c) => {
    const kid = p.children?.[0] ?? "Your child";
    if (onlySelf(p)) return { subject: `You are no longer on the team ${p.teamName}`, body: `From ${c.fmt(p.effectiveAt ?? p.startsAt)} you are no longer on the team ${p.teamName}.${resetEn(p)}` };
    return { subject: `${kid} is no longer on the team ${p.teamName}`, body: `From ${c.fmt(p.effectiveAt ?? p.startsAt)}, ${kid} is no longer on the team ${p.teamName}.${resetEn(p)}` };
  },
  player_transferred: (p, c) => {
    const kid = p.children?.[0] ?? "Your child";
    const again = "\nPlease reply again to the events of the new team.";
    if (onlySelf(p)) return {
      subject: `Team change: you are moving to ${p.toTeamName}`,
      body: `You are moving from ${p.fromTeamName} to ${p.toTeamName}, from ${c.fmt(p.effectiveAt ?? p.startsAt)}.${resetEn(p, p.fromTeamName)}${again}`,
    };
    return {
      subject: `Team change: ${kid} is moving to ${p.toTeamName}`,
      body: `${kid} is moving from ${p.fromTeamName} to ${p.toTeamName}, from ${c.fmt(p.effectiveAt ?? p.startsAt)}.${resetEn(p, p.fromTeamName)}${again}`,
    };
  },
  reminder_rsvp: (p, c) => ({
    subject: `Reply missing: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `A reply for ${forWhomEn(p)} is still missing.\n${c.what}\nWhen: ${c.fmt(p.startsAt)}\nWhere: ${p.location}\nPlease reply in the app.`,
  }),
  reminder_helper: (p, c) => ({
    subject: `Your duty: ${listEn(p.taskKinds ?? [])}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Reminder of your helper duty (${listEn(p.taskKinds ?? [])}).\n${c.what}\nWhen: ${c.fmt(p.startsAt)}\nWhere: ${p.location}`
      + (p.offered ? "\nYou offered the duty for swapping, but nobody has taken it yet. Until then you are still assigned." : ""),
  }),
  reminder_open: (p, c) => ({
    subject: `Open duties: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Some duties for ${c.what} on ${c.fmt(p.startsAt)} are still open:\n${(p.open ?? []).map((o) => `- ${o.kind}: ${o.open} free`).join("\n")}\nPlease fill them.`,
  }),
  helper_removed: (p, c) => ({
    subject: `Removed: ${p.taskKind ?? "Helper duty"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `The coaching staff removed you from the helper duty “${p.taskKind ?? "?"}”.\n${c.what}\nWhen: ${c.fmt(p.startsAt)}\nYou do not need to do this duty.`,
  }),
  helper_task_deleted: (p, c) => ({
    subject: `Duty removed: ${p.taskKind ?? "Helper duty"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `The helper duty “${p.taskKind ?? "?"}” for ${c.what} on ${c.fmt(p.startsAt)} was removed. You are no longer assigned to it.`,
  }),
  helper_reopened: (p, c) => ({
    subject: `Duty open again: ${p.taskKind ?? "Helper duty"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Someone left the helper duty “${p.taskKind ?? "?"}” for ${c.what} on ${c.fmt(p.startsAt)}. The spot is free again.\nPlease fill it.`,
  }),
  helper_taken: (p, c) => ({
    subject: `Duty taken over: ${p.taskKind ?? "Helper duty"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `Your helper duty “${p.taskKind ?? "?"}” for ${c.what} on ${c.fmt(p.startsAt)} was taken over by ${p.byName ?? "someone else"}. You are no longer assigned to it.`,
  }),
  helper_takeover: (p, c) => ({
    subject: `Your duty: ${p.taskKind ?? "Helper duty"}, ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `You took over the helper duty “${p.taskKind ?? "?"}”.\n${c.what}\nWhen: ${c.fmt(p.startsAt)}\nWhere: ${p.location}`,
  }),
  carpool_deleted: (p, c) => p.forDriver
    ? { subject: `Carpool removed: ${c.what}, ${c.fmt(p.startsAt)}`, body: `The coaching staff removed your carpool for ${c.what} on ${c.fmt(p.startsAt)} (${rideEn(p, c)}).` }
    : {
      subject: `Carpool cancelled: ${c.what}, ${c.fmt(p.startsAt)}`,
      body: `The carpool for ${forWhomEn(p)} to ${c.what} on ${c.fmt(p.startsAt)} (${rideEn(p, c)}) was removed.\nPlease arrange the ride again.`,
    },
  announcement: (p, c) => ({
    subject: `Announcement: ${p.title ?? ""}`,
    body: `${p.from ? translateServerText(p.from, "en") : "Your club"} to ${p.targetLabel ? translateServerText(p.targetLabel, "en") : "the club"}:\n\n${p.title ?? ""}\n\n${p.body ?? ""}`
      + (p.pollQuestion ? `\n\nPoll: ${p.pollQuestion}${p.closesAt ? ` (until ${c.fmt(p.closesAt)})` : ""}\nVote in the app.` : ""),
  }),
  poll_reminder: (p, c) => ({
    subject: `Poll closes soon: ${p.title ?? ""}`,
    body: `The poll “${p.pollQuestion ?? p.title ?? ""}” to ${p.targetLabel ? translateServerText(p.targetLabel, "en") : "the club"} closes${p.closesAt ? ` on ${c.fmt(p.closesAt)}` : " soon"}. ${p.children?.length ? `A vote for ${listEn(p.children)} is still missing.` : "Your vote is still missing."}`,
  }),
  survey_open: (p, c) => ({
    subject: `Survey: ${p.title ?? ""}`,
    body: `New survey for ${p.teamName}: “${p.title ?? ""}”${p.children?.length ? ` for ${forWhomEn(p)}` : ""}.${p.closesAt ? `\nOpen until ${c.fmt(p.closesAt)}.` : ""}\nAnswer in the app.`,
  }),
  survey_reminder: (p, c) => ({
    subject: `Survey still open: ${p.title ?? ""}`,
    body: `The survey “${p.title ?? ""}” for ${p.teamName} is still open${p.closesAt ? ` until ${c.fmt(p.closesAt)}` : ""}. An answer ${p.children?.length ? `for ${forWhomEn(p)}` : "from you"} is still missing.`,
  }),
  video_review: (p, c) => ({
    subject: `Review videos: ${p.teamName}`,
    body: `There is no longer consent to video recordings for ${listEn(p.children ?? []) || "a child"}. Please review ${p.count === 1 ? "one video" : `${p.count ?? 0} videos`} of ${p.teamName}: is the child not recognisable, replace it with an edited version, or delete it?${p.closesAt ? `\nWithout a decision a video will be locked on ${c.fmt(p.closesAt)}.` : ""}${p.unassigned ? "\nNobody currently manages videos in this team. Please assign a coach there who decides." : ""}`,
  }),
  carpool_rider_removed: (p, c) => ({
    subject: `Ride cancelled: ${c.what}, ${c.fmt(p.startsAt)}`,
    body: `${onlySelf(p) ? "You were" : `${listEn(p.children ?? []) || "Your child"} was`} removed from the carpool to ${c.what} on ${c.fmt(p.startsAt)} (${rideEn(p, c)}).\nPlease arrange the ride again.`,
  }),
};

const TEXTS: Record<Locale, Record<MailKind, (p: MailPayload, c: Ctx) => Text>> = { de: MAIL_TEXTS, en: MAIL_TEXTS_EN };

/** `locale`: Sprache im Konto des Empfängers (users.locale). Daten wie Teamnamen oder Dienstarten bleiben, wie der Verein sie schreibt. */
export function renderMail(kind: string, p: MailPayload, webUrl: string, locale: Locale = "de"): Text {
  const en = locale === "en";
  const ctx: Ctx = {
    fmt: (iso) => formatLocal(new Date(iso), p.timezone, intlLocale(locale)),
    what: `${TYPE_L[locale][p.type] ?? (en ? "Event" : "Termin")} ${p.teamName}`,
    webUrl,
    extra: p.note ? `\n${en ? "Note" : "Hinweis"}: ${p.note}` : "",
  };
  // Unbekannte Art: wie bisher als Absage behandeln wäre irreführend, deshalb neutraler Text.
  const f = TEXTS[locale][kind as MailKind];
  return f ? f(p, ctx) : { subject: `${en ? "Notice" : "Hinweis"}: ${ctx.what}`, body: `${ctx.what}\n${en ? "When" : "Wann"}: ${ctx.fmt(p.startsAt)}` };
}
