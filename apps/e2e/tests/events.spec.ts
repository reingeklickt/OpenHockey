import { expect, test } from "@playwright/test";
import { createEvent, login, mailsTo, users, waitForMail } from "../helpers";

// Ein Ablauf von der Terminanlage bis zum Abbestellen. Die Schritte bauen aufeinander auf.
test.describe.serial("Termine und Zusagen", () => {
  const where = `Eishalle E2E ${Date.now()}`;
  const where2 = `Zweite Halle ${Date.now()}`;

  test("Trainer legt einen Termin an", async ({ page }) => {
    await login(page, users.coach);
    await createEvent(page, { location: where, days: 10 });
    await expect(page.locator("section", { hasText: where })).toContainText("Training U11 A");
  });

  test("Elternteil sieht den Termin und bekommt eine Mail", async ({ page }) => {
    await login(page, users.parent);
    const card = page.locator("section", { hasText: where });
    await expect(card).toContainText("Anna: Offen");
    // Paul spielt in der U13, für ihn gibt es hier keine Abfrage.
    await expect(card).not.toContainText("Paul");
    const mail = await waitForMail(users.parent, "Neuer Termin: Training U11 A", 40_000, where);
    expect(mail.text).toContain(where);
    expect(mail.text).toContain("Für: Anna");
  });

  test("Elternteil sagt für das eigene Kind zu und wieder ab", async ({ page }) => {
    await login(page, users.parent);
    const card = page.locator("section", { hasText: where });
    await card.getByRole("button", { name: "Ja" }).click();
    await expect(card).toContainText("Anna: Zugesagt");
    await page.reload();
    await expect(page.locator("section", { hasText: where })).toContainText("Anna: Zugesagt");
    await page.locator("section", { hasText: where }).getByRole("button", { name: "Nein" }).click();
    await expect(page.locator("section", { hasText: where })).toContainText("Anna: Abgesagt");
    await page.locator("section", { hasText: where }).getByRole("button", { name: "Ja" }).click();
    await expect(page.locator("section", { hasText: where })).toContainText("Anna: Zugesagt");
  });

  test("Trainer sieht die Namensliste mit den Zusagen", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    await expectTally(page, { Ja: 1, Vielleicht: 0, Nein: 0, Offen: 9 });
    await expect(page.getByRole("listitem").filter({ hasText: "Anna Muster: Zugesagt" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Ben Beispiel: Offen" })).toBeVisible();
  });

  test("Trainer erinnert die Familien ohne Antwort, ein zweites Mal ist gesperrt", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    await page.getByRole("button", { name: "Familien erinnern" }).click();
    await page.getByRole("button", { name: "Erinnern", exact: true }).click();
    await expect(page.getByText(/\d+ Familien erinnert/)).toBeVisible();
    // Bens Eltern haben nicht geantwortet, Petra (Anna hat zugesagt) bekommt nichts.
    const mail = await waitForMail(users.parent1, "Zusage fehlt", 40_000, where);
    expect(mail.text).toContain("Ben");
    expect((await mailsTo(users.parent)).some((m) => m.subject.includes("Zusage fehlt") && m.text.includes(where))).toBe(false);
    // Während der Sperre steht statt des Knopfs, wann erinnert wurde und ab wann es wieder geht (auch nach dem Neuladen).
    await expect(page.getByRole("button", { name: "Familien erinnern" })).toHaveCount(0);
    await expect(page.getByText(/Familien heute um \d\d:\d\d Uhr erinnert\. Wieder möglich/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Familien heute um \d\d:\d\d Uhr erinnert/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Familien erinnern" })).toHaveCount(0);
  });

  test("Eltern sehen nur Zahlen und das eigene Kind, keine fremden Namen", async ({ page }) => {
    await login(page, users.parent);
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    await expectTally(page, { Ja: 1, Vielleicht: 0, Nein: 0, Offen: 9 });
    // M9: das eigene Kind steht unter „Deine Antwort“ (nur Vorname), die Zusagen zeigen Eltern nur als Zahlen.
    const own = page.getByRole("region", { name: "Deine Antwort" });
    await expect(own).toContainText("Für Anna");
    await expect(own.getByRole("button", { name: "Ja", pressed: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Zusagen" }).getByRole("listitem")).toHaveCount(0);
    await expect(page.getByText("Muster")).toHaveCount(0);
    await expect(page.getByText("Ben")).toHaveCount(0);
    await expect(page.getByText("Namen anderer Kinder sehen nur Trainer und Verantwortliche.")).toBeVisible();
    // Keine Bearbeiten-Knöpfe für Eltern
    await expect(page.getByRole("button", { name: "Ändern" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Absagen" })).toHaveCount(0);
  });

  test("Elternteil eines anderen Kindes sieht Annas Zusage nicht", async ({ page }) => {
    await login(page, users.parent1); // Eltern von Ben
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    const own = page.getByRole("region", { name: "Deine Antwort" });
    await expect(own).toContainText("Für Ben");
    await expect(own.getByRole("button", { pressed: true })).toHaveCount(0); // Ben ist offen
    await expect(page.getByText("Anna")).toHaveCount(0);
  });

  test("Abbestellen: keine Mail mehr, die Einstellung bleibt gespeichert", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/benachrichtigungen");
    const box = page.getByLabel("E-Mails bei neuen und geänderten Terminen");
    await expect(box).toBeChecked();
    await box.click(); // löst PATCH und Neuladen aus (kontrollierte Checkbox)
    await expect(page.getByLabel("E-Mails bei neuen und geänderten Terminen")).not.toBeChecked(); // nach Neuladen
    await page.reload();
    await expect(page.getByLabel("E-Mails bei neuen und geänderten Terminen")).not.toBeChecked();

    const before = (await mailsTo(users.parent)).length;
    const coach = await page.context().browser()!.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
    const coachPage = await coach.newPage();
    await login(coachPage, users.coach);
    await createEvent(coachPage, { location: where2, days: 11 });
    await coach.close();

    // Kontrolle: Eltern von Ben bekommen die Mail, also lief der Versand. Petra nicht.
    await waitForMail(users.parent1, "Neuer Termin", 40_000, where2);
    expect((await mailsTo(users.parent)).length).toBe(before);

    // Wieder anmelden geht über dieselbe Einstellung.
    await page.getByLabel("E-Mails bei neuen und geänderten Terminen").click();
    await page.reload();
    await expect(page.getByLabel("E-Mails bei neuen und geänderten Terminen")).toBeChecked();
  });

  test("Trainer ändert und sagt den Termin ab, Eltern sehen es", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where2 }).getByRole("link", { name: "Details und Zusagen" }).click();
    await page.getByRole("button", { name: "Ändern" }).click();
    await page.getByLabel("Ort", { exact: true }).fill(`${where2} (Halle 2)`);
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText(`${where2} (Halle 2)`)).toBeVisible();

    // M9: Rückfrage im eigenen Dialog statt confirm() (Absage schickt Mails, lässt sich nicht rückgängig machen)
    await page.getByRole("button", { name: "Termin absagen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Absagen" }).click();
    await expect(page.getByText("Dieser Termin fällt aus.")).toBeVisible();

    await login(page, users.parent);
    await expect(page.locator("section", { hasText: where2 })).toContainText("Fällt aus");
  });
});

test("Ein Elternteil kann keine Termine anlegen", async ({ page }) => {
  await login(page, users.parent);
  await expect(page.getByRole("link", { name: /Neuer Termin/ })).toHaveCount(0);
});

/** Designkonzept 18.12.: die Zusagen als vier Zahlen (Begriff + Zahl in einer Beschreibungsliste). */
async function expectTally(page: import("@playwright/test").Page, want: Record<string, number>) {
  const tally = page.getByLabel("Zusagen in Zahlen");
  for (const [word, n] of Object.entries(want)) {
    await expect(tally.locator("div", { has: page.locator("dt", { hasText: new RegExp(`^${word}$`) }) }).locator("dd")).toHaveText(String(n));
  }
}
