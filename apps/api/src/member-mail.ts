import { intlLocale, type Locale, type MemberRequestKind } from "@openhockey/shared";
import type { Mail } from "./mailer";

const WHAT: Record<Locale, Record<MemberRequestKind, string>> = {
  de: { name: "Namensänderung", birth_date: "Änderung des Geburtsdatums", type: "Wechsel der Mitgliedsart", area: "Änderung der Abteilungen", exit: "Austritt" },
  en: { name: "change of name", birth_date: "change of date of birth", type: "change of membership type", area: "change of departments", exit: "leaving the club" },
};

/** M27 Teil C: Mails zu Anträgen von Mitgliedern. Geht an das Konto, das den Antrag gestellt hat. */
export function memberRequestMail(received: boolean, q: { request: MemberRequestKind; name: string; on?: string | null; accepted?: boolean; leave?: boolean; note?: string | null },
  club: string, url: string, locale: Locale, mail: (subject: string, text: string) => Mail): Mail {
  const en = locale === "en", exit = q.request === "exit", what = WHAT[locale][q.request];
  const day = q.on ? new Date(`${q.on}T12:00:00Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }) : null;
  const note = q.note ? `\n\n${en ? "Message from the club" : "Nachricht des Vereins"}: ${q.note}` : "";
  const link = `\n\n${en ? "See it here" : "Hier ansehen"}: ${url}`;
  if (received) {
    if (exit) return en
      ? mail(`Your notice to leave has arrived (${club})`, `${club} has received the notice to leave for ${q.name}. Requested last day of membership: ${day}.\n\nThe club now records the exit. If its statutes require a different day, you will be told which one and why. Please keep this email as proof.${link}`)
      : mail(`Austritt eingegangen (${club})`, `Die Austrittserklärung für ${q.name} ist bei ${club} eingegangen. Gewünschter letzter Tag der Mitgliedschaft: ${day}.\n\nDer Verein trägt den Austritt jetzt ein. Verlangt die Satzung einen anderen Tag, erfährst du ihn mit Begründung. Bitte bewahre diese E-Mail als Nachweis auf.${link}`);
    return en
      ? mail(`Request received (${club})`, `${club} has received your request for ${q.name}: ${what}. You will get an email once it has been decided.${link}`)
      : mail(`Antrag eingegangen (${club})`, `Dein Antrag für ${q.name} ist bei ${club} eingegangen: ${what}. Sobald darüber entschieden ist, bekommst du eine E-Mail.${link}`);
  }
  if (exit) return en
    ? mail(`Exit recorded (${club})`, `${club} has recorded the exit of ${q.name}. Last day of membership: ${day}.${note}${link}`)
    : mail(`Austritt eingetragen (${club})`, `${club} hat den Austritt von ${q.name} eingetragen. Letzter Tag der Mitgliedschaft: ${day}.${note}${link}`);
  if (!q.accepted) return en
    ? mail(`Request declined (${club})`, `${club} has declined your request for ${q.name}: ${what}.${note}${link}`)
    : mail(`Antrag abgelehnt (${club})`, `${club} hat deinen Antrag für ${q.name} abgelehnt: ${what}.${note}${link}`);
  const from = !day ? "" : q.leave ? (en ? ` Last day: ${day}.` : ` Letzter Tag: ${day}.`) : en ? ` It applies from ${day}.` : ` Die Änderung gilt ab ${day}.`;
  return en
    ? mail(`Request accepted (${club})`, `${club} has accepted your request for ${q.name}: ${what}.${from}${note}${link}`)
    : mail(`Antrag angenommen (${club})`, `${club} hat deinen Antrag für ${q.name} angenommen: ${what}.${from}${note}${link}`);
}
