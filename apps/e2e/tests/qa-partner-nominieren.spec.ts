import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/** Funde aus /qa vom 27.12.2026: Partner des Vereins, Termine nur für Nominierte, neuer Trainingsplan. */
async function context(page: Page) {
  const me = await (await page.request.get("/api/me")).json();
  return {
    teamId: me.teams.find((t: { canCreateEvents: boolean; archived: boolean }) => t.canCreateEvents && !t.archived)?.id as string,
    headers: { origin: new URL(page.url()).origin, "x-club-id": me.activeClubId as string },
  };
}
async function created<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), await res.text()).toBe(true);
  return res.json() as Promise<T>;
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test("Termin nur für Nominierte ohne Auswahl steht unter „Braucht dich“ und warnt im Kader", async ({ page }) => {
  await login(page, users.coach);
  const { teamId, headers } = await context(page);
  const startsAt = new Date(Date.now() + 30 * 3600_000), endsAt = new Date(startsAt.getTime() + 2 * 3600_000);
  const [ev] = await created<{ id: string }[]>(await page.request.post(`/api/teams/${teamId}/events`, {
    headers, data: { type: "game", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), location: "Ohne Kader", nominatedOnly: true },
  }));
  const id = ev!.id;

  await page.goto(`/kader?team=${teamId}`);
  const row = page.getByRole("link", { name: /nur Nominierte/ }).filter({ hasText: "niemand nominiert" });
  await expect(row).toHaveAttribute("href", `/events/${id}`);
  await page.goto("/start");
  const task = page.getByRole("list", { name: "Braucht dich" }).getByRole("link", { name: /0 Athleten nominiert/ });
  await expect(task).toHaveAttribute("href", `/events/${id}#nominieren`);
  await task.click();
  const section = page.getByRole("region", { name: "Nominieren" });
  await section.getByRole("button", { name: "Alle auswählen" }).click();
  await section.getByRole("button", { name: "Nominierung speichern" }).click();
  await expect(page.getByText(/Athleten nominiert, die Eltern bekommen eine Einladung/)).toBeVisible();
  // Der Anker gilt einmal: Nach dem Ändern bleibt die Seite beim Termin und springt nicht wieder zu „Nominieren“.
  await page.getByRole("button", { name: "Termin ändern" }).click();
  await page.getByRole("textbox", { name: "Ort" }).fill("Mit Kader");
  const reloaded = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/events/${id}/nominations`));
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await reloaded;
  await expect(page.getByRole("link", { name: "Mit Kader" })).toBeVisible();
  await expect(section.getByRole("status")).toBeVisible();
  await expect(page.getByRole("button", { name: "Termin ändern" })).toBeInViewport();
  await page.goto("/start");
  await expect(page.getByRole("list", { name: "Braucht dich" })).toBeVisible();
  await expect(task).toHaveCount(0);
  expect((await page.request.post(`/api/events/${id}/cancel`, { headers })).ok()).toBe(true);
});

test("Neuer Trainingsplan und neue Vorlage laden ohne Abweichung zwischen Server und Browser", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, users.coach);
  const { teamId } = await context(page);
  for (const [query, title] of [["", "Neuer Trainingsplan"], ["&vorlage=1", "Neue Vorlage"]] as const) {
    await page.goto(`/training/plan/neu?team=${teamId}${query}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("Partnerseite: Ladefehler mit Ausweg, offene Einladung, späterer Beginn, Link zum Original", async ({ page }) => {
  await login(page, users.admin);
  const { headers } = await context(page);
  const post = async (path: string, data: object) => (await created<{ id: string }>(await page.request.post(`/api${path}`, { headers, data }))).id;
  const put = async (moduleId: string, enabled: boolean) => {
    await page.goto("/verwaltung/module");
    const box = page.getByRole("checkbox", { name: new RegExp(`^${moduleId}`) });
    await expect(box).toBeVisible();
    if ((await box.isChecked()) !== enabled) await box.click();
    await expect(box).toBeChecked({ checked: enabled });
  };
  await put("Partner Externe", true);
  const partner = await post("/partners", { name: "QA Praxis", kind: "physio", visibility: "club" });
  const later = await post("/partners", { name: "QA Später", kind: "physio", startsOn: day(20) });
  const group = await post("/groups", { name: "QA Praxisgruppe", partnerId: partner });
  // Konto mit Passwort: die Einladung wartet auf eine Bestätigung.
  await post(`/partners/${partner}/contacts`, { name: "Petra Praxis", email: users.parent });
  await post(`/partners/${partner}/agreements`, { title: "Mit Link", kind: "privacy", filedAt: "https://ablage.example/absprache" });
  await post(`/partners/${partner}/agreements`, { title: "Mit Ordner", kind: "privacy", filedAt: "Ordner Vorstand" });

  await page.goto("/partner");
  await expect(page.getByRole("link", { name: /QA Später/ })).toContainText("Beginnt am");

  const url = `**/api/partners/${partner}`;
  await page.route(url, (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.goto(`/partner/${partner}`);
  const retry = page.getByRole("button", { name: "Erneut versuchen" });
  await expect(retry).toBeVisible();
  await page.unroute(url);
  await retry.click();
  await expect(page.getByRole("heading", { level: 1, name: "QA Praxis" })).toBeVisible();

  await expect(page.getByRole("link", { name: "https://ablage.example/absprache" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByText("Original: Ordner Vorstand")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ordner Vorstand" })).toHaveCount(0);

  await page.getByRole("button", { name: "Einladen", exact: true }).click();
  await page.getByRole("form", { name: "Petra Praxis einladen" }).getByRole("button", { name: "Einladung senden" }).click();
  await expect(page.getByText("eingeladen, noch nicht bestätigt")).toBeVisible();

  // Einen unbekannten Partner rettet kein neuer Versuch.
  await page.goto("/partner/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("main").getByRole("alert").or(page.getByRole("main").getByText(/nicht gefunden/i)).first()).toBeVisible();
  await expect(retry).toHaveCount(0);

  await page.goto("/verein");
  await expect(page.getByText(/Bei Partnern trägt der Verein die Kontaktdaten/)).toBeVisible();

  // Aufräumen für die folgenden Tests.
  for (const path of [`/groups/${group}`, `/partners/${partner}`, `/partners/${later}`]) expect((await page.request.delete(`/api${path}`, { headers })).ok()).toBe(true);
  await put("Partner Externe", false);
});
