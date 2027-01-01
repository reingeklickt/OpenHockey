import { expect, type Page } from "@playwright/test";

export const PASSWORD = "dummy-passwort";
const MAIL = `http://127.0.0.1:${process.env.MAIL_HTTP_PORT ?? 8026}`;

export const users = {
  admin: "admin@dummy.test",
  coach: "trainer@dummy.test",
  parent: "eltern@dummy.test", // Petra: Eltern von Anna (U11) und Paul (U13)
  parent1: "eltern1@dummy.test", // Eltern von Ben (U11)
  foreignAdmin: "admin@fremd.test",
};

/**
 * Sitzung im Browser vergessen (Cookies löschen), um als jemand anderes weiterzumachen. Erst die Seite verlassen: sonst
 * merkt die offene Seite den Verlust der Sitzung (401), leitet selbst zur Anmeldung um und bricht damit das nächste
 * page.goto ab (net::ERR_ABORTED, wackeliger Test in sprache.spec.ts, CI 20.12.).
 */
export async function forgetSession(page: Page) {
  await page.goto("about:blank");
  await page.context().clearCookies();
}

export async function login(page: Page, email: string, password = PASSWORD) {
  // Mit gültiger Sitzung leitet „/“ weiter. Nur die Sitzung vergessen: die gewählte Sprache (Cookie) bleibt.
  await page.goto("about:blank");
  await page.context().clearCookies({ name: /session/ });
  await page.goto("/");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  // Usability-Review 21.12. (U1): Trainerstab und Verwaltung landen auf „Heute“ (/start), alle anderen auf „Termine“ (/me).
  await expect(page).toHaveURL(/\/(start|me)$/);
}

/**
 * Bereiche des Vereins: Admins gehen über „Verwaltung“ (eigenes Menü in der Seitenleiste), Kaderverantwortliche und Gruppen über die
 * Sammelseite „Verein“ (/vereinsbereich).
 */
export async function openClubArea(page: Page, entry: string) {
  const side = page.getByRole("complementary", { name: "Hauptnavigation" });
  const inMenu = side.getByRole("link", { name: entry, exact: true });
  const admin = side.getByRole("link", { name: "Verwaltung", exact: true });
  const club = side.getByRole("link", { name: "Verein", exact: true });
  await expect(inMenu.or(admin).or(club).first()).toBeVisible();
  if (await club.isVisible()) {
    await club.click();
    await expect(page).toHaveURL(/\/vereinsbereich$/);
    await page.getByRole("main").getByRole("link", { name: new RegExp(`^${entry}`) }).click();
    return;
  }
  if (!(await inMenu.isVisible())) await admin.click();
  await inMenu.click();
}

/** Eltern und Spieler: Statistik, Tests, Videos, Kontakte und Wer ist wer stehen auf der Seite „Team“ (/team). */
export async function openTeamArea(page: Page, entry: string) {
  await page.getByRole("complementary", { name: "Hauptnavigation" }).getByRole("link", { name: "Team", exact: true }).click();
  await expect(page).toHaveURL(/\/team$/);
  await page.getByRole("main").getByRole("link", { name: new RegExp(`^${entry}`) }).click();
}

/** Vereinfachung 21.12. (N4): Das Formular „Person einladen“ öffnet erst der gleichnamige Knopf in der Verwaltung. */
export async function openInvite(page: Page) {
  const form = page.getByRole("form", { name: "Person einladen" });
  if (!(await form.isVisible())) await page.getByRole("button", { name: "Person einladen" }).click();
  await expect(form).toBeVisible();
}

export interface TestMail { to: string; subject: string; text: string }

/** Wartet auf eine Mail an `to` (der Versand-Worker läuft alle 15 s). */
export async function waitForMail(to: string, subjectPart: string, timeoutMs = 40_000, textPart = ""): Promise<TestMail> {
  let found: TestMail | undefined;
  await expect.poll(async () => {
    const res = await fetch(`${MAIL}/?to=${encodeURIComponent(to)}`);
    const mails = (await res.json()) as TestMail[];
    found = mails.find((m) => m.subject.includes(subjectPart) && m.text.includes(textPart));
    return !!found;
  }, { timeout: timeoutMs, intervals: [500, 1000, 2000], message: `Mail an ${to} mit "${subjectPart}" kam nicht an` }).toBe(true);
  return found!;
}

export async function mailsTo(to: string): Promise<TestMail[]> {
  return (await (await fetch(`${MAIL}/?to=${encodeURIComponent(to)}`)).json()) as TestMail[];
}

export function linkIn(mail: TestMail, part: string): string {
  const m = mail.text.match(new RegExp(`https?://\\S*${part}\\S*`));
  if (!m) throw new Error(`Kein Link mit "${part}" in der Mail: ${mail.text}`);
  return m[0];
}

/** Datum in `days` Tagen als Wert für <input type="datetime-local">. */
export function futureLocal(days: number, time: string): string {
  const d = new Date(Date.now() + days * 86_400_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${time}`;
}

/**
 * Öffnet das Formular „Neuer Termin“ (Usability-Review 21.12., U4: ein Knopf statt eines Knopfs je Team). Bei einem Team ist es
 * ein Link, bei mehreren ein Menü mit den Teams.
 */
export async function openNewEvent(page: Page, team = "U11 A") {
  const one = page.getByRole("link", { name: "Neuer Termin", exact: true });
  const menu = page.getByRole("button", { name: "Neuer Termin", exact: true });
  await expect(one.or(menu)).toBeVisible();
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole("menuitem", { name: team, exact: true }).click();
  } else await one.click();
  await expect(page).toHaveURL(/\/teams\/[^/]+\/new$/);
}

/** Nach dem Anlegen eines Termins geht es zur Startseite der Person zurück: „Heute“ (/start) oder „Termine“ (/me). */
export const HOME = /\/(start|me)$/;

export async function createEvent(page: Page, opts: { location: string; days: number }) {
  await page.goto("/me");
  await openNewEvent(page);
  await page.getByLabel("Art").selectOption("training");
  await page.getByLabel("Beginn").fill(futureLocal(opts.days, "18:00"));
  await page.getByLabel("Ende").fill(futureLocal(opts.days, "19:30"));
  await page.getByLabel("Ort", { exact: true }).fill(opts.location);
  await page.getByRole("button", { name: /Anlegen/ }).click();
  await expect(page).toHaveURL(HOME);
  await page.goto("/me");
  await expect(page.locator("section", { hasText: opts.location })).toBeVisible();
}

type StorageCall = "put" | "delete" | "getAll";
/**
 * Der Speicher des Geräts streikt bei diesen Zugriffen, bis `healStorage` oder Neuladen: `put` = voll oder gesperrt, `delete` = Aufräumen
 * und Verwerfen gehen nicht, `getAll` = die Warteschlange ist nicht lesbar.
 */
export const breakStorage = (page: Page, calls: StorageCall[] = ["put"]) => page.evaluate((names) => {
  const w = window as unknown as { storageCalls?: Partial<IDBObjectStore> }, proto = IDBObjectStore.prototype as unknown as Record<string, unknown>;
  w.storageCalls ??= {};
  for (const n of names) {
    (w.storageCalls as Record<string, unknown>)[n] ??= proto[n];
    proto[n] = () => { throw new DOMException("gesperrt", "QuotaExceededError"); };
  }
}, calls);
export const healStorage = (page: Page) => page.evaluate(() => Object.assign(IDBObjectStore.prototype, (window as unknown as { storageCalls: object }).storageCalls));
