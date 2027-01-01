import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, PASSWORD, users } from "../helpers";
import { OFFICE_URL } from "../playwright.config";

/**
 * M26 Teil A: Admin richtet Google Workspace ein, der Trainer verknüpft sein Konto und meldet sich damit an. Der Anbieter ist ein Nachbau
 * (`office-provider.ts`). Regeln zu Sicherheit und Trennung der Vereine: apps/api/src/office.test.ts.
 */
const person = async (page: Page, p: { subject: string; label: string; cancel?: boolean }) => expect((await page.request.put(`${OFFICE_URL}/person`, { data: p })).ok()).toBe(true);
const trainer = { subject: "trainer-1", label: "trainer@verein.example" };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
const switchModule = async (page: Page, name: RegExp, on: boolean) => {
  const box = page.getByRole("checkbox", { name });
  await expect(box).toBeVisible();
  if ((await box.isChecked()) !== on) await box.click();
  await expect(box).toBeChecked({ checked: on });
};
const officeButton = (page: Page) => page.getByRole("button", { name: "Mit Google Workspace anmelden" });

test.describe.serial("M26: Anmeldung mit dem Vereinskonto", () => {
  test("Ohne Einrichtung steht kein Knopf auf der Anmeldeseite; der Admin richtet den Zugang ein", async ({ page }) => {
    const asked = page.waitForResponse(/\/api\/office\/providers/);
    await page.goto("/");
    await asked;
    await expect(officeButton(page)).toHaveCount(0);

    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await switchModule(page, /^Vereinskonto/, true);
    await switchModule(page, /^Anmeldung mit dem Vereinskonto/, true);
    await page.goto("/verwaltung/module/office");
    await expect(page.getByLabel("Rücksprungadresse")).toHaveValue(/\/anmelden\/vereinskonto$/);
    await expect(page.getByLabel("Anmeldeseite eures Vereins")).toHaveValue(/\/\?verein=[0-9a-f-]{36}$/);
    const form = page.getByRole("form", { name: "Google Workspace" });
    await form.getByLabel("Domain des Vereins").fill("Verein.Example");
    await form.getByLabel("Client-ID der Anwendung").fill("openhockey-test");
    await form.getByLabel("Client-Geheimnis").fill("nur-fuer-den-test");
    await form.getByLabel("Vertrag zur Auftragsverarbeitung geschlossen am").fill("2026-12-01");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(form.getByText(/^Eingerichtet am .* Noch niemand hat sein Konto verknüpft\.$/)).toBeVisible();
    await expect(form.getByLabel("Domain des Vereins")).toHaveValue("verein.example");
    await expect(form.getByLabel("Client-Geheimnis")).toHaveValue("");
    await shot(page, "verwaltung");
    await page.setViewportSize({ width: 375, height: 800 });
    await noSideScroll(page);
    await shot(page, "verwaltung-handy");
  });

  test("Trainer verknüpft sein Konto, meldet sich damit an und trennt es wieder", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    // Nicht verknüpft: Der Satz sagt, was zu tun ist.
    await person(page, trainer);
    await page.goto("/");
    await officeButton(page).click();
    await expect(page.getByText(/Dieses Vereinskonto ist mit keinem OpenHockey-Konto verknüpft/)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await shot(page, "nicht-verknuepft");

    await login(page, users.coach);
    await page.goto("/konto/sicherheit");
    const section = page.getByRole("region", { name: "Vereinskonto" });
    await expect(section.getByText("Google Workspace: nicht verknüpft")).toBeVisible();
    await section.getByLabel("Dein OpenHockey-Passwort").fill("falsch-falsch");
    await section.getByRole("button", { name: "Verknüpfen" }).click();
    await expect(section.getByText("Passwort stimmt nicht")).toBeVisible();
    await section.getByLabel("Dein OpenHockey-Passwort").fill(PASSWORD);
    await section.getByRole("button", { name: "Verknüpfen" }).click();
    await expect(page.getByText(/ist jetzt mit trainer@verein\.example verknüpft/)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await page.reload(); // die Meldung ist verbraucht: kein falscher Fehler, sondern weiter zur Startseite
    await expect(page).toHaveURL(/\/start$/);
    await page.goto("/konto/sicherheit");
    await expect(section.getByText("Google Workspace: verknüpft mit trainer@verein.example")).toBeVisible();
    await shot(page, "konto");

    // Abgebrochen beim Anbieter, dann angemeldet: zurück auf die Seite, die gefragt war.
    await forgetSession(page);
    await person(page, { ...trainer, cancel: true });
    await page.goto("/?next=%2Fkonto%2Fsicherheit");
    await shot(page, "anmeldung");
    await officeButton(page).click();
    await expect(page.getByText("Die Anmeldung beim Anbieter wurde abgebrochen.")).toBeVisible();
    await person(page, trainer);
    await page.goto("/?next=%2Fkonto%2Fsicherheit");
    await officeButton(page).click();
    await expect(page).toHaveURL(/\/konto\/sicherheit$/);
    await expect(page.getByText(/^Du bist mit dem Vereinskonto angemeldet \(Google Workspace, bis /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Zweiten Faktor einrichten" })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, "sitzung");
    await page.goto("/konto/daten");
    await expect(page.getByText(/^Du bist mit dem Vereinskonto angemeldet/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Mein Konto löschen" })).toHaveCount(0);
    await expect(page.locator('[class*="surface"]:empty')).toHaveCount(0);

    // Von hier geht es ohne Umweg zur Anmeldung mit Passwort und danach zurück.
    await page.goto("/konto/sicherheit");
    await page.getByRole("button", { name: "Abmelden und mit Passwort anmelden" }).click();
    await expect(page).toHaveURL(/\/\?next=%2Fkonto%2Fsicherheit$/);
    await page.getByLabel("E-Mail", { exact: true }).fill(users.coach);
    await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page).toHaveURL(/\/konto\/sicherheit$/);
    await section.getByRole("button", { name: "Trennen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Trennen" }).click();
    await expect(section.getByText("Google Workspace: nicht verknüpft")).toBeVisible();
  });

  test("Admin verbindet den Vereinskalender, gleicht ab und trennt ihn wieder", async ({ page }) => {
    const remote = async (set?: object): Promise<{ calendars: Record<string, string>[][] }> => (await (set ? page.request.put(`${OFFICE_URL}/calendar`, { data: set }) : page.request.get(`${OFFICE_URL}/calendar`))).json();
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await switchModule(page, /^Vereinskalender beim Anbieter/, true);
    await page.goto("/verwaltung/module/office_calendar");
    const box = page.getByRole("group", { name: "Google Workspace" });
    await expect(box.getByText("Nicht verbunden.")).toBeVisible();
    // Ohne die Anmeldung führt die Seite zum Kalender, nicht zum Verknüpfen: Das gibt es dann nicht.
    await page.goto("/verwaltung/module/office");
    const access = page.getByRole("form", { name: "Google Workspace" });
    await expect(access.getByRole("link", { name: "Zum Ausprobieren dein eigenes Konto verknüpfen" })).toBeVisible();
    await switchModule(page, /^Anmeldung mit dem Vereinskonto/, false);
    await expect(access.getByRole("link", { name: "Zum Ausprobieren dein eigenes Konto verknüpfen" })).toHaveCount(0);
    await expect(page.getByLabel("Anmeldeseite eures Vereins")).toHaveCount(0);
    await access.getByRole("link", { name: "Zum Vereinskalender" }).click();
    await person(page, { subject: "kalender", label: "kalender@verein.example", cancel: true });
    await box.getByRole("button", { name: "Kalender verbinden" }).click();
    await expect(page.getByText("Die Anmeldung beim Anbieter wurde abgebrochen.")).toBeVisible();
    await page.getByRole("link", { name: "Zum Vereinskalender" }).click();
    await person(page, { subject: "kalender", label: "kalender@verein.example" });
    await box.getByRole("button", { name: "Kalender verbinden" }).click();
    await expect(page.getByText(/^Der Kalender ist mit kalender@verein\.example verbunden\./)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await page.getByRole("link", { name: "Zum Vereinskalender" }).click();
    await box.getByRole("button", { name: "Jetzt abgleichen" }).click();
    await expect(box.getByText(/Zuletzt abgeglichen: .* im Kalender\./)).toBeVisible();
    const [events] = (await remote()).calendars;
    expect(events!.length).toBeGreaterThan(0);
    expect(Object.keys(events![0]!)).not.toContain("attendees");
    await shot(page, "kalender");
    await page.setViewportSize({ width: 375, height: 800 });
    await noSideScroll(page);
    await shot(page, "kalender-handy");

    await remote({ refuse: true });
    await box.getByRole("button", { name: "Jetzt abgleichen" }).click();
    await expect(box.getByText(/Google Workspace nimmt den Zugang nicht mehr an/)).toBeVisible();
    await shot(page, "kalender-stoerung");
    const reconnect = async () => {
      await box.getByRole("button", { name: "Neu verbinden" }).click();
      await page.getByRole("link", { name: "Zum Vereinskalender" }).click();
      await expect(box.getByText(/^Verbunden mit/)).toBeVisible();
      await expect(box.getByText(/nimmt den Zugang nicht mehr an|gibt es bei Google Workspace nicht mehr/)).toHaveCount(0);
    };
    await remote({ refuse: false });
    await reconnect();
    await remote({ refuse: false, drop: true });
    await box.getByRole("button", { name: "Jetzt abgleichen" }).click();
    await expect(box.getByText(/Den Kalender von OpenHockey gibt es bei Google Workspace nicht mehr/)).toBeVisible();
    await expect(box.getByText(/im Kalender\./)).toHaveCount(0);
    await reconnect();
    expect((await remote()).calendars).toHaveLength(1);

    await box.getByRole("button", { name: "Trennen und Kalender löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Trennen und Kalender löschen" }).click();
    await expect(box.getByText("Nicht verbunden.")).toBeVisible();
    expect((await remote()).calendars).toHaveLength(0);
    await page.goto("/verwaltung/module");
    await switchModule(page, /^Vereinskalender beim Anbieter/, false);
    await switchModule(page, /^Anmeldung mit dem Vereinskonto/, true);
  });

  test("Admin entfernt den Zugang, danach ist der Knopf weg", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module/office");
    await page.getByRole("button", { name: "Zugang entfernen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Zugang entfernen" }).click();
    await expect(page.getByRole("form", { name: "Google Workspace" }).getByText("Nicht eingerichtet.")).toBeVisible();
    await page.goto("/verwaltung/module");
    await switchModule(page, /^Anmeldung mit dem Vereinskonto/, false);
    await switchModule(page, /^Vereinskonto/, false);
    await forgetSession(page);
    const asked = page.waitForResponse(/\/api\/office\/providers/);
    await page.goto("/");
    await asked;
    await expect(officeButton(page)).toHaveCount(0);
  });
});
