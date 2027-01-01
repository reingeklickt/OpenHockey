import { intlLocale, type Locale } from "@openhockey/shared";

/**
 * M27 Teil D: Mails zum Aufnahmeantrag. Sie gehen an Adressen aus einem öffentlichen Formular, deshalb steht nie etwas daraus darin, auch kein
 * Name: Sonst ließe sich damit fremder Text an Fremde verschicken (F8). Worum es geht, zeigt erst die Seite hinter dem Link.
 */
export type ApplicationMail = { kind: "confirm"; first: boolean; url: string; until: Date; timezone: string } | { kind: "complete" } | { kind: "decided"; accepted: boolean };
export function applicationMail(x: ApplicationMail, club: string, locale: Locale): { subject: string; text: string } {
  const en = locale === "en", hello = en ? "Hello,\n\n" : "Hallo,\n\n";
  const mail = (subject: string, text: string) => ({ subject: `OpenHockey: ${subject}`, text: hello + text });
  if (x.kind === "confirm") {
    const until = x.until.toLocaleDateString(intlLocale(locale), { timeZone: x.timezone, day: "2-digit", month: "2-digit", year: "numeric" });
    const ignore = en ? "You know nothing about this? Then ignore this email. Without a confirmation the application is deleted." : "Du weißt nichts davon? Dann ignoriere diese E-Mail. Ohne Bestätigung wird der Antrag gelöscht.";
    if (x.first) return en
      ? mail(`Please confirm your application (${club})`, `a membership application for ${club} was submitted with this email address. It only counts once you confirm it. Look at it here and confirm by ${until}:\n${x.url}\n\n${ignore}`)
      : mail(`Bitte Aufnahmeantrag bestätigen (${club})`, `mit dieser E-Mail-Adresse wurde ein Aufnahmeantrag bei ${club} gestellt. Er gilt erst, wenn du ihn bestätigst. Hier ansehen und bis ${until} bestätigen:\n${x.url}\n\n${ignore}`);
    return en
      ? mail(`Your consent is needed (${club})`, `a membership application for ${club} names you as a person who has to agree. Look at it here and agree by ${until}:\n${x.url}\n\n${ignore}`)
      : mail(`Deine Zustimmung fehlt noch (${club})`, `in einem Aufnahmeantrag bei ${club} stehst du als Person, die zustimmen muss. Hier ansehen und bis ${until} zustimmen:\n${x.url}\n\n${ignore}`);
  }
  if (x.kind === "complete") return en
    ? mail(`Application complete (${club})`, `everyone has agreed. ${club} now has your membership application and will decide on it. You will get an email then.`)
    : mail(`Aufnahmeantrag vollständig (${club})`, `alle haben zugestimmt. Der Aufnahmeantrag liegt jetzt bei ${club}. Sobald darüber entschieden ist, bekommst du eine E-Mail.`);
  if (x.accepted) return en
    ? mail(`Welcome to ${club}`, `${club} has accepted your membership application. Welcome! The club will let you know about everything else.`)
    : mail(`Willkommen bei ${club}`, `${club} hat deinen Aufnahmeantrag angenommen. Herzlich willkommen! Alles Weitere erfährst du vom Verein.`);
  return en
    ? mail(`Your membership application (${club})`, `${club} has not accepted your membership application. If you have questions, please contact the club. The details from the application are deleted after 90 days.`)
    : mail(`Dein Aufnahmeantrag (${club})`, `${club} hat deinen Aufnahmeantrag nicht angenommen. Bei Fragen wende dich bitte an den Verein. Die Angaben aus dem Antrag werden nach 90 Tagen gelöscht.`);
}
