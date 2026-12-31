import { z } from "zod";
import { remoteGameSchema, remoteTeamSchema } from "@openhockey/shared";
import { getJson, type ConnectionProvider } from "./provider";

/**
 * Nachbau für automatische Tests und Vorlage für echte Anbieter. Gibt es nur mit `CONNECTION_TEST_URL` (in Produktion verboten);
 * die Gegenseite antwortet schon im neutralen Format.
 */
export function testProvider(base: string, id = "test", needsApproval = true): ConnectionProvider {
  const at = (path: string, params: Record<string, string>) => {
    const u = new URL(path, base);
    u.search = new URLSearchParams(params).toString();
    return u;
  };
  return {
    id, name: "Testverband", credentials: ["apiKey"], needsApproval,
    listTeams: (c, competition) => getJson(at("/teams", { competition }), { "x-api-key": c.apiKey ?? "" }, z.array(remoteTeamSchema).max(500)),
    read: {
      games: (c, team) => getJson(at("/games", { competition: team.competitionId, team: team.teamId }), { "x-api-key": c.apiKey ?? "" }, z.array(remoteGameSchema).max(1000)),
    },
  };
}
