import { createServer } from "node:http";

/**
 * #171: Nachbau des Fitness-Anbieters für die Oberflächentests (`FITNESS_TEST_CLOUD_URL`). Die Anmeldeseite stimmt sofort zu; mit
 * `client_id=ablehnen` bricht sie ab wie eine Person, die dort auf „Abbrechen“ tippt, mit `client_id=stoerung` meldet sie einen Fehler des Anbieters.
 */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)); };
  req.resume();
  switch (`${req.method} ${url.pathname}`) {
    case "GET /oauth2/authorization": {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      if (url.searchParams.get("client_id") === "ablehnen") back.searchParams.set("error", "access_denied");
      else if (url.searchParams.get("client_id") === "stoerung") back.searchParams.set("error", "server_error");
      else back.searchParams.set("code", "test-code");
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    case "POST /v2/oauth2/token": return json(200, { access_token: "test-token", token_type: "bearer", expires_in: 1000, x_user_id: 1 });
    case "POST /v3/users": return json(200, {});
    case "GET /v3/exercises": return json(200, [{ id: "a1", start_time: `${day(-2)}T18:00:00`, duration: "PT1H", training_load_pro: { "user-rpe": "RPE_BRISK" } }]);
    case "GET /v3/users/sleep": return json(200, { nights: [] });
    case "DELETE /v3/users/1": res.writeHead(204).end(); return;
    default: return json(url.pathname === "/" ? 200 : 404, {});
  }
}).listen(Number(process.env.FITNESS_PORT), "127.0.0.1");
