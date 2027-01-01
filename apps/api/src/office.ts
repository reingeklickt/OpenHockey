import { Logger } from "@nestjs/common";
import { and, eq, gt, inArray, isNull, lt, lte, DrizzleQueryError } from "drizzle-orm";
import { isOfficeProvider, OFFICE_NAMES, OFFICE_PROVIDERS, OFFICE_SECRET_WARN_DAYS, OFFICE_SESSION_HOURS, type OfficeProviderId } from "@openhockey/shared";
import { clubAdminIds, clubsOf, decryptSecret, encryptSecret, enqueueSystemMail, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";
import { newSecrets, type OfficeAnswer, type OfficeClient, type OfficePerson, type OfficeProviders, type OfficeSecrets } from "./adapters/office/oidc";
import { hashToken, isTokenFormat, newToken } from "./secret-token";

/** So lange darf die Anmeldung beim Anbieter dauern. */
const STATE_VALID_MS = 10 * 60_000;
export const OFFICE_SESSION_MS = OFFICE_SESSION_HOURS * 3600_000;
/** `calendar`: Ein Admin verbindet den Vereinskalender (Teil B). */
export type OfficePurpose = "login" | "link" | "calendar";
export type OfficeAccount = typeof s.officeAccounts.$inferSelect;

const log = new Logger("Vereinskonto");
/** Störungen gehören ins Protokoll des Servers (ohne Personendaten); die Person sieht nur einen allgemeinen Satz. */
// Bei Datenbankfehlern nur die Art: Die Meldung enthält die Werte der Abfrage, also auch Adressen und Kennungen.
export const logOfficeProblem = (e: unknown) => log.warn(e instanceof DrizzleQueryError ? "DrizzleQueryError" : e instanceof Error ? e.message : "Fehler");

/** Diese eine Adresse trägt der Verein beim Anbieter ein. */
export const officeRedirectUri = (webUrl: string) => `${webUrl.replace(/\/+$/, "")}/anmelden/vereinskonto`;

/** Zugang des Vereins, solange die Anmeldung mit dem Vereinskonto an ist. */
export async function activeOfficeAccount(q: Db | Tx, clubId: string, provider: string): Promise<OfficeAccount | null> {
  if (!(await loadModules(q, clubId)).has("office_login")) return null;
  const [a] = await q.select().from(s.officeAccounts).where(and(eq(s.officeAccounts.clubId, clubId), eq(s.officeAccounts.provider, provider)));
  return a ?? null;
}

export const officeClient = (a: OfficeAccount, secret: string): OfficeClient => ({ directory: a.directory, clientId: a.clientId, clientSecret: decryptSecret(a.clientSecretEnc, secret) });

/** Beginnt eine Anmeldung beim Anbieter. Der Zweck steht im `state` nur als Hinweis für die Rückkehrseite, es gilt der gespeicherte. */
export async function beginOffice(db: Db, cfg: { APP_SECRET: string; WEB_URL: string }, providers: OfficeProviders, a: OfficeAccount, purpose: OfficePurpose, userId: string | null) {
  const token = newToken(), secrets = newSecrets(), state = `${purpose}.${token}`;
  const url = await providers[a.provider as OfficeProviderId].authorizeUrl(officeClient(a, cfg.APP_SECRET), officeRedirectUri(cfg.WEB_URL), state, secrets, purpose === "calendar" ? "calendar" : "identity");
  await db.insert(s.officeStates).values({ stateHash: hashToken(token), purpose, clubId: a.clubId, provider: a.provider, userId,
    secretsEnc: encryptSecret(JSON.stringify(secrets), cfg.APP_SECRET), expiresAt: new Date(Date.now() + STATE_VALID_MS) });
  return { url, state };
}

/** Löst einen `state` ein: gilt einmal, nur für diesen Zweck und bei `link` und `calendar` nur für die Person, die begonnen hat. */
export async function takeOfficeState(db: Db, state: string, purpose: OfficePurpose, userId: string | null) {
  const token = state.slice(state.indexOf(".") + 1);
  if (!isTokenFormat(token)) return null;
  const t = s.officeStates;
  const [st] = await db.delete(t).where(and(eq(t.stateHash, hashToken(token)), eq(t.purpose, purpose), userId ? eq(t.userId, userId) : isNull(t.userId), gt(t.expiresAt, new Date()))).returning();
  return st ?? null;
}

export const officeSecrets = (st: { secretsEnc: string }, secret: string) => JSON.parse(decryptSecret(st.secretsEnc, secret)) as OfficeSecrets;

/** Fragt den Anbieter, wer sich angemeldet hat. Wirft die Fehler aus `adapters`. */
export async function identifyOffice(cfg: { APP_SECRET: string; WEB_URL: string }, providers: OfficeProviders, a: OfficeAccount, st: { secretsEnc: string }, answer: OfficeAnswer): Promise<OfficePerson> {
  return providers[a.provider as OfficeProviderId].identify(officeClient(a, cfg.APP_SECRET), officeRedirectUri(cfg.WEB_URL), answer, officeSecrets(st, cfg.APP_SECRET));
}

interface SessionRow { id: string; officeIdentityId?: string | null; officeExpiresAt?: Date | string | null }
export interface SessionScope { clubs: string[]; office: { clubId: string; provider: string; expiresAt: string } | null }

/**
 * Vereine, für die eine Sitzung gilt. Mit Passwort alle der Person; mit dem Vereinskonto nur der Verein der Verknüpfung, höchstens bis zum
 * festen Ende und nur, solange der Verein die Anmeldung anbietet und die Person dazugehört. `null`: Die Sitzung gilt nicht mehr.
 * Jede Stelle, die eine Sitzung annimmt, fragt hier (`auth.guard.ts`, `video-upload.ts`).
 */
export async function sessionScope(db: Db, userId: string, session: SessionRow, now = new Date()): Promise<SessionScope | null> {
  const clubs = await clubsOf(db, userId);
  if (!session.officeIdentityId && !session.officeExpiresAt) return { clubs, office: null };
  const end = session.officeExpiresAt ? new Date(session.officeExpiresAt) : new Date(0);
  const [link] = end > now ? await db.select({ clubId: s.officeIdentities.clubId, provider: s.officeIdentities.provider }).from(s.officeIdentities)
    .where(and(eq(s.officeIdentities.id, session.officeIdentityId ?? ""), eq(s.officeIdentities.userId, userId))) : [];
  if (link && clubs.includes(link.clubId) && (await loadModules(db, link.clubId)).has("office_login")) {
    return { clubs: [link.clubId], office: { ...link, expiresAt: end.toISOString() } };
  }
  await db.delete(s.sessions).where(eq(s.sessions.id, session.id));
  return null;
}

/** Protokolleintrag und Mail an die Person, damit eine fremde Verknüpfung auffällt. */
export async function recordOfficeChange(tx: Tx, clubId: string, userId: string, provider: string, change: "linked" | "unlinked") {
  await tx.insert(s.auditLog).values({ clubId, actorId: userId, action: change === "linked" ? "office:link" : "office:unlink", subject: { userId, provider } });
  await enqueueSystemMail(tx, clubId, [userId], "office_changed", { change, provider: isOfficeProvider(provider) ? OFFICE_NAMES[provider] : provider });
}

/** Neues Passwort gesetzt: Auch eine Verknüpfung, die jemand anderes angelegt hat, darf danach nicht mehr hineinführen. */
export async function unlinkAllOffice(db: Db, userId: string) {
  await db.transaction(async (tx) => {
    for (const l of await tx.delete(s.officeIdentities).where(eq(s.officeIdentities.userId, userId)).returning()) await recordOfficeChange(tx, l.clubId, userId, l.provider, "unlinked");
  });
}

/** Läuft im Benachrichtigungs-Worker: räumt Abgelaufenes weg und warnt die Admins vor dem Ablauf eines Geheimnisses. */
export async function sweepOffice(db: Db, now = new Date()) {
  await db.delete(s.officeStates).where(lt(s.officeStates.expiresAt, now));
  await db.delete(s.sessions).where(lt(s.sessions.officeExpiresAt, now));
  // Erst einen Tag später: Solange der zweite Schritt noch gelten könnte, darf die Zeile nicht fehlen.
  await db.delete(s.officePendingSignIns).where(lt(s.officePendingSignIns.expiresAt, new Date(now.getTime() - 24 * 3600_000)));
  const a = s.officeAccounts;
  const limit = new Date(now.getTime() + OFFICE_SECRET_WARN_DAYS * 24 * 3600_000).toISOString().slice(0, 10);
  const due = and(inArray(a.provider, [...OFFICE_PROVIDERS]), isNull(a.expiryNotifiedAt), lte(a.secretExpiresOn, limit));
  for (const { clubId, provider } of await db.select({ clubId: a.clubId, provider: a.provider }).from(a).where(due)) {
    if (!(await loadModules(db, clubId)).has("office")) continue;
    await db.transaction(async (tx) => {
      const [row] = await tx.update(a).set({ expiryNotifiedAt: now }).where(and(eq(a.clubId, clubId), eq(a.provider, provider), due)).returning();
      if (row) await enqueueSystemMail(tx, clubId, await clubAdminIds(tx, clubId), "office_secret_expires", { provider: OFFICE_NAMES[provider as OfficeProviderId], on: row.secretExpiresOn });
    });
  }
}
