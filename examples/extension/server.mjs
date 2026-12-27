// Beispiel für eine Erweiterung (docs/Erweiterungen.md): ein eigener kleiner Dienst ohne Abhängigkeiten, ab Node 22.
// Start: OPENHOCKEY_URL=http://localhost:3001 EXTENSION_SECRET_FILE=example/secret node server.mjs
import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const api = process.env.OPENHOCKEY_URL ?? "http://localhost:3001";
const secret = readFileSync(process.env.EXTENSION_SECRET_FILE ?? "example/secret", "utf8").trim();
const port = Number(process.env.PORT ?? 8090);
const host = process.env.HOST ?? "127.0.0.1"; // im Container 0.0.0.0
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function call(path, { clubId, ...init } = {}) {
  const res = await fetch(`${api}/ext/v1/${path}`, { ...init, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...(clubId ? { "x-club-id": clubId } : {}) } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

/** Inhalt einer Meldung, höchstens 64 KB (`null`: mehr). Er wird vor der Signatur gelesen, also kann ihn jeder schicken. */
async function read(req) {
  const parts = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) { size += chunk.length; if (size > 65_536) return null; parts.push(chunk); }
  return Buffer.concat(parts).toString("utf8");
}

/** Echtheit einer Meldung prüfen („Standard Webhooks“): Signatur über Kennung, Zeit und Inhalt, höchstens fünf Minuten alt. */
function verified(headers, body) {
  const id = headers["webhook-id"], ts = headers["webhook-timestamp"];
  if (!id || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const want = createHmac("sha256", secret).update(`${id}.${ts}.${body}`).digest();
  return String(headers["webhook-signature"]).split(" ").some((s) => { const got = Buffer.from(s.replace(/^v1,/, ""), "base64"); return got.length === want.length && timingSafeEqual(got, want); });
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "POST" && url.pathname === "/openhockey/events") {
      const body = await read(req);
      if (body === null) return res.writeHead(413, { connection: "close" }).end();
      if (!verified(req.headers, body)) return res.writeHead(401).end();
      const event = JSON.parse(body);
      // Hier löscht eine echte Erweiterung ihre Daten: bei club.disabled alles zum Verein, bei player.erased und person.erased die Person.
      console.log(event.type, event.clubId);
      return res.writeHead(204).end();
    }
    const token = url.searchParams.get("token");
    if (!token) return res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Bitte aus OpenHockey öffnen. / Please open from OpenHockey.");
    const who = await call("session", { method: "POST", body: JSON.stringify({ token }) });
    const from = new Date(), to = new Date(from.getTime() + 14 * 86_400_000);
    const [{ teams }, { events }] = await Promise.all([call("teams", who), call(`events?from=${from.toISOString()}&to=${to.toISOString()}`, who)]);
    const de = who.locale === "de", name = new Map(teams.map((t) => [t.id, t.name]));
    const rows = events.map((e) => `<li>${esc(new Date(e.startsAt).toLocaleString(who.locale, { timeZone: "Europe/Berlin" }))}: ${esc(name.get(e.teamId) ?? "")}, ${esc(e.location)}</li>`).join("");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'", "referrer-policy": "no-referrer" })
      .end(`<!doctype html><html lang="${esc(who.locale)}"><title>OpenHockey</title><h1>${de ? "Nächste Termine" : "Next events"}</h1><ul>${rows}</ul>`);
  } catch (e) { console.error(String(e)); res.writeHead(502).end(); }
}).listen(port, host, () => console.log(`http://${host}:${port}`));
