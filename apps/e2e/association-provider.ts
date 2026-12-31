import { createServer } from "node:http";

/**
 * M23 Teil B: Nachbau eines Verbandssystems für die Oberflächentests (`CONNECTION_TEST_URL`). Gültig ist nur der Schlüssel
 * „verbands-schluessel“. `PUT /games` ersetzt den Spielplan, damit ein Test eine Verlegung nachstellen kann.
 */
let games: object[] = [];

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)); };
  let body = "";
  for await (const c of req) body += c;
  if (url.pathname === "/") return json(200, {});
  if (req.method === "PUT" && url.pathname === "/games") { games = JSON.parse(body); return json(200, {}); }
  if (req.headers["x-api-key"] !== "verbands-schluessel") return json(401, {});
  if (url.pathname === "/teams") return json(200, url.searchParams.get("competition") === "liga-1" ? [{ id: "t1", name: "Dummy EV U11" }, { id: "t2", name: "EV Nordstadt U11" }] : []);
  if (url.pathname === "/games") return json(200, games);
  json(404, {});
}).listen(Number(process.env.ASSOCIATION_PORT), "127.0.0.1");
