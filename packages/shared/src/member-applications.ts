import { z } from "zod";
import { plainName } from "./member-lists";
import { GENDERS, type Gender } from "./members";
import { ageOn } from "./permissions";
import { daySchema, isPhoneText, PHONE_TEXT } from "./schemas";

/** M27 Teil D: Aufnahmeantrag (docs/Mitglieder-Plan.md, Abschnitt 7). Regeln, die API und Oberfläche teilen. */

/** Fehlt bis dahin eine Bestätigung, wird der Antrag gelöscht. Die Frist beginnt mit dem Absenden und nach der ersten Bestätigung neu. */
export const APPLICATION_CONFIRM_DAYS = 7;
/** Abgelehnte Anträge bleiben für Rückfragen (deckt § 21 Abs. 5 AGG). */
export const APPLICATION_DECLINED_DAYS = 90;
/** Bestätigte Anträge, über die niemand entscheidet. Ab `APPLICATION_REMIND_DAYS` bekommen die Admins einen Hinweis. */
export const APPLICATION_OPEN_DAYS = 180;
export const APPLICATION_REMIND_DAYS = 14;
export const MAX_APPLICANTS = 6;
/** So weit im Voraus darf der Eintritt liegen. */
export const APPLICATION_START_DAYS = 365;

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(60);
const email = z.string().trim().toLowerCase().email().max(200);
const phone = z.string().trim().max(40).refine(isPhoneText, PHONE_TEXT).transform((v) => v || null).nullable().default(null);

/** Der letzte Teil der Adresse des Formulars. „bestaetigen“ ist die Seite für den Link aus der E-Mail. */
export const applicationSlugSchema = z.string().trim().min(3).max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Nur kleine Buchstaben, Ziffern und einzelne Bindestriche")
  .refine((v) => v !== "bestaetigen", "Diese Adresse ist vergeben. Bitte eine andere wählen.");
/** Vorschlag aus dem Namen des Vereins. */
export const slugOf = (club: string) => club.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");

const clubText = z.string().trim().min(20).max(20_000);
export const applicationSettingsSchema = z.object({
  slug: applicationSlugSchema, statutes: clubText, privacy: clubText,
  typeIds: z.array(uuid).min(1, "Bitte mindestens eine Mitgliedsart auswählen").max(50), published: z.boolean(),
}).strict();

export interface Applicant { firstName: string; lastName: string; birthDate: string; gender: Gender | null; typeId: string; areaIds: string[]; email: string | null; phone: string | null }
/** Sorgeberechtigt: eine Person aus demselben Antrag (`person`: ihre Stelle) oder jemand, der selbst nicht Mitglied wird. */
export type ApplicationGuardian = { person: number } | { firstName: string; lastName: string; email: string; phone: string | null; sameAddress: boolean };
export interface ApplicationData { street: string; postalCode: string; city: string; country: string; startsOn: string; persons: Applicant[]; guardians: ApplicationGuardian[]; soleCustody: boolean }

const applicant = z.object({
  firstName: name, lastName: name, birthDate: daySchema.refine((d) => d >= "1900-01-01", "Ungültiges Datum"), gender: z.enum(GENDERS).nullable().default(null),
  typeId: uuid, areaIds: z.array(uuid).max(30).default([]).transform((v) => [...new Set(v)]),
  email: z.union([z.literal("").transform(() => null), email]).nullable().default(null), phone,
}).strict();
const guardian = z.union([
  z.object({ person: z.number().int().min(0).max(MAX_APPLICANTS - 1) }).strict(),
  z.object({ firstName: name, lastName: name, email, phone, sameAddress: z.boolean() }).strict(),
]);

export const isMinorOn = (birthDate: string, today: string) => ageOn(new Date(birthDate), new Date(today)) < 18;

/** Der ausgefüllte Antrag. `today`: Tag in der Zeitzone des Vereins. */
export const applicationDataSchema = (today: string) => z.object({
  street: z.string().trim().min(1).max(120), postalCode: z.string().trim().min(1).max(12), city: z.string().trim().min(1).max(80),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Land als zwei Buchstaben, z. B. DE").default("DE"),
  startsOn: daySchema, persons: z.array(applicant).min(1).max(MAX_APPLICANTS), guardians: z.array(guardian).max(2).default([]), soleCustody: z.boolean().default(false),
}).strict().superRefine((v, ctx) => {
  const bad = (message: string, ...path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
  const last = new Date(Date.parse(today) + APPLICATION_START_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (v.startsOn < today || v.startsOn > last) bad("Der Eintritt muss zwischen heute und einem Jahr in der Zukunft liegen");
  if (v.persons.some((p) => p.birthDate > today)) return bad("Ein Geburtsdatum liegt in der Zukunft");
  const minor = v.persons.map((p) => isMinorOn(p.birthDate, today));
  if (v.persons.some((p, i) => !minor[i] && !p.email)) bad("Jede Person ab 18 braucht eine eigene E-Mail, weil sie selbst zustimmt");
  const keys = v.persons.map((p) => `${plainName(p.lastName)}|${plainName(p.firstName)}|${p.birthDate}`);
  if (new Set(keys).size < keys.length) bad("Eine Person steht doppelt im Antrag");
  if (!minor.some(Boolean)) {
    if (v.guardians.length || v.soleCustody) bad("Sorgeberechtigte gibt es nur bei Personen unter 18");
    return;
  }
  if (!v.guardians.length || (v.guardians.length === 1 && !v.soleCustody)) bad("Unter 18 stimmen alle Sorgeberechtigten zu. Bitte beide angeben oder erklären, dass eine Person allein sorgeberechtigt ist.");
  if (v.guardians.length === 2 && v.soleCustody) bad("Bitte entweder zwei Sorgeberechtigte angeben oder eine, die allein sorgeberechtigt ist");
  for (const g of v.guardians) if ("person" in g && (!v.persons[g.person] || minor[g.person])) bad("Sorgeberechtigt kann nur eine Person ab 18 sein");
  const who = v.guardians.map((g) => guardianOf(v, g)).map((g) => g && `${plainName(g.lastName)}|${plainName(g.firstName)}`);
  if (who.length === 2 && who[0] === who[1]) bad("Bitte zwei verschiedene Sorgeberechtigte angeben");
});

/** `version`: Fassung der Hinweise, die auf dem Bildschirm stand. `website` füllen nur Programme aus, das Feld ist versteckt. */
/** `id` vergibt das Formular: Wer nach einer verlorenen Antwort noch einmal sendet, stellt denselben Antrag (#502). */
export const applicationSubmitSchema = z.object({ id: z.uuid().optional(), version: z.number().int().min(1), accepted: z.literal(true), website: z.string().max(500).default(""), data: z.unknown() }).strict();
export const applicationTokenSchema = z.object({ token: z.string().min(20).max(100) }).strict();
/** `agree: false`: „Das war ich nicht“ bzw. „Ich stimme nicht zu“, der Antrag wird gelöscht. */
export const applicationAnswerSchema = applicationTokenSchema.extend({ agree: z.boolean() }).strict();

function guardianOf(v: Pick<ApplicationData, "persons">, g: ApplicationGuardian): { firstName: string; lastName: string; email: string | null } | undefined {
  return "person" in g ? v.persons[g.person] : g;
}

/** Wer zustimmen muss. `self`: stimmt für die eigene Mitgliedschaft zu, `guardian`: für alle Personen unter 18. */
export interface Confirmer { name: string; email: string; self: boolean; guardian: boolean }
/**
 * Alle, die zustimmen müssen. Zuerst die Person, die den Antrag stellt: bei Kindern die erste sorgeberechtigte, sonst die erste erwachsene.
 * Nur sie bekommt sofort eine E-Mail; die übrigen erst, wenn sie bestätigt hat (F8).
 */
export function confirmersOf(v: ApplicationData, today: string): Confirmer[] {
  const out: Confirmer[] = [], full = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;
  const guards = new Set(v.guardians.flatMap((g) => ("person" in g ? [g.person] : [])));
  for (const g of v.guardians) { const p = guardianOf(v, g)!; out.push({ name: full(p), email: p.email!, self: "person" in g, guardian: true }); }
  v.persons.forEach((p, i) => { if (!guards.has(i) && !isMinorOn(p.birthDate, today)) out.push({ name: full(p), email: p.email!, self: true, guardian: false }); });
  return out;
}

export type ApplicationHint = "sole_custody" | "same_email_guardians" | "same_email_child" | "same_email_adults";
/** F10: Eine Bestätigung beweist ein Postfach, keine Identität. Bei diesen Punkten schaut die Geschäftsstelle genauer hin. */
export function applicationHints(v: ApplicationData, today: string): ApplicationHint[] {
  const out: ApplicationHint[] = [], guards = v.guardians.map((g) => guardianOf(v, g)!.email);
  if (v.soleCustody) out.push("sole_custody");
  if (guards.length === 2 && guards[0] === guards[1]) out.push("same_email_guardians");
  if (v.persons.some((p) => isMinorOn(p.birthDate, today) && p.email && guards.includes(p.email))) out.push("same_email_child");
  const all = confirmersOf(v, today).map((c) => c.email);
  if (new Set(all).size < all.length && !out.includes("same_email_guardians")) out.push("same_email_adults");
  return out;
}

/** Wer im Antrag steht und einen Eintrag bekommt: erst die Personen, dann Sorgeberechtigte, die selbst nicht Mitglied werden. */
export function applicationPeople(v: ApplicationData) {
  return [
    ...v.persons.map((p) => ({ role: "applicant" as const, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate as string | null, gender: p.gender, email: p.email, phone: p.phone, sameAddress: true })),
    ...v.guardians.flatMap((g) => ("person" in g ? [] : [{ role: "guardian" as const, firstName: g.firstName, lastName: g.lastName, birthDate: null, gender: null, email: g.email as string | null, phone: g.phone, sameAddress: g.sameAddress }])),
  ];
}

/** Entscheidung je Person aus `applicationPeople`, in derselben Reihenfolge. Ohne Kennung entsteht ein neuer Eintrag. */
export const applicationAcceptSchema = z.object({
  startsOn: daySchema, checked: z.boolean().default(false),
  people: z.array(z.object({ entryId: uuid.optional(), playerId: uuid.optional(), typeId: uuid.optional() }).strict().refine((x) => !(x.entryId && x.playerId), { message: "Bitte nur einen Treffer wählen" })).min(1).max(MAX_APPLICANTS + 2),
}).strict();
