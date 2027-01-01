import * as oauth from "oauth4webapi";
import { OFFICE_PROVIDERS, type OfficeProviderId } from "@openhockey/shared";
import { CloudAuthError, CloudUnavailableError } from "../errors";
import { officeCalendarApi, type OfficeCalendarApi } from "./calendar";

const TIMEOUT_MS = 10_000;

/** Zugang des Vereins beim Anbieter. `directory`: Domain bzw. Verzeichnis-ID, aus der ein Konto stammen muss. */
export interface OfficeClient { directory: string; clientId: string; clientSecret: string }
/** Geheime Werte einer begonnenen Anmeldung, bis zur Rückkehr verschlüsselt gespeichert. */
export interface OfficeSecrets { verifier: string; nonce: string }
/** Antwort des Anbieters aus der Adresse der Rückkehrseite. */
export interface OfficeAnswer { code: string; state: string; iss?: string | undefined }
/** `subject`: feste Kennung der Person beim Anbieter. `label`: Adresse, nur zur Anzeige. */
export interface OfficePerson { subject: string; label: string }

/** Das Konto gehört nicht zum Verein: andere Domain, anderes Verzeichnis oder ein privates Konto. */
export class ForeignAccountError extends Error {}

/** Zugang zum Kalender. `refreshToken` gilt dauerhaft und kann sich bei jedem Erneuern ändern. */
export interface OfficeAccess { accessToken: string; refreshToken: string }
/** Wofür gefragt wird: nur wer sich anmeldet, oder zusätzlich dauerhafter Zugriff auf den Kalender. */
export type OfficeAsk = "identity" | "calendar";

/** Der Zugriff auf den Kalender wurde nicht oder nicht dauerhaft erlaubt. */
export class NoCalendarAccessError extends Error {}

export interface OfficeProvider {
  authorizeUrl(client: OfficeClient, redirectUri: string, state: string, secrets: OfficeSecrets, ask?: OfficeAsk): Promise<string>;
  identify(client: OfficeClient, redirectUri: string, answer: OfficeAnswer, secrets: OfficeSecrets): Promise<OfficePerson>;
  /** Wie `identify`, dazu der Zugang zum Kalender dieses Kontos. */
  connectCalendar(client: OfficeClient, redirectUri: string, answer: OfficeAnswer, secrets: OfficeSecrets): Promise<OfficePerson & OfficeAccess>;
  refresh(client: OfficeClient, refreshToken: string): Promise<OfficeAccess>;
  /** Gibt den Zugang beim Anbieter zurück, wo es das gibt. Wirft nie. */
  revoke(client: OfficeClient, refreshToken: string): Promise<void>;
  readonly calendar: OfficeCalendarApi;
}
export type OfficeProviders = Record<OfficeProviderId, OfficeProvider>;

interface Dialect {
  issuer(directory: string): string;
  scope: string;
  extra(directory: string): Record<string, string>;
  /** Recht am Kalender: so eng, wie der Anbieter es hergibt. */
  calendarScope: string;
  /** Zusätze, damit der Zugang dauerhaft gilt. */
  offline: { scope: string; extra: Record<string, string> };
  /** Liest die Person aus dem geprüften Token; `null`: Konto gehört nicht zum Verein. */
  person(claims: oauth.IDToken, directory: string): { subject: unknown; label: unknown } | null;
}

/** Aussteller fest im Code, damit niemand Anmeldungen umlenken kann. Zugeordnet wird nie über die E-Mail-Adresse: Sie kann wechseln und neu vergeben werden. */
const DIALECTS: Record<OfficeProviderId, Dialect> = {
  google: {
    issuer: () => "https://accounts.google.com",
    scope: "openid email",
    extra: (directory) => ({ hd: directory, prompt: "select_account" }),
    // Nur Kalender, die OpenHockey selbst angelegt hat; die übrigen des Kontos bleiben unsichtbar.
    calendarScope: "https://www.googleapis.com/auth/calendar.app.created",
    // Ohne erneute Zustimmung gäbe Google beim zweiten Verbinden keinen dauerhaften Zugang mehr aus.
    offline: { scope: "", extra: { access_type: "offline", prompt: "select_account consent" } },
    // `hd` steht nur bei Konten einer Organisation im Token; der Parameter in der Adresse allein wählt nur vor.
    person: (c, directory) => (c.hd === directory ? { subject: c.sub, label: c.email } : null),
  },
  microsoft: {
    issuer: (directory) => `https://login.microsoftonline.com/${directory}/v2.0`,
    scope: "openid profile",
    extra: () => ({ prompt: "select_account" }),
    // Ein engeres Recht gibt es hier nicht: Es gilt für alle Kalender des Kontos, deshalb empfiehlt die Anleitung ein Funktionskonto.
    calendarScope: "https://graph.microsoft.com/Calendars.ReadWrite",
    offline: { scope: "offline_access", extra: {} },
    // `sub` gilt bei Microsoft je Anwendung, `oid` für die Person im ganzen Verzeichnis.
    person: (c, directory) => (c.tid === directory ? { subject: c.oid, label: c.preferred_username } : null),
  },
};

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

export const newSecrets = (): OfficeSecrets => ({ verifier: oauth.generateRandomCodeVerifier(), nonce: oauth.generateRandomNonce() });

/** Anmeldung mit OpenID Connect (Authorization Code mit PKCE, State und Nonce). `base`: Nachbau für Tests (`OFFICE_TEST_URL`). */
export function oidcProvider(id: OfficeProviderId, base?: string): OfficeProvider {
  const d = DIALECTS[id];
  const http = { signal: () => AbortSignal.timeout(TIMEOUT_MS), ...(base ? { [oauth.allowInsecureRequests]: true } : {}) };
  const servers = new Map<string, { as: oauth.AuthorizationServer; until: number }>();

  async function server(directory: string): Promise<oauth.AuthorizationServer> {
    const issuer = base ? `${base}/${id}/${directory}` : d.issuer(directory);
    const known = servers.get(issuer);
    if (known && known.until > Date.now()) return known.as;
    const url = new URL(issuer);
    try {
      const as = await oauth.processDiscoveryResponse(url, await oauth.discoveryRequest(url, { ...http, algorithm: "oidc" }));
      if (servers.size > 200) servers.clear();
      servers.set(issuer, { as, until: Date.now() + 3600_000 });
      return as;
    } catch (e) { throw new CloudUnavailableError(`${id}: ${String(e)}`); }
  }

  /** Nur der Fehlercode des Anbieters, nie die Antwort: Sie kann Token und Adressen enthalten. */
  function known(e: unknown): Error {
    if (e instanceof CloudUnavailableError) return e;
    if (e instanceof oauth.ResponseBodyError) return new CloudAuthError(`${id}: ${e.error}`);
    if (e instanceof oauth.WWWAuthenticateChallengeError) return new CloudAuthError(`${id}: ${e.status}`);
    if (e instanceof oauth.OperationProcessingError || e instanceof oauth.UnsupportedOperationError) return new CloudAuthError(`${id}: ${e.code ?? "invalid_response"}`);
    return new CloudUnavailableError(`${id}: ${e instanceof Error ? e.name : "Fehler"}`);
  }
  function up(res: Response): Response {
    if (res.status >= 500 || res.status === 429) throw new CloudUnavailableError(`${id}: ${res.status}`);
    return res;
  }

  /** Löst den Code ein und prüft, wer es ist. */
  async function redeem(client: OfficeClient, redirectUri: string, answer: OfficeAnswer, secrets: OfficeSecrets) {
    const as = await server(client.directory);
    const c: oauth.Client = { client_id: client.clientId };
    const params = new URLSearchParams({ code: answer.code, state: answer.state, ...(answer.iss ? { iss: answer.iss } : {}) });
    let tokens: oauth.TokenEndpointResponse, claims: oauth.IDToken | undefined;
    try {
      const ok = oauth.validateAuthResponse(as, c, params, answer.state);
      const res = up(await oauth.authorizationCodeGrantRequest(as, c, oauth.ClientSecretPost(client.clientSecret), ok, redirectUri, secrets.verifier, http));
      tokens = await oauth.processAuthorizationCodeResponse(as, c, res, { expectedNonce: secrets.nonce, requireIdToken: true });
      await oauth.validateApplicationLevelSignature(as, res, http);
      claims = oauth.getValidatedIdTokenClaims(tokens);
    } catch (e) { throw known(e); }
    const who = claims ? d.person(claims, client.directory) : null;
    if (!who) throw new ForeignAccountError(id);
    const subject = text(who.subject, 255);
    if (!subject) throw new CloudAuthError(`${id}: Kennung fehlt`);
    return { person: { subject, label: text(who.label, 320) ?? "" }, tokens };
  }

  const self: OfficeProvider = {
    async authorizeUrl(client, redirectUri, state, secrets, ask = "identity") {
      const as = await server(client.directory);
      if (!as.authorization_endpoint) throw new CloudUnavailableError(`${id}: authorization_endpoint`);
      const url = new URL(as.authorization_endpoint);
      const calendar = ask === "calendar";
      const q = {
        client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", state, nonce: secrets.nonce,
        scope: calendar ? [d.scope, d.offline.scope, d.calendarScope].filter(Boolean).join(" ") : d.scope,
        code_challenge: await oauth.calculatePKCECodeChallenge(secrets.verifier), code_challenge_method: "S256", ...d.extra(client.directory), ...(calendar ? d.offline.extra : {}),
      };
      for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
      return url.toString();
    },

    async identify(client, redirectUri, answer, secrets) { return (await redeem(client, redirectUri, answer, secrets)).person; },

    async connectCalendar(client, redirectUri, answer, secrets) {
      const { person, tokens } = await redeem(client, redirectUri, answer, secrets);
      // Bei Google lässt sich der Haken am Kalender einzeln wegnehmen. Microsoft nennt das Recht mal mit, mal ohne Adresse davor.
      const wanted = d.calendarScope.slice(d.calendarScope.lastIndexOf("/") + 1).toLowerCase();
      const granted = (tokens.scope ?? "").split(" ").some((x) => x.slice(x.lastIndexOf("/") + 1).toLowerCase() === wanted);
      if (!granted || !tokens.refresh_token) {
        if (tokens.refresh_token) await self.revoke(client, tokens.refresh_token);
        throw new NoCalendarAccessError(id);
      }
      return { ...person, accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
    },

    async refresh(client, refreshToken) {
      const as = await server(client.directory);
      const c: oauth.Client = { client_id: client.clientId };
      try {
        const res = up(await oauth.refreshTokenGrantRequest(as, c, oauth.ClientSecretPost(client.clientSecret), refreshToken, http));
        const t = await oauth.processRefreshTokenResponse(as, c, res);
        return { accessToken: t.access_token, refreshToken: t.refresh_token ?? refreshToken };
      } catch (e) { throw known(e); }
    },

    async revoke(client, refreshToken) {
      try {
        const as = await server(client.directory);
        if (!as.revocation_endpoint) return;
        await oauth.processRevocationResponse(await oauth.revocationRequest(as, { client_id: client.clientId }, oauth.ClientSecretPost(client.clientSecret), refreshToken, http));
      } catch { /* Der Zugang wird bei uns ohnehin gelöscht. */ }
    },

    calendar: officeCalendarApi(id, base),
  };
  return self;
}

export const officeProviders = (base?: string): OfficeProviders => Object.fromEntries(OFFICE_PROVIDERS.map((id) => [id, oidcProvider(id, base)])) as OfficeProviders;
