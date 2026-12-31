import * as oauth from "oauth4webapi";
import { z } from "zod";
import { FITNESS_CSV_COLUMNS, withSessionLoad } from "@openhockey/shared";
import { CloudAuthError, CloudUnavailableError } from "./errors";
import type { CloudClient, CloudValues, FitnessCloud } from "./fitness-cloud";

/** Adressen aus der veröffentlichten Schnittstellenbeschreibung (AccessLink v3). Fest, damit niemand Anfragen umlenken kann. */
const HOSTS = { authorize: "https://flow.polar.com/oauth2/authorization", token: "https://polarremote.com/v2/oauth2/token", api: "https://www.polaraccesslink.com" };
const TIMEOUT_MS = 15_000;

/** Stufen der Anstrengung in der Reihenfolge des Anbieters, von 1 bis 10. */
const RPE = ["RPE_NONE", "RPE_EASY", "RPE_LIGHT", "RPE_FAIRLY_BRISK", "RPE_BRISK", "RPE_MODERATE", "RPE_FAIRLY_HARD", "RPE_HARD", "RPE_EXHAUSTING", "RPE_EXTREME"];

const exercises = z.array(z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  start_time: z.string(), duration: z.string(),
  training_load_pro: z.object({ "user-rpe": z.string().nullish() }).nullish(),
}));
const seconds = z.number().nonnegative().nullish().transform((v) => v ?? 0);
const nights = z.object({
  nights: z.array(z.object({ date: z.string(), light_sleep: seconds, deep_sleep: seconds, rem_sleep: seconds, unrecognized_sleep_stage: seconds })),
});

/**
 * Anmeldung der Anwendung wie vom Anbieter beschrieben: Base64 von „id:geheimnis“ ohne vorherige Formularkodierung. `ClientSecretBasic`
 * kodiert (nach RFC 6749) auch Bindestriche, und die stehen in jeder Client-ID.
 */
const basicAuth = (client: CloudClient): oauth.ClientAuth => (_as, _client, _body, headers) => {
  headers.set("authorization", ["Basic", Buffer.from(`${client.id}:${client.secret}`).toString("base64")].join(" "));
};

/** Minuten aus einer Dauer nach ISO 8601 (`PT1H30M`, `PT210.5S`), sonst `null`. */
export function isoMinutes(v: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(v);
  return m ? Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60 : null;
}
const dayOf = (v: string) => /^\d{4}-\d{2}-\d{2}/.exec(v)?.[0] ?? null;
const inRange = (column: string, v: number) => v >= FITNESS_CSV_COLUMNS[column]!.min && v <= FITNESS_CSV_COLUMNS[column]!.max;

/**
 * #171: Werte aus dem Konto bei Polar. Übernommen werden Trainingsminuten, Anstrengung (falls in der Uhr bewertet) und Schlafdauer.
 * Einen Ruhepuls liefert die Schnittstelle nicht, nur Pulswerte aus der Nacht; die sind etwas anderes und bleiben weg.
 * `base`: Nachbau für Tests (`FITNESS_TEST_CLOUD_URL`).
 */
export function polarCloud(base?: string): FitnessCloud {
  const at = base ? { authorize: `${base}/oauth2/authorization`, token: `${base}/v2/oauth2/token`, api: base } : HOSTS;
  const as: oauth.AuthorizationServer = { issuer: new URL(at.authorize).origin, authorization_endpoint: at.authorize, token_endpoint: at.token };

  async function call(method: string, path: string, token: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${at.api}${path}`, {
        method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new CloudUnavailableError(String(e)); }
    // 403: Die Person hat beim Anbieter eine Pflicht-Zustimmung zurückgenommen; auch dann hilft nur neu verbinden.
    if (res.status === 401 || res.status === 403) throw new CloudAuthError(`${method} ${path}: ${res.status}`);
    return res;
  }
  async function read<T extends z.ZodType>(path: string, token: string, schema: T, empty: z.output<T>): Promise<z.output<T>> {
    const res = await call("GET", path, token);
    if (res.status === 204) return empty;
    if (!res.ok) throw new CloudUnavailableError(`${path}: ${res.status}`);
    const r = schema.safeParse(await res.json().catch(() => null));
    // Nur die Stelle nennen: Die Antwort enthält Gesundheitsdaten und gehört nicht ins Log.
    if (!r.success) throw new CloudUnavailableError(`${path}: unerwartete Antwort (${r.error.issues[0]?.path.join(".")})`);
    return r.data;
  }

  return {
    id: "polar",
    authorizeUrl(client: CloudClient, redirectUri: string, state: string) {
      const u = new URL(at.authorize);
      u.search = new URLSearchParams({ response_type: "code", client_id: client.id, redirect_uri: redirectUri, scope: "accesslink.read_all", state }).toString();
      return u.toString();
    },
    async exchange(client, redirectUri, code, state, memberId) {
      const c: oauth.Client = { client_id: client.id };
      let token: oauth.TokenEndpointResponse;
      try {
        const params = oauth.validateAuthResponse(as, c, new URLSearchParams({ code, state }), state);
        const res = await oauth.authorizationCodeGrantRequest(as, c, basicAuth(client), params, redirectUri, oauth.nopkce,
          { signal: AbortSignal.timeout(TIMEOUT_MS), [oauth.allowInsecureRequests]: !!base });
        token = await oauth.processAuthorizationCodeResponse(as, c, res);
      } catch (e) {
        if (e instanceof oauth.ResponseBodyError || e instanceof oauth.WWWAuthenticateChallengeError || e instanceof oauth.AuthorizationResponseError) throw new CloudAuthError(e.name);
        throw new CloudUnavailableError(e instanceof Error ? e.name : "Fehler");
      }
      const userId = z.union([z.string().min(1), z.number()]).transform(String).safeParse(token.x_user_id);
      if (!userId.success) throw new CloudUnavailableError("/v2/oauth2/token: x_user_id");
      // Anmelden ist Pflicht, bevor Daten kommen. 409: bei einer früheren Verbindung schon geschehen.
      const reg = await call("POST", "/v3/users", token.access_token, { "member-id": memberId });
      if (!reg.ok && reg.status !== 409) throw new CloudUnavailableError(`/v3/users: ${reg.status}`);
      return { accessToken: token.access_token, remoteUserId: userId.data };
    },
    async fetch(accessToken) {
      const [ex, sl] = [await read("/v3/exercises", accessToken, exercises, []), await read("/v3/users/sleep", accessToken, nights, { nights: [] })];
      const out: CloudValues[] = [];
      for (const e of ex) {
        const day = dayOf(e.start_time), minutes = Math.round(isoMinutes(e.duration) ?? 0);
        if (!day || minutes < 1 || !inRange("minuten", minutes)) continue;
        const rpe = RPE.indexOf(e.training_load_pro?.["user-rpe"] ?? "") + 1;
        out.push({ day, externalId: `exercise:${e.id}`.slice(0, 80), values: withSessionLoad({ [FITNESS_CSV_COLUMNS.minuten!.key]: minutes, ...(rpe ? { [FITNESS_CSV_COLUMNS.anstrengung!.key]: rpe } : {}) }) });
      }
      for (const n of sl.nights) {
        const day = dayOf(n.date), hours = Math.round((n.light_sleep + n.deep_sleep + n.rem_sleep + n.unrecognized_sleep_stage) / 360) / 10;
        if (day && hours > 0 && inRange("schlaf_stunden", hours)) out.push({ day, externalId: `sleep:${day}`, values: { [FITNESS_CSV_COLUMNS.schlaf_stunden!.key]: hours } });
      }
      return out;
    },
    async disconnect(accessToken, remoteUserId) {
      try {
        const res = await call("DELETE", `/v3/users/${encodeURIComponent(remoteUserId)}`, accessToken);
        if (!res.ok && res.status !== 404) throw new CloudUnavailableError(`/v3/users: ${res.status}`);
      } catch (e) { if (!(e instanceof CloudAuthError)) throw e; } // Freigabe gibt es dort schon nicht mehr
    },
  };
}
