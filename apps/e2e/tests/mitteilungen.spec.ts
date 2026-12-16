import { expect, test } from "@playwright/test";
import { login, users, waitForMail } from "../helpers";

/** M12: Mitteilung mit Abstimmung an ein Team, Eltern lesen und stimmen ab, Trainer sieht „gelesen“ und Ergebnis; Suche. */

test.describe("M12: Mitteilungen, Abstimmungen, Suche", () => {
  test("Trainer schreibt an U11 mit Abstimmung; Elternteil sieht den Hinweis, liest und stimmt für sein Kind ab", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/mitteilungen");
    await page.getByRole("button", { name: "Neue Mitteilung" }).click();
    const form = page.getByRole("form", { name: "Neue Mitteilung" });
    await form.getByRole("checkbox", { name: "U11 A" }).check();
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

    await page.context().clearCookies();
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

    await page.context().clearCookies();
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

    await page.context().clearCookies();
    await login(page, users.coach);
    await page.goto("/suche?q=Carla");
    await expect(page.getByRole("link", { name: /Carla Test/ })).toBeVisible();
  });
});
