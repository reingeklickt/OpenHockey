import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";

// QA 25.12.: Ein Doppelklick auf „Anlegen“ schickte zwei gleiche POST-Anfragen (zwei Termine, zwei Mails an alle Familien).
describe("api: gleiche Anfrage zweimal", () => {
  afterEach(() => vi.unstubAllGlobals());
  function server() {
    const answers: (() => void)[] = [];
    const fetch = vi.fn(() => new Promise<Response>((ok) => { const n = answers.length + 1; answers.push(() => ok(Response.json({ id: n }))); }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", { getItem: () => null });
    return { fetch, answers };
  }

  it("ein laufendes POST wird nicht noch einmal gesendet, danach schon", async () => {
    const { fetch, answers } = server();
    const a = api("/x", { method: "POST", body: { n: 1 } }), b = api("/x", { method: "POST", body: { n: 1 } });
    expect(fetch).toHaveBeenCalledTimes(1);
    answers[0]!();
    expect(await Promise.all([a, b])).toEqual([{ id: 1 }, { id: 1 }]);
    const c = api("/x", { method: "POST", body: { n: 1 } });
    expect(fetch).toHaveBeenCalledTimes(2);
    answers[1]!();
    expect(await c).toEqual({ id: 2 });
  });

  it("anderer Inhalt, andere Adresse und andere Methoden gehen weiter einzeln raus", () => {
    const { fetch } = server();
    void api("/x", { method: "POST", body: { n: 1 } }); void api("/x", { method: "POST", body: { n: 2 } }); void api("/y", { method: "POST", body: { n: 1 } });
    void api("/x", { method: "PUT", body: { n: 1 } }); void api("/x", { method: "PUT", body: { n: 1 } }); void api("/x"); void api("/x");
    expect(fetch).toHaveBeenCalledTimes(7);
  });
});
