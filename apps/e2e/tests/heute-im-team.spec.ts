import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/** „Heute im Team“ mit festen Antworten der API: Was es (noch) nicht gibt, steht nicht als „verfügbar“ oder „wie sonst“ da. */
test("Heute im Team: ohne Vergleichswerte „beantwortet“, außerhalb des Kaders keine Angabe zur Verfügbarkeit", async ({ page }) => {
  const [neu, alt, weg] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch(), body = await res.json();
    if (!res.ok()) return route.fulfill({ response: res });
    return route.fulfill({ response: res, json: { ...body, modules: [...body.modules, "wellness"], teams: body.teams.map((t: object) => ({ ...t, canViewNames: true, canViewWellness: true })) } });
  });
  await page.route("**/api/teams/*/overview", (r) => r.fulfill({ json: { players: [{ id: neu, firstName: "Nele", lastName: "Neu", unavailableUntil: null }, { id: alt, firstName: "Alva", lastName: "Alt", unavailableUntil: null }], upcoming: [] } }));
  const mood = (baseline: boolean) => ({ wellness_mood: { value: 3, baseline, deviation: null }, wellness_sleep: null });
  await page.route("**/api/teams/*/wellness/day", (r) => r.fulfill({ json: { players: [
    { playerId: neu, name: "Nele Neu", answered: true, values: mood(false) },
    { playerId: alt, name: "Alva Alt", answered: true, values: mood(true) },
    { playerId: weg, name: "Willi Weg", answered: true, values: mood(true) },
  ] } }));
  await login(page, users.coach);
  await page.goto("/leistung/heute");
  const row = (name: string) => page.getByRole("row", { name });
  await expect(row("Nele Neu").getByRole("cell")).toHaveText(["verfügbar", "beantwortet"]);
  await expect(row("Alva Alt").getByRole("cell")).toHaveText(["verfügbar", "wie sonst"]);
  await expect(row("Willi Weg").getByRole("cell")).toHaveText(["–", "wie sonst"]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/heute.png`, fullPage: true });
});
