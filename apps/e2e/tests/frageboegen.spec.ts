import { expect, test } from "@playwright/test";
import { login, users, waitForMail } from "../helpers";

/** v0.9.0 Teil D: Trainer legt einen Fragebogen an, ein Elternteil antwortet für sein Kind, der Trainer sieht das Ergebnis. */

const berlin = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  .format(d).replace(" ", "T");

test.describe("v0.9.0 Teil D: Fragebögen", () => {
  test("anlegen, Benachrichtigung, für das Kind antworten, Ergebnis mit Namen nur für den Trainer", async ({ page }) => {
    const now = berlin(new Date(Date.now() - 2 * 60_000));
    await login(page, users.coach);
    await page.goto("/umfragen");
    await page.getByRole("button", { name: "Neuer Fragebogen" }).click();
    const form = page.getByRole("form", { name: "Neuer Fragebogen" });
    await form.getByLabel("Titel").fill("E2E-Feedback");
    await form.getByLabel("Uhrzeit").fill(now.slice(11, 16));
    await form.getByLabel("Am", { exact: true }).fill(now.slice(0, 10));
    await form.getByLabel("Frage", { exact: true }).fill("Wie hat dir die Woche gefallen?");
    await form.getByLabel("Beschriftung Anfang").fill("gar nicht");
    await form.getByLabel("Beschriftung Ende").fill("sehr gut");
    await form.getByRole("checkbox", { name: "Pflichtfrage" }).check();
    await form.getByRole("button", { name: "Frage hinzufügen" }).click();
    await form.getByLabel("Art").nth(1).selectOption("text");
    await form.getByLabel("Frage", { exact: true }).nth(1).fill("Was wünschst du dir?");
    await form.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "E2E-Feedback" })).toBeVisible();
    await expect(page.getByText("0 von 10 geantwortet")).toBeVisible();

    await waitForMail(users.parent1, "Fragebogen: E2E-Feedback", 40_000, "Antworten in der App");

    await page.context().clearCookies();
    await login(page, users.parent1);
    await page.goto("/umfragen");
    await page.getByRole("link", { name: /E2E-Feedback/ }).click();
    await expect(page.getByText("Für Ben")).toBeVisible();
    await page.getByRole("radio", { name: "4" }).check();
    await page.getByLabel("Was wünschst du dir?").fill("Mehr Torschuss");
    await page.getByRole("button", { name: "Absenden" }).click();
    await expect(page.getByText("Schon beantwortet. Danke!")).toBeVisible();
    // Ergebnis nur für den Trainerstab (Standard): kein Ergebnis-Abschnitt für Eltern.
    await expect(page.getByRole("heading", { name: "Ergebnis" })).toHaveCount(0);

    await page.context().clearCookies();
    await login(page, users.coach);
    await page.goto("/umfragen");
    await page.getByRole("link", { name: /E2E-Feedback/ }).click();
    await page.getByRole("link", { name: /1 von 10 geantwortet/ }).click();
    await expect(page.getByText("1 von 10 haben geantwortet.")).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Ben Beispiel");
    await expect(page.getByRole("table")).toContainText("Mehr Torschuss");
  });
});
