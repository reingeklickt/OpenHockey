import * as oauth from "oauth4webapi";
import { OFFICE_PROVIDERS, type OfficeProviderId } from "@openhockey/shared";
import { CloudAuthError, CloudUnavailableError } from "../errors";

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

export interface OfficeProvider {
  authorizeUrl(client: OfficeClient, redirectUri: string, state: string, secrets: OfficeSecrets): Promise<string>;
  identify(client: OfficeClient, redirectUri: string, answer: OfficeAnswer, secrets: OfficeSecrets): Promise<OfficePerson>;
}
export type OfficeProviders = Record<OfficeProviderId, OfficeProvider>;

interface Dialect {
  issuer(directory: string): string;
  scope: string;
  extra(directory: string): Record<string, string>;
  /** Liest die Person aus dem geprüften Token; `null`: Konto gehört nicht zum Verein. */
  person(claims: oauth.IDToken, directory: string): { subject: unknown; label: unknown } | null;
}

/** Aussteller fest im Code, damit niemand Anmeldungen umlenken kann. Zugeordnet wird nie über die E-Mail-Adresse: Sie kann wechseln und neu vergeben werden. */
const DIALECTS: Record<OfficeProviderId, Dialect> = {
  google: {
    issuer: () => "https://accounts.google.com",
    scope: "openid email",
    extra: (directory) => ({ hd: directory, prompt: "select_account" }),
    // `hd` steht nur bei Konten einer Organisation im Token; der Parameter in der Adresse allein wählt nur vor.
    person: (c, directory) => (c.hd === directory ? { subject: c.sub, label: c.email } : null),
  },
  microsoft: {
    issuer: (directory) => `https://login.microsoftonline.com/${directory}/v2.0`,
    scope: "openid profile",
    extra: () => ({ prompt: "select_account" }),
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

  return {
    async authorizeUrl(client, redirectUri, state, secrets) {
      const as = await server(client.directory);
      if (!as.authorization_endpoint) throw new CloudUnavailableError(`${id}: authorization_endpoint`);
      const url = new URL(as.authorization_endpoint);
      const q = {
        client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", scope: d.scope, state, nonce: secrets.nonce,
        code_challenge: await oauth.calculatePKCECodeChallenge(secrets.verifier), code_challenge_method: "S256", ...d.extra(client.directory),
      };
      for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
      return url.toString();
    },

    async identify(client, redirectUri, answer, secrets) {
      const as = await server(client.directory);
      const c: oauth.Client = { client_id: client.clientId };
      const params = new URLSearchParams({ code: answer.code, state: answer.state, ...(answer.iss ? { iss: answer.iss } : {}) });
      let claims: oauth.IDToken | undefined;
      try {
        const ok = oauth.validateAuthResponse(as, c, params, answer.state);
        const res = await oauth.authorizationCodeGrantRequest(as, c, oauth.ClientSecretPost(client.clientSecret), ok, redirectUri, secrets.verifier, http);
        if (res.status >= 500) throw new CloudUnavailableError(`${id}: ${res.status}`);
        const tokens = await oauth.processAuthorizationCodeResponse(as, c, res, { expectedNonce: secrets.nonce, requireIdToken: true });
        await oauth.validateApplicationLevelSignature(as, res, http);
        claims = oauth.getValidatedIdTokenClaims(tokens);
      } catch (e) {
        if (e instanceof CloudUnavailableError) throw e;
        // Nur der Fehlercode des Anbieters, nie die Antwort: Sie kann Token und Adressen enthalten.
        if (e instanceof oauth.ResponseBodyError) throw new CloudAuthError(`${id}: ${e.error}`);
        if (e instanceof oauth.WWWAuthenticateChallengeError) throw new CloudAuthError(`${id}: ${e.status}`);
        if (e instanceof oauth.OperationProcessingError || e instanceof oauth.UnsupportedOperationError) throw new CloudAuthError(`${id}: ${e.code ?? "invalid_response"}`);
        throw new CloudUnavailableError(`${id}: ${e instanceof Error ? e.name : "Fehler"}`);
      }
      const who = claims ? d.person(claims, client.directory) : null;
      if (!who) throw new ForeignAccountError(id);
      const subject = text(who.subject, 255);
      if (!subject) throw new CloudAuthError(`${id}: Kennung fehlt`);
      return { subject, label: text(who.label, 320) ?? "" };
    },
  };
}

export const officeProviders = (base?: string): OfficeProviders => Object.fromEntries(OFFICE_PROVIDERS.map((id) => [id, oidcProvider(id, base)])) as OfficeProviders;
