import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer } from "node:http";

/**
 * M26: Nachbau von Google und Microsoft für die Oberflächentests (`OFFICE_TEST_URL`), je Verzeichnis unter `/<anbieter>/<verzeichnis>`. Die
 * Anmeldeseite stimmt sofort zu. `PUT /person` legt fest, wer sich als Nächstes anmeldet; `cancel` bricht ab wie ein Tippen auf „Abbrechen“.
 * Gültig ist nur das Geheimnis „nur-fuer-den-test“.
 * Teil B: einfacher Google-Kalender unter `/api/google`; `GET /calendar` zeigt dem Test die Einträge, `PUT /calendar` mit `refuse` entzieht den Zugang, mit `drop` löscht es alle Kalender.
 */
const ORIGIN = `http://127.0.0.1:${process.env.OFFICE_PORT}`;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256", use: "sig" };
let person: { subject: string; label: string; cancel?: boolean } = { subject: "person-1", label: "person@verein.example" };
const codes = new Map<string, { nonce: string; scope: string; person: typeof person }>();

/** Alle Kalender mit ihren Einträgen. */
const calendars = new Map<string, Map<string, unknown>>();
let refuse = false;

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", ORIGIN);
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)); };
  let body = "";
  for await (const c of req) body += c;
  if (url.pathname === "/") return json(200, {});
  if (req.method === "PUT" && url.pathname === "/person") { person = JSON.parse(body); return json(200, {}); }
  if (url.pathname === "/calendar") {
    if (req.method === "PUT") { const set = JSON.parse(body); refuse = !!set.refuse; if (set.drop) calendars.clear(); }
    return json(200, { calendars: [...calendars.values()].map((c) => [...c.values()]) });
  }
  if (url.pathname.startsWith("/api/google/calendars")) {
    const [id, , event] = url.pathname.split("/").slice(4);
    const cal = calendars.get(id ?? "");
    if (!id) { const made = randomUUID(); calendars.set(made, new Map()); return json(200, { id: made }); }
    if (!cal) return json(404, {});
    if (req.method === "DELETE") { if (event) cal.delete(event); else calendars.delete(id); return json(200, {}); }
    if (req.method === "GET") return json(200, { id });
    const entry = JSON.parse(body);
    cal.set(event ?? entry.id, entry);
    return json(200, { id: event ?? entry.id });
  }
  const [, provider, directory, ...rest] = url.pathname.split("/");
  const issuer = `${ORIGIN}/${provider}/${directory}`;
  switch (rest.join("/")) {
    case ".well-known/openid-configuration":
      return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] });
    case "keys": return json(200, { keys: [jwk] });
    case "authorize": {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      if (person.cancel) back.searchParams.set("error", "access_denied");
      else {
        const code = randomUUID();
        codes.set(code, { nonce: url.searchParams.get("nonce")!, scope: url.searchParams.get("scope")!, person });
        back.searchParams.set("code", code);
      }
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    case "token": {
      const f = new URLSearchParams(body);
      const known = codes.get(f.get("code") ?? "");
      if (f.get("client_secret") !== "nur-fuer-den-test") return json(401, { error: "invalid_client" });
      if (f.get("grant_type") === "refresh_token") return refuse ? json(400, { error: "invalid_grant" }) : json(200, { access_token: "test", token_type: "bearer", expires_in: 300 });
      if (!known) return json(400, { error: "invalid_grant" });
      codes.delete(f.get("code")!);
      const claims = provider === "google" ? { hd: directory, email: known.person.label } : { tid: directory, oid: known.person.subject, preferred_username: known.person.label };
      const now = Math.floor(Date.now() / 1000);
      const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const head = `${part({ alg: "RS256", kid: "test" })}.${part({ iss: issuer, sub: known.person.subject, aud: f.get("client_id"), iat: now, exp: now + 300, nonce: known.nonce, ...claims })}`;
      const id_token = `${head}.${createSign("RSA-SHA256").update(head).sign(privateKey, "base64url")}`;
      return json(200, { access_token: "test", token_type: "bearer", expires_in: 300, scope: known.scope, refresh_token: "dauerhaft", id_token });
    }
    default: return json(404, {});
  }
}).listen(Number(process.env.OFFICE_PORT), "127.0.0.1");
