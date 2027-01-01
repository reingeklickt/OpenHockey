import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, users, HOME } from "../helpers";

/** M10 Kader und Profile: sportliche Angaben, Selbstpflege, Kontaktliste mit Freigabe, Hallen mit Konfliktwarnung. */

const api = <T,>(page: Page, path: string) => page.evaluate(async (p) => (await fetch(`/api${p}`)).json(), path) as Promise<T>;
/** Ortszeit für `datetime-local` (Europe/Berlin), `days` Tage ab heute um `hour` Uhr. */
const local = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * 86400_000);
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d);
  return `${day}T${String(hour).padStart(2, "0")}:00`;
};

const sportList = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "Sportliche Angaben" }) });

test.describe("M10: Kader und Profile", () => {
  test("Trainer setzt Position und Rückennummer im Profil, der Kader zeigt sie", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/kader");
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await page.getByRole("button", { name: "Sportliche Angaben bearbeiten" }).click();
    await page.getByLabel("Position").selectOption({ label: "Sturm" });
    await page.getByLabel("Rückennummer U11 A").fill("17");
    await page.getByRole("button", { name: "Speichern" }).click();
    const sport = sportList(page);
    await expect(sport.getByText("Sturm")).toBeVisible();
    await expect(sport.getByText("#17")).toBeVisible();
    await page.goto("/kader");
    await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toContainText("Sturm");
  });

  test("Eltern pflegen nur, was der Verein freigibt", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/regeln");
    const section = page.getByRole("region", { name: "Athletenprofile" });
    await section.getByLabel("Schusshand").check();
    await section.getByRole("button", { name: "Speichern" }).click();
    await expect(section.getByText("Gespeichert.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    // QA M10 ISSUE-001: Eltern erreichen das Profil ihres Kinds über „Mein Konto“ (vorher nur per direkter Adresse).
    await page.goto("/konto");
    await page.getByRole("region", { name: "Athletenprofil" }).getByRole("link", { name: /Ben/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Ben Beispiel/ })).toBeVisible();
    await page.getByRole("button", { name: "Sportliche Angaben bearbeiten" }).click();
    await expect(page.getByLabel("Position")).toHaveCount(0);
    await expect(page.getByLabel(/^Rückennummer/)).toHaveCount(0);
    await page.getByLabel(/^Schusshand/).selectOption({ label: "links" });
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(sportList(page).getByText("links")).toBeVisible();
    // Zurück, wie man gekommen ist (Eltern haben keinen Kader).
    await expect(page.getByRole("link", { name: "Zum Kader" })).toHaveCount(0);
    await page.getByRole("link", { name: "Zu Mein Konto" }).click();
    await expect(page).toHaveURL(/\/konto$/);
  });

  test("Spielerpass eintragen und verlängern, Eltern lesen nur, der Kader nennt fehlende Pässe", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/kader");
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    // QA 31.12. (ISSUE-001, 002): Auf dem Handy stand die Fehlermeldung über dem Bild und blieb nach „Abbrechen“ stehen.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByRole("button", { name: "Spielerpass eintragen" }).click();
    await page.getByLabel("Verband").fill("Verband Musterland");
    await page.getByLabel("Passnummer").fill("0012345");
    await page.getByLabel(/^Gültig ab/).fill("2026-10-01");
    await page.getByLabel(/^Gültig bis/).fill("2026-09-01");
    await page.getByRole("button", { name: "Eintragen", exact: true }).click();
    const problem = page.getByText(/Ende darf nicht vor dem Beginn liegen/);
    await expect(problem).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel("Passnummer")).toHaveValue("0012345");
    await page.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(problem).toHaveCount(0);
    await page.setViewportSize(size);

    await page.getByRole("button", { name: "Spielerpass eintragen" }).click();
    await page.getByLabel("Verband").fill("Verband Musterland");
    await page.getByLabel("Passnummer").fill("0012345");
    await page.getByLabel(/^Gültig bis/).fill("2020-07-31");
    await page.getByRole("button", { name: "Eintragen", exact: true }).click();
    const list = page.locator("section", { has: page.getByRole("heading", { name: "Spielerpass", exact: true }) });
    await expect(list.getByText("0012345")).toBeVisible();
    await expect(list.getByText("Abgelaufen")).toBeVisible();
    await page.goto("/kader");
    await expect(page.getByRole("link", { name: /Ben Beispiel/ })).toContainText("Pass abgelaufen");
    await expect(page.getByRole("link", { name: /Finn Beispiel/ })).toContainText("Pass fehlt");

    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await page.getByRole("button", { name: "Spielerpass 0012345 ändern" }).click();
    await page.getByLabel(/^Gültig bis/).fill("");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(list.getByText(/Unbefristet gültig/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto");
    await page.getByRole("region", { name: "Athletenprofil" }).getByRole("link", { name: /Ben/ }).click();
    await expect(list.getByText("0012345")).toBeVisible();
    await expect(list.getByRole("button")).toHaveCount(0);

    // Aufräumen: Ohne Pass im Team zeigt der Kader wieder keinen Hinweis (andere Tests lesen dieselben Zeilen).
    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/kader");
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await page.getByRole("button", { name: "Spielerpass 0012345 ändern" }).click();
    await page.getByRole("button", { name: "Entfernen", exact: true }).click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Entfernen", exact: true }).click();
    await expect(list.getByText("Kein Spielerpass eingetragen.")).toBeVisible();
  });

  test("Spielerpass: Während des Speicherns ist alles gesperrt, ein Fehler behält die Eingaben (#410)", async ({ page }) => {
    await login(page, users.admin);
    // Zwei Pässe nur in der Antwort, damit andere Tests den Kader unverändert lesen.
    const pass = (id: string, number: string) => ({ id, association: "Verband Musterland", number, validFrom: null, validTo: null, status: "valid" });
    await page.route(/\/api\/players\/[0-9a-f-]{36}\/profile(\?|$)/, async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), passes: [pass("a", "A-1"), pass("b", "B-2")] } }));
    let release = () => {};
    let calls = 0;
    const hold = async () => {
      const until = new Promise<void>((r) => { release = r; });
      await page.route("**/passes/a", async (r) => { calls++; await until; await r.fulfill({ status: 400, json: { message: "Gestört" } }); }, { times: 1 });
    };
    await page.goto("/kader");
    await page.getByRole("link", { name: /Ben Beispiel/ }).click();
    await page.getByRole("button", { name: "Spielerpass A-1 ändern" }).click();
    const number = page.getByLabel("Passnummer");
    await number.fill("A-9");
    await hold();
    await number.press("Enter");
    await expect(page.getByRole("button", { name: "Wird gespeichert …" })).toBeDisabled();
    await expect(number).toBeDisabled();
    await expect(page.getByRole("button", { name: "Spielerpass B-2 ändern" })).toBeDisabled();
    release();
    await expect(page.getByText("Gestört")).toBeVisible();
    await expect(number).toHaveValue("A-9");
    await hold();
    await page.getByRole("button", { name: "Entfernen", exact: true }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Entfernen", exact: true }).click();
    await expect(page.getByRole("button", { name: "Spielerpass B-2 ändern" })).toBeDisabled();
    release();
    await expect(number).toBeEnabled();
    await expect(number).toHaveValue("A-9");
    expect(calls).toBe(2);
  });

  test("Elternteil gibt sein Telefon frei und erscheint in der Kontaktliste des Trainers", async ({ page }) => {
    await login(page, users.parent1);
    await page.goto("/konto/kontakt");
    const form = page.getByRole("form", { name: "Kontaktdaten" });
    await form.getByLabel("Telefon (optional)").fill("0170 0000000");
    await form.getByLabel("Telefon in der Kontaktliste zeigen").check();
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/kontakte");
    await expect(page.getByRole("link", { name: /anrufen: 0170 0000000/ })).toBeVisible();
    await expect(page.getByText("Ben B.")).toBeVisible();
    // E-Mail ist nicht freigegeben
    await expect(page.getByRole("link", { name: /eltern1@dummy\.test/ })).toHaveCount(0);
  });

  test("Admin legt eine Halle an, Trainer bekommt bei Überschneidung die Warnung und legt trotzdem an", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module/venues");
    const add = page.getByRole("form", { name: "Halle hinzufügen" });
    await add.getByLabel("Name").fill("Eishalle Süd");
    await add.getByRole("button", { name: "Halle hinzufügen" }).click();
    await expect(page.getByText("Halle angelegt.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    const me = await api<{ teams: { id: string; name: string }[] }>(page, "/me");
    const u11 = me.teams.find((t) => t.name === "U11 A")!.id;
    const create = async (from: number, to: number) => {
      await page.goto(`/teams/${u11}/new`);
      await page.getByLabel("Art").selectOption({ label: "Training" });
      await page.getByLabel("Beginn").fill(local(20, from));
      await page.getByLabel("Ende").fill(local(20, to));
      await page.getByLabel("Halle").selectOption({ label: "Eishalle Süd" });
      await page.getByRole("button", { name: /^Anlegen/ }).click();
    };
    await create(16, 18);
    await expect(page).toHaveURL(HOME);
    await create(17, 19);
    await expect(page.getByText("Die Halle ist zu dieser Zeit schon belegt")).toBeVisible();
    await expect(page.getByText(/U11 A, Training/)).toBeVisible();
    await page.getByRole("button", { name: "Trotzdem anlegen" }).click();
    await expect(page).toHaveURL(HOME);

    // Kalender mit Hallenfilter zeigt beide Termine
    await page.goto("/kalender");
    await page.getByLabel("Halle").selectOption({ label: "Eishalle Süd" });
    await expect(page).toHaveURL(/halle=/);
  });

  test("Admin teilt der U11 eine Eiszeit zu, Termine außerhalb warnen, der Kader zeigt die Eiszeit", async ({ page }) => {
    // Wochentag von „in 27 Tagen“ in Vereinszeit (1 = Montag)
    const day = local(27, 12).slice(0, 10);
    const weekday = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    await login(page, users.admin);
    await page.goto("/verwaltung/module/venues");
    const item = page.getByRole("listitem").filter({ hasText: "Eishalle Süd" }).first();
    await item.getByRole("button", { name: "Eiszeiten" }).click();
    const form = page.getByRole("form", { name: "Eiszeit in Eishalle Süd hinzufügen" });
    await form.getByLabel("Team").selectOption({ label: "U11 A" });
    await form.getByLabel("Wochentag").selectOption(String(weekday));
    await form.getByLabel("Beginn").fill("06:00");
    await form.getByLabel("Ende").fill("07:30");
    await form.getByRole("button", { name: "Eiszeit hinzufügen" }).click();
    await expect(page.getByText("Eiszeit angelegt.")).toBeVisible();
    await expect(page.getByText(/06:00–07:30, U11 A/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    const me = await api<{ teams: { id: string; name: string }[] }>(page, "/me");
    const u11 = me.teams.find((t) => t.name === "U11 A")!.id;
    await page.goto(`/teams/${u11}/new`);
    await page.getByLabel("Beginn").fill(local(27, 16));
    await page.getByLabel("Ende").fill(local(27, 17));
    await page.getByLabel("Halle").selectOption({ label: "Eishalle Süd" });
    await page.getByRole("button", { name: /^Anlegen/ }).click();
    await expect(page.getByText(/außerhalb der Eiszeiten/)).toBeVisible();
    // Vereinfachung 21.12. (U3): die Eiszeit füllt Art, Beginn, Ende und Halle mit einem Tipp.
    await page.goto(`/teams/${u11}/new`);
    await expect(page.getByLabel("Art")).toHaveValue("training");
    await page.getByRole("group", { name: "Eiszeit übernehmen" }).getByRole("button", { name: /06:00–07:30, Eishalle Süd/ }).click();
    await expect(page.getByLabel("Beginn")).toHaveValue(/T06:00$/);
    await expect(page.getByLabel("Ende")).toHaveValue(/T07:30$/);
    await expect(page.getByLabel("Halle", { exact: true })).toHaveValue(/.+/);
    await page.goto(`/kader?team=${u11}`);
    const slots = page.locator("section", { has: page.getByRole("heading", { name: "Eiszeiten" }) });
    await expect(slots.getByText(/06:00–07:30/)).toBeVisible();
    await expect(slots.getByText("Eishalle Süd")).toBeVisible();
  });
});
