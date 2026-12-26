import { expect, test, type Page } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * QA 26.12.: Issues #256, #257, #259 bis #262 und #265 (Teamvergleich, Richtwerte, Testpaket, Lesefehler beim Datenimport).
 * Die Antworten zu Testwerten sind nachgestellt, damit Reihenfolge und Zahl der Testtage feststehen.
 */
const later = () => { let open!: () => void; const wait = new Promise<void>((r) => { open = r; }); return { wait, open }; };

const metric = { key: "test_sprint_ice_fwd", name: "Sprint", short: "SP", unit: "s", better: "lower", decimals: 0 };
const day = (id: string, heldOn: string) => ({ id, name: `Testtag ${id}`, heldOn, closed: true });
const comparison = (days: ReturnType<typeof day>[], values: number[]) => ({
  complete: true, canManage: false, settings: { playerVisibility: "own" }, tests: [metric], days,
  players: [{ id: "p1", firstName: "Mia", lastName: "Muster", number: 7, mine: false }],
  results: days.map((d, i) => ({ playerId: "p1", dayId: d.id, key: metric.key, value: values[i], attempts: [values[i]], verdict: null })),
});

// Eine nachgestellte Antwort, die beim Testende noch läuft, soll den nächsten Test nicht stören.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

test.describe("Teamvergleich", () => {
  test("ein Team mit nur einem Testtag zeigt den letzten Wert, auch nach „Zwei Testtage“ (#256)", async ({ page }) => {
    await login(page, users.admin);
    const me = (await (await page.request.get("/api/me")).json()) as { teams: { id: string; archived: boolean }[] };
    const [a, b] = me.teams.filter((x) => !x.archived);
    await page.route(`**/api/teams/${a!.id}/tests`, (r) => r.fulfill({ json: comparison([day("a", "2026-09-01"), day("b", "2026-12-01")], [5, 4]) }));
    await page.route(`**/api/teams/${b!.id}/tests`, (r) => r.fulfill({ json: comparison([day("c", "2026-12-01")], [9]) }));
    await page.goto(`/tests/vergleich?team=${a!.id}`);
    const both = page.getByRole("radio", { name: "Zwei Testtage" });
    await both.click();
    await expect(page.getByLabel("Von Testtag")).toBeVisible();
    await page.getByLabel("Team", { exact: true }).selectOption(b!.id);
    await expect(page.getByRole("row", { name: /Mia Muster/ }).getByRole("cell")).toHaveText("9");
    await expect(page.getByLabel("Von Testtag")).toHaveCount(0);
    await page.getByLabel("Team", { exact: true }).selectOption(a!.id);
    await expect(both).toBeVisible();
    await both.click();
    await expect(page.getByLabel("Von Testtag")).toHaveValue("a");
  });

  test("ohne Team steht dort ein Hinweis statt der Ladeanzeige (#257)", async ({ page }) => {
    await login(page, users.admin);
    await page.route("**/api/me", async (r) => { const res = await r.fetch(); await r.fulfill({ json: { ...(await res.json()), teams: [] } }); });
    await page.goto("/tests/vergleich");
    await expect(page.getByText("Du gehörst zu keinem Team, darum gibt es hier keinen Vergleich.")).toBeVisible();
    await expect(page.getByRole("main").locator("[aria-busy=true]")).toHaveCount(0);
  });
});

test.describe("Richtwerte", () => {
  test("Verteilung: Es gilt der zuletzt gewählte Test, Fehler lassen sich wiederholen (#259)", async ({ page }) => {
    await login(page, users.admin);
    const slow = later();
    const answer = (url: string) => {
      const key = url.split("/").at(-2)!;
      return { test: { ...metric, key, name: `Verteilung ${key}` }, minGroup: 5, classes: [{ name: key, ageFrom: 9, ageTo: 10, n: 0, stats: null }] };
    };
    let n = 0;
    await page.route("**/api/tests/catalog/*/distribution", async (r) => {
      n++;
      if (n === 2) await slow.wait; // die zweite Auswahl antwortet erst nach der dritten
      if (n === 4) return r.abort();
      await r.fulfill({ json: answer(r.request().url()) });
    });
    await page.goto("/tests/richtwerte");
    const section = page.getByRole("region", { name: "Verteilung im Verein" }).or(page.locator("section", { has: page.getByRole("heading", { name: "Verteilung im Verein" }) })).first();
    const select = section.getByRole("combobox");
    await expect(section.getByRole("table")).toBeVisible();
    const [, second, third] = await select.locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
    await select.selectOption(second!);
    await expect(section.locator("[aria-busy=true]")).toBeVisible();
    await select.selectOption(third!);
    await expect(section.getByRole("rowheader", { name: third! })).toBeVisible();
    const late = page.waitForResponse((r) => r.url().includes(`/${second}/distribution`));
    slow.open();
    await late;
    await page.waitForTimeout(300);
    await expect(section.getByRole("rowheader", { name: third! })).toBeVisible();
    await select.selectOption(second!);
    await section.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(section.getByRole("rowheader", { name: second! })).toBeVisible();
  });

  test("Altersbezug umstellen lässt offene Änderungen an den Altersklassen stehen (#260)", async ({ page }) => {
    await login(page, users.admin);
    // Nichts wirklich speichern: Andere Tests rechnen mit den Altersklassen des Vereins.
    const slow = later();
    let n = 0;
    await page.route("**/api/tests/settings", async (r) => { if (++n === 2) await slow.wait; await r.fulfill({ json: {} }); });
    await page.goto("/tests/richtwerte");
    await page.getByRole("button", { name: "Altersklassen bearbeiten" }).click();
    const name = page.getByLabel("Name", { exact: true }).first();
    await name.fill("Testklasse");
    await page.getByRole("radio", { name: "Alter am Testtag" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await expect(name).toHaveValue("Testklasse");
    // Während die Altersklassen speichern, nimmt das Formular nichts mehr an, was danach verloren ginge.
    await page.getByRole("button", { name: "Altersklassen speichern" }).click();
    await expect(name).toBeDisabled();
    slow.open();
    await expect(page.getByRole("button", { name: "Altersklassen bearbeiten" })).toBeVisible();
  });
});

test.describe("Testpaket", () => {
  const pack = {
    format: "openhockey-testpaket", version: 1, name: "QA-Paket", source: "erfunden", programs: [],
    tests: [{ key: "qa_lauf", name: "QA Lauf", short: "QL", unit: "s", valueType: "time", better: "lower", decimals: 1, group: "ice", prescribed: true, ageFrom: 9, ageTo: 12 }],
    targets: [{ test: "qa_lauf", ageFrom: 9, ageTo: 10, value: 7, minValue: 9 }, { test: "qa_lauf", variant: "women", ageFrom: 9, ageTo: 10, value: 8, minValue: 10 }],
  };
  const summary = { name: "QA-Paket", source: "erfunden", applied: false, newTests: ["QA Lauf"], markedTests: [], shownTests: [], newPrograms: [], replacedPrograms: [], replacedTargets: [], targets: 1, womenTargets: 1, womenSkipped: true };
  const areaId = "00000000-0000-4000-8000-000000000001";

  /** Seite mit einem Bereich „Bereich B“; `answer` bekommt die laufende Nummer der Anfrage. */
  async function open(page: Page, answer: (n: number, apply: boolean) => Promise<"ok" | "fail">) {
    await login(page, users.admin);
    await page.route("**/api/tests/catalog", async (r) => { const res = await r.fetch(); await r.fulfill({ json: { ...(await res.json()), areas: [{ id: areaId, name: "Bereich B", archived: false }] } }); });
    let n = 0;
    await page.route("**/api/tests/packages", async (r) => {
      const { apply } = r.request().postDataJSON();
      if ((await answer(++n, apply)) === "fail") return r.abort();
      await r.fulfill({ json: { ...summary, applied: apply } });
    });
    await page.goto("/tests/richtwerte");
    await page.locator('input[type="file"]').setInputFiles({ name: "paket.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pack)) });
    await expect(page.getByText("Neue Tests: QA Lauf")).toBeVisible();
    return { apply: page.getByRole("button", { name: "Übernehmen" }), cancel: page.getByRole("button", { name: "Abbrechen" }), area: page.getByLabel(/Werte für Mädchen und Frauen/), card: page.getByRole("heading", { name: "QA-Paket" }) };
  }

  test("nach einer gescheiterten Vorschau ist nichts zu übernehmen, bis sie gelingt (#261)", async ({ page }) => {
    const ui = await open(page, async (n) => (n === 2 ? "fail" : "ok"));
    await expect(ui.apply).toBeEnabled();
    await ui.area.selectOption(areaId);
    await expect(page.getByText(/Keine Verbindung/)).toBeVisible();
    await expect(page.getByText("Neue Tests: QA Lauf")).toHaveCount(0);
    await expect(ui.apply).toBeDisabled();
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(page.getByText("Neue Tests: QA Lauf")).toBeVisible();
    await expect(ui.area).toHaveValue(areaId);
    const sent = page.waitForRequest("**/api/tests/packages");
    await ui.apply.click();
    expect((await sent).postDataJSON()).toMatchObject({ womenAreaId: areaId, apply: true });
  });

  test("„Abbrechen“ bleibt geschlossen, beim Übernehmen gibt es kein Abbrechen mehr (#262)", async ({ page }) => {
    const preview = later(), save = later();
    const ui = await open(page, async (n, apply) => { if (n === 2) await preview.wait; if (apply) await save.wait; return "ok"; });
    await ui.area.selectOption(areaId);
    await ui.cancel.click();
    await expect(ui.card).toHaveCount(0);
    const late = page.waitForResponse("**/api/tests/packages");
    preview.open();
    await late;
    await page.waitForTimeout(300);
    await expect(ui.card).toHaveCount(0);

    await page.locator('input[type="file"]').setInputFiles({ name: "paket.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pack)) });
    await ui.apply.click();
    await expect(page.getByText("Das Testpaket wird übernommen …")).toBeVisible();
    await expect(ui.cancel).toBeDisabled();
    save.open();
    await expect(page.getByText("Testpaket übernommen.")).toBeVisible();
    await expect(ui.card).toHaveCount(0);
  });
});

test.describe("Dateien", () => {
  const file = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

  test("eine nicht lesbare Datei wird gemeldet, die nächste lässt sich einlesen (#265)", async ({ page }) => {
    await login(page, users.admin);
    let sent = 0;
    page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/imports/")) sent++; });
    await page.goto("/import");
    await page.getByLabel("Was möchtest du einlesen?").selectOption("venues");
    await page.evaluate(() => {
      const read = File.prototype.text;
      let n = 0;
      File.prototype.text = function () { return n++ ? read.call(this) : Promise.reject(new DOMException("weg", "NotReadableError")); };
    });
    const input = page.getByLabel("Datei auswählen");
    await input.setInputFiles(file("hallen.csv", "halle\nQA-Halle\n"));
    await expect(page.getByText("Die Datei lässt sich nicht lesen.", { exact: false })).toBeVisible();
    expect(sent).toBe(0);
    await input.setInputFiles(file("hallen.csv", "halle\nQA-Halle\n"));
    await expect(page.getByText("Vorschau für hallen.csv: 1 neu, 0 ergänzt, 0 schon vorhanden.")).toBeVisible();
    await expect(page.getByText("Die Datei lässt sich nicht lesen.", { exact: false })).toHaveCount(0);
  });

  test("Spielplan: Die Vorschau gehört immer zur zuletzt gewählten Datei", async ({ page }) => {
    await login(page, users.coach);
    const slow = later();
    let n = 0;
    await page.route("**/api/teams/*/games/import", async (r) => { if (++n === 1) await slow.wait; await r.continue(); });
    await page.goto("/spiele");
    const input = page.getByLabel("Spielplan als CSV wählen");
    await input.setInputFiles(file("a.csv", "datum;uhrzeit;gegner\n20.03.2027;15:00;Gegner Alt\n"));
    await input.setInputFiles(file("b.csv", "datum;uhrzeit;gegner\n21.03.2027;15:00;Gegner Neu\n"));
    await expect(page.getByRole("cell", { name: "Gegner Neu" })).toBeVisible();
    const late = page.waitForResponse((r) => r.url().includes("/games/import"));
    slow.open();
    await late;
    await page.waitForTimeout(300);
    await expect(page.getByRole("cell", { name: "Gegner Neu" })).toBeVisible();
  });
});
