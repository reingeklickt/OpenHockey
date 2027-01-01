import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, mailsTo, users, waitForMail } from "../helpers";

/** M12: Mitteilung mit Abstimmung an ein Team, Eltern lesen und stimmen ab, Trainer sieht „gelesen“ und Ergebnis; Suche. */

test.describe("M12: Mitteilungen, Abstimmungen, Suche", () => {
  test("Trainer schreibt an U11 mit Abstimmung; Elternteil sieht den Hinweis, liest und stimmt für sein Kind ab", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/mitteilungen");
    await page.getByRole("button", { name: "Neue Mitteilung" }).click();
    const form = page.getByRole("form", { name: "Neue Mitteilung" });
    await form.getByRole("checkbox", { name: "U11 A", exact: true }).check();
    await expect(form.getByText(/Geht an \d+ Personen/)).toBeVisible();
    await form.getByLabel("Titel").fill("Saisonabschluss U11");
    await form.getByLabel("Text").fill("Wir feiern zum Saisonende gemeinsam. Bitte stimmt über den Tag ab. Infos: https://example.org/fest");
    await form.getByRole("checkbox", { name: /Mit Abstimmung/ }).check();
    await form.getByLabel("Frage").fill("Welcher Tag passt?");
    await form.getByLabel("Antwort 1").fill("Samstag");
    await form.getByLabel("Antwort 2").fill("Sonntag");
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(page.getByText(/Mitteilung an \d+ Personen gesendet/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Saisonabschluss U11/ })).toBeVisible();

    await waitForMail(users.parent1, "Mitteilung: Saisonabschluss U11", 40_000, "Welcher Tag passt?");

    await forgetSession(page);
    await login(page, users.parent1);
    await expect(page.getByText("Eine neue Mitteilung für dich.")).toBeVisible();
    await page.getByRole("link", { name: "Jetzt lesen" }).click();
    await page.getByRole("link", { name: /Saisonabschluss U11/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Saisonabschluss U11" })).toBeVisible();
    // QA M12: Links im Text sind klickbar; bei einem Kind steht dabei, für wen abgestimmt wird.
    await expect(page.getByRole("link", { name: "https://example.org/fest" })).toHaveAttribute("href", "https://example.org/fest");
    await expect(page.getByRole("form", { name: "Für Ben" })).toBeVisible();
    await page.getByRole("radio", { name: "Sonntag" }).check();
    await page.getByRole("button", { name: "Abstimmen" }).click();
    await expect(page.getByText("Stimme gespeichert.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Ergebnis" })).toContainText("Sonntag");
    await expect(page.getByRole("button", { name: "Stimme ändern" })).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/mitteilungen");
    await page.getByRole("link", { name: /Saisonabschluss U11/ }).click();
    await expect(page.getByText(/1 von \d+ Personen haben die Mitteilung/)).toBeVisible();
    await page.getByRole("button", { name: "Namen zeigen" }).click();
    await expect(page.getByText(/Geöffnet: Elternteil 1/)).toBeVisible();
    // Absender sieht bei offenen Abstimmungen, wer wofür gestimmt hat
    await expect(page.getByRole("list", { name: "Ergebnis" })).toContainText("Ben Beispiel");
  });

  test("Elternteil aus einem anderen Team sieht die Team-Mitteilung nicht; Suche findet nur Erlaubtes", async ({ page }) => {
    await login(page, users.parent1);
    await page.goto("/suche");
    await page.getByLabel("Suchbegriff").fill("Saisonabschluss");
    await expect(page.getByRole("link", { name: /Saisonabschluss U11/ })).toBeVisible();
    await page.getByLabel("Suchbegriff").fill("Carla");
    await expect(page.getByText(/Nichts gefunden zu „Carla“/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/suche?q=Carla");
    await expect(page.getByRole("link", { name: /Carla Test/ })).toBeVisible();
  });
});

/** #433: Nach verlorener Antwort zeigt das Formular, was wirklich gesendet wurde, und sendet eine geänderte Fassung nie von selbst. */
test.describe("Mitteilung nach verlorener Antwort", () => {
  const ANN = "**/api/announcements";
  type Listed = { id: string; title: string };
  const titles = (page: Page, title: string) => page.evaluate(async (t) => {
    const { items } = await (await fetch("/api/announcements")).json();
    return items.filter((i: Listed) => i.title.startsWith(t)).map((i: Listed) => i.title as string).sort();
  }, title);
  /** Der Server nimmt die nächste Mitteilung an, die Antwort kommt nie im Browser an. */
  const loseAnswer = (page: Page) => page.route(ANN, async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    await r.fetch();
    await r.abort();
  }, { times: 1 });
  const write = async (page: Page, title: string, text: string) => {
    await page.goto("/mitteilungen");
    await page.getByRole("button", { name: "Neue Mitteilung" }).click();
    const form = page.getByRole("form", { name: "Neue Mitteilung" });
    await form.getByRole("checkbox", { name: "U11 A", exact: true }).check();
    await form.getByLabel("Titel").fill(title);
    await form.getByLabel("Text").fill(text);
    return form;
  };
  test.beforeEach(({ page }) => login(page, users.coach));
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      const { items } = await (await fetch("/api/announcements")).json();
      for (const i of items.filter((x: Listed) => x.title.startsWith("Halle "))) await fetch(`/api/announcements/${i.id}`, { method: "DELETE" });
    });
  });

  test("gleiche Fassung noch einmal: eine Mitteilung, eine Mail", async ({ page }) => {
    const form = await write(page, "Halle gleich", "Training um 17 Uhr.");
    await loseAnswer(page);
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(form.getByRole("alert")).toContainText("doppelt geht sie nicht raus");
    await expect(form.getByLabel("Text")).toHaveValue("Training um 17 Uhr.");
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(page.getByText("Mitteilung gesendet.")).toBeVisible();
    await expect(form).toHaveCount(0);
    expect(await titles(page, "Halle gleich")).toEqual(["Halle gleich"]);
    await waitForMail(users.parent1, "Mitteilung: Halle gleich");
    expect((await mailsTo(users.parent1)).filter((m) => m.subject.includes("Halle gleich"))).toHaveLength(1);
  });

  test("geänderte Fassung: zeigt die gesendete, sendet erst nach Rückfrage und dann als eigene Mitteilung", async ({ page }) => {
    const form = await write(page, "Halle 17 Uhr", "Training um 17 Uhr.");
    await loseAnswer(page);
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(form.getByRole("alert")).toBeVisible();
    await form.getByLabel("Titel").fill("Halle 18 Uhr");
    await form.getByLabel("Text").fill("Training um 18 Uhr.");
    await form.getByRole("button", { name: "Senden" }).click();

    const sent = form.getByRole("alert");
    await expect(sent).toContainText("Deine frühere Fassung ist schon gesendet.");
    await expect(sent).toContainText("Halle 17 Uhr");
    await expect(sent).toContainText("Training um 17 Uhr.");
    await expect(page.getByText(/Mitteilung( an .*)? gesendet\./)).toHaveCount(0);
    await expect(form.getByLabel("Text")).toHaveValue("Training um 18 Uhr.");
    await expect(page.getByRole("link", { name: /Halle 17 Uhr/ })).toBeVisible();
    expect(await titles(page, "Halle 1")).toEqual(["Halle 17 Uhr"]);
    const [stored] = await Promise.all([page.waitForEvent("popup"), sent.getByRole("link", { name: "Gesendete Mitteilung öffnen" }).click()]);
    await expect(stored.getByText("Training um 17 Uhr.")).toBeVisible();
    await stored.close();

    await form.getByRole("button", { name: "Als neue Mitteilung senden" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Abbrechen" }).click();
    expect(await titles(page, "Halle 1")).toEqual(["Halle 17 Uhr"]);
    // Auch der neue Versand hat eine feste Kennung: geht seine Antwort verloren, sendet die Wiederholung nicht doppelt.
    await loseAnswer(page);
    await form.getByRole("button", { name: "Als neue Mitteilung senden" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Als neue Mitteilung senden" }).click();
    await expect(form.getByRole("alert")).toContainText("doppelt geht sie nicht raus");
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(page.getByText("Mitteilung gesendet.")).toBeVisible();
    expect(await titles(page, "Halle 1")).toEqual(["Halle 17 Uhr", "Halle 18 Uhr"]);
  });

  test("während des Sendens ist der Entwurf gesperrt; ohne Antwort wird er nach 30 Sekunden wieder frei, Abbrechen fragt nach", async ({ page }) => {
    await page.clock.install();
    const form = await write(page, "Halle langsam", "Training um 17 Uhr.");
    let tries = 0;
    await page.route(ANN, (r) => {
      if (r.request().method() !== "POST") return r.fallback();
      tries++;
    });
    await form.getByRole("button", { name: "Senden" }).click();
    await expect(form.getByRole("button", { name: "Wird gesendet" })).toBeDisabled();
    await expect(form.getByLabel("Titel")).toBeDisabled();
    await expect(form.getByLabel("Text")).toBeDisabled();
    await expect(form.getByRole("checkbox", { name: "U11 A", exact: true })).toBeDisabled();
    await expect(form.getByRole("button", { name: "Abbrechen" })).toBeDisabled();
    await page.clock.runFor(31_000);
    await expect(form.getByRole("alert")).toContainText("Vielleicht ist die Mitteilung trotzdem angekommen");
    await expect(form.getByLabel("Text")).toBeEnabled();
    // Derselbe Entwurf noch einmal: eine neue Anfrage, nicht das Warten auf die alte.
    await form.getByRole("button", { name: "Senden" }).click();
    await expect.poll(() => tries).toBe(2);
    await page.clock.runFor(31_000);
    await expect(form.getByLabel("Text")).toBeEnabled();
    await form.getByRole("button", { name: "Abbrechen" }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("steht noch nicht fest");
    await ask.getByRole("button", { name: "Weiter schreiben" }).click();
    await expect(form.getByLabel("Text")).toHaveValue("Training um 17 Uhr.");
    await form.getByRole("button", { name: "Abbrechen" }).click();
    await ask.getByRole("button", { name: "Verwerfen" }).click();
    await expect(form).toHaveCount(0);
  });

  test("auf Englisch: gesendete Fassung, Rückfrage und neuer Versand", async ({ page }) => {
    await page.context().addCookies([{ name: "oh-locale", value: "en", url: page.url() }]);
    await page.route("**/api/me", async (r) => {
      const res = await r.fetch();
      const me = await res.json();
      await r.fulfill({ response: res, json: { ...me, user: { ...me.user, locale: "en" } } });
    });
    await page.goto("/mitteilungen");
    await page.getByRole("button", { name: "New message" }).click();
    const form = page.getByRole("form", { name: "New message" });
    await form.getByRole("checkbox", { name: "U11 A", exact: true }).check();
    await form.getByLabel("Title").fill("Halle 5 pm");
    await form.getByLabel("Text").fill("Practice at 5 pm.");
    await loseAnswer(page);
    await form.getByRole("button", { name: "Send" }).click();
    await expect(form.getByRole("alert")).toContainText("it will not go out twice");
    await form.getByLabel("Text").fill("Practice at 6 pm.");
    await form.getByRole("button", { name: "Send" }).click();
    await expect(form.getByRole("alert")).toContainText("Your earlier version has already been sent.");
    await expect(form.getByRole("alert")).toContainText("Practice at 5 pm.");
    await form.getByRole("button", { name: "Send as a new message" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Send as a new message" }).click();
    await expect(page.getByText(/Message sent to \d+ people\./)).toBeVisible();
    expect(await titles(page, "Halle 5 pm")).toHaveLength(2);
  });
});
