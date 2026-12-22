import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/** #93: Admin plant einen Lehrgang für zwei Teams, ein Elternteil sagt für sein Kind zu, der Trainer sieht Teilnehmer und Aufgaben. */

const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };

test.describe("#93 Maßnahmen über mehrere Teams", () => {
  test("anlegen, Teilnehmer, Termin und Aufgabe, Zusage der Eltern, Sicht des Trainers, löschen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/massnahmen");
    await page.getByRole("button", { name: "Neue Maßnahme" }).click();
    const form = page.getByRole("form", { name: "Neue Maßnahme" });
    await form.getByLabel("Titel").fill("E2E-Lehrgang");
    await form.getByLabel("Art").selectOption("camp");
    await form.getByLabel("Von").fill(day(20));
    await form.getByLabel("Bis").fill(day(22));
    await form.getByLabel("Ort").fill("Sportschule");
    await form.getByRole("checkbox", { name: "U11 A", exact: true }).check();
    await form.getByRole("checkbox", { name: "U13 A" }).check();
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "E2E-Lehrgang" })).toBeVisible();

    await page.getByRole("button", { name: "Teilnehmer wählen" }).click();
    const u11 = page.getByRole("group", { name: "U11 A" });
    await u11.getByRole("checkbox", { name: /Ganzer Kader/ }).check();
    await u11.getByRole("checkbox", { name: "Tom Trainer" }).check();
    await page.getByLabel("Aufgabe von Tom Trainer bei der Maßnahme").fill("Leitung");
    await page.getByRole("button", { name: /Teilnehmer speichern/ }).click();
    await expect(page.getByText(/eingeladen/).first()).toBeVisible();
    await expect(page.getByText("Leitung", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Termin hinzufügen" }).click();
    const ev = page.getByRole("form", { name: "Termin hinzufügen" });
    await ev.getByLabel("Titel").fill("Anreise");
    await ev.getByLabel("Ort").fill("Bahnhof");
    await ev.getByRole("button", { name: "Termin anlegen" }).click();
    await expect(page.getByText("Anreise")).toBeVisible();

    await page.getByRole("button", { name: "Aufgabe hinzufügen" }).click();
    const task = page.getByRole("form", { name: "Aufgabe hinzufügen" });
    await task.getByLabel("Aufgabe").fill("Unterkunft buchen");
    await task.getByLabel("Verantwortlich").selectOption({ label: "Tom Trainer" });
    await task.getByRole("button", { name: "Aufgabe anlegen" }).click();
    await expect(page.getByText("Verantwortlich: Tom Trainer")).toBeVisible();

    // Eltern von Ben (U11) finden die Maßnahme in der Navigation und sagen zu.
    await forgetSession(page);
    await login(page, users.parent1);
    // Vereinfachung 21.12.: Maßnahmen stehen als Umschalter beim Kalender.
    await page.getByRole("complementary", { name: "Hauptnavigation" }).getByRole("link", { name: "Kalender", exact: true }).click();
    await page.getByRole("navigation", { name: "Unterseiten" }).getByRole("link", { name: "Maßnahmen" }).click();
    await page.getByRole("link", { name: /E2E-Lehrgang/ }).click();
    await expect(page.getByText("Für Ben")).toBeVisible();
    await expect(page.getByText("Unterkunft buchen")).toHaveCount(0);
    await page.getByRole("radiogroup", { name: "Für Ben" }).getByRole("radio", { name: "Zugesagt" }).click();
    await expect(page.getByText("1 zugesagt")).toBeVisible();

    // Trainer: sieht Teilnehmer und Aufgaben, setzt seine Aufgabe auf erledigt.
    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/massnahmen");
    await page.getByRole("link", { name: /E2E-Lehrgang/ }).click();
    await expect(page.getByRole("heading", { name: "Aufgaben" })).toBeVisible();
    await page.getByLabel("Status von „Unterkunft buchen“").selectOption("done");
    await expect(page.getByText("1 von 1 Aufgaben erledigt")).toBeVisible();
    await expect(page.getByRole("button", { name: "Löschen" })).toHaveCount(0);

    // Aufräumen: Admin löscht die Maßnahme (andere Tests sehen sie dann nicht in der Navigation).
    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/massnahmen");
    await page.getByRole("link", { name: /E2E-Lehrgang/ }).click();
    await page.getByRole("button", { name: "Löschen", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen", exact: true }).click();
    await expect(page.getByText("Keine kommenden Maßnahmen.")).toBeVisible();
  });
});
