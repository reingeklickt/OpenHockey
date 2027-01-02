import { expect, test, type APIResponse } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * #382: Ein Testtag nimmt seine Teilnehmer aus genau einer Quelle (Kader, Teilgruppe, Termin) und hat mit Termin dessen Kalendertag
 * in Vereinszeit. Das Gerät steht auf UTC, der Termin liegt um 23:15 Uhr UTC: In Berlin ist das schon der nächste Tag.
 * Verschieben, gleichzeitiges Erfassen und Rechte prüft m16b.test.ts.
 */
test.use({ timezoneId: "UTC" });

const NOW = Date.now();
const utcDay = (days: number) => new Date(NOW + days * 86_400_000).toISOString().slice(0, 10);
const ok = async (r: APIResponse) => { expect(r.ok(), `${r.url()} ${r.status()}`).toBe(true); return r.json(); };

test("#382: Testtag mit Teilgruppe oder Termin, Verschieben mit und ohne Werte", async ({ page, browser }) => {
  await login(page, users.coach);
  const second = await browser.newPage();
  await login(second, users.coach);
  const other = second.request;
  const me = await ok(await page.request.get("/api/me"));
  const teamId = me.teams.find((t: { canManageTests: boolean }) => t.canManageTests).id as string;
  const roster = (await ok(await page.request.post("/api/test-days", { data: { teamId, name: "E2E Quelle Kader", heldOn: utcDay(5), metricKeys: ["test_broad_jump"] } }))).id as string;
  const players = (await ok(await page.request.get(`/api/test-days/${roster}`))).players as { id: string }[];
  expect(players.length).toBeGreaterThan(2);
  const group = await ok(await page.request.post(`/api/teams/${teamId}/subgroups`, { data: { name: "E2E Nachtestgruppe", playerIds: players.slice(0, 2).map((p) => p.id) } }));
  const range = (d: number) => ({ startsAt: `${utcDay(d)}T23:15:00.000Z`, endsAt: `${utcDay(d + 1)}T00:15:00.000Z` });
  const created = await ok(await page.request.post(`/api/teams/${teamId}/events`, { data: { type: "training", ...range(5), location: "Testhalle", nominatedOnly: true } }));
  const eventId = (created.id ?? created.events?.[0]?.id ?? created[0]?.id) as string;
  await ok(await page.request.put(`/api/events/${eventId}/nominations`, { data: { playerIds: [players[0]!.id] } }));
  const made = [roster];

  const open = async () => {
    await page.goto(`/tests?team=${teamId}`);
    await page.getByRole("button", { name: "Neuer Testtag" }).click();
    const form = page.getByRole("form", { name: "Neuer Testtag" });
    await form.getByLabel("Testset").selectOption({ label: "Eigene Auswahl" });
    await form.getByRole("checkbox", { name: /^Standweitsprung/ }).check();
    return form;
  };
  const create = async (form: ReturnType<typeof page.getByRole>, rows: number) => {
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page).toHaveURL(/\/tests\/[0-9a-f-]{36}$/);
    made.push(page.url().split("/").pop()!);
    await expect(page.getByRole("table").getByRole("rowheader")).toHaveCount(rows);
    return made.at(-1)!;
  };

  try {
    let form = await open();
    await form.getByLabel("Wer nimmt teil?").selectOption({ label: "E2E Nachtestgruppe" });
    await expect(form.getByText("Nur die Athleten dieser Teilgruppe.")).toBeVisible();
    await create(form, 2);

    // Termin: Datum kommt vom Termin und lässt sich nicht ändern, auch nicht mit der Tastatur. Zurück zum Kader gilt das eigene Datum wieder.
    await page.setViewportSize({ width: 390, height: 844 });
    form = await open();
    const date = form.getByLabel("Datum"), source = form.getByLabel("Wer nimmt teil?");
    await date.fill(utcDay(3));
    await source.selectOption(eventId);
    await expect(date).toHaveValue(utcDay(6));
    await expect(date).not.toBeEditable();
    await date.focus();
    await page.keyboard.press("ArrowUp");
    await expect(date).toHaveValue(utcDay(6));
    await expect(date).toHaveAccessibleDescription(/eigenen Testtag ohne Termin/);
    await source.selectOption("");
    await expect(date).toHaveValue(utcDay(3));
    await source.selectOption(eventId);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    const id = await create(form, 1);

    const day = async () => (await ok(await page.request.get(`/api/test-days/${id}`))).day.heldOn;
    const notice = page.getByText("Der zugehörige Termin liegt jetzt am");
    expect(await day()).toBe(utcDay(6));
    await ok(await page.request.patch(`/api/events/${eventId}`, { data: range(7) }));
    expect(await day()).toBe(utcDay(8));
    await page.reload();
    await expect(page.getByRole("link", { name: "Erfassen" })).toBeVisible();
    await expect(notice).toHaveCount(0);

    await page.getByRole("link", { name: "Erfassen" }).click();
    // Ohne Netz erfasst, währenddessen wandert der Termin (#382): Der Wert landet nicht still am neuen Tag.
    await expect(page.getByLabel("Versuch 1", { exact: true })).toBeVisible();
    await page.context().setOffline(true);
    await page.getByLabel("Versuch 1", { exact: true }).fill("175");
    await page.getByLabel("Versuch 1", { exact: true }).press("Tab");
    await expect(page.getByRole("status")).toContainText("1 Wert wartet");
    await ok(await other.patch(`/api/events/${eventId}`, { data: range(6) }));
    await page.context().setOffline(false);
    await expect(page.getByText(/Der Wert 175 gehört zum .* ist inzwischen am/)).toBeVisible({ timeout: 20_000 });
    // Die nächste Eingabe gilt schon für den neuen Tag, auch ohne die abgelehnte zu verwerfen.
    await page.getByLabel("Versuch 2", { exact: true }).fill("180");
    await page.getByLabel("Versuch 2", { exact: true }).press("Tab");
    await expect.poll(async () => (await ok(await page.request.get(`/api/test-days/${id}`))).results.length).toBe(1);
    expect(await day()).toBe(utcDay(7));
    await page.getByRole("button", { name: "Verwerfen und neu laden" }).click();
    await expect(page.getByText(/Der Wert 175 gehört/)).toHaveCount(0);
    await ok(await page.request.patch(`/api/events/${eventId}`, { data: range(9) }));
    expect(await day()).toBe(utcDay(7));
    await page.reload();
    await expect(notice).toBeVisible();
    await page.goto(`/tests/${id}`);
    await expect(notice).toContainText("erfasste Werte werden nicht verschoben");

    // Auf Englisch, danach zurück am alten Tag: kein Hinweis mehr.
    await ok(await page.request.patch("/api/me/settings", { data: { locale: "en" } }));
    await page.reload();
    await expect(page.getByText("The linked event is now on")).toBeVisible();
    await page.goto(`/tests?team=${teamId}`);
    await page.getByRole("button", { name: "New test day" }).click();
    await page.getByLabel("Who takes part?").selectOption(eventId);
    await expect(page.getByText("The date comes from the event.")).toBeVisible();
    await ok(await page.request.patch(`/api/events/${eventId}`, { data: range(6) }));
    await page.goto(`/tests/${id}`);
    await expect(page.getByRole("link", { name: "Record" })).toBeVisible();
    await expect(page.getByText("The linked event is now on")).toHaveCount(0);
  } finally {
    await page.request.patch("/api/me/settings", { data: { locale: "de" } });
    for (const d of made) await page.request.delete(`/api/test-days/${d}`);
    await page.request.post(`/api/events/${eventId}/cancel`);
    await second.close();
    await page.request.delete(`/api/subgroups/${group.id}`);
  }
});
