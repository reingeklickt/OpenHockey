import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * v0.9.0 Teil E: Admin schaltet Wellness (auch für Minderjährige) ein, der Trainer richtet den Check-in ein, ein Elternteil
 * willigt für sein Kind ein und beantwortet den Check-in, der Trainer sieht die Werte. Ohne Einwilligung wird nicht gefragt.
 */
const berlinTime = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

test.describe("v0.9.0 Teil E: Wellness", () => {
  test("einschalten, einrichten, einwilligen, antworten, Werte nur für den Trainer", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/einstellungen");
    const mod = page.getByRole("checkbox", { name: /^Wellness Täglicher/ });
    await mod.click();
    await expect(mod).toBeChecked();
    await expect(page.getByText(/Gespeichert/).first()).toBeVisible();
    await page.reload();
    const minors = page.getByRole("checkbox", { name: /auch für Minderjährige/ });
    await expect(minors).toBeVisible();
    if (!(await minors.isChecked())) { // belastung.spec.ts kann den gemeinsamen Schalter schon eingeschaltet haben
      await minors.click();
      await expect(page.getByText("Gespeichert.").first()).toBeVisible();
    }
    await expect(minors).toBeChecked();

    await page.context().clearCookies();
    await login(page, users.coach);
    await page.goto("/umfragen");
    await expect(page.getByRole("heading", { name: "Wellness-Check-in" })).toBeVisible();
    await page.getByLabel("Uhrzeit").fill(berlinTime(new Date(Date.now() - 2 * 60_000)));
    await page.getByRole("button", { name: "Check-in einrichten" }).click();
    await expect(page.getByText(/^0 von \d+ eingewilligt$/)).toBeVisible();

    await page.context().clearCookies();
    await login(page, users.parent1);
    await page.goto("/umfragen");
    await expect(page.getByRole("link", { name: /Wellness-Check-in/ })).toHaveCount(0);
    await page.goto("/konto/wellness");
    await page.getByRole("region", { name: "Einwilligung Wellness" }).getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(page.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    await page.goto("/umfragen");
    await page.getByRole("link", { name: /Wellness-Check-in/ }).click();
    for (const q of ["Wie hast du geschlafen?", "Wie frisch fühlst du dich?", "Wie stark ist dein Muskelkater?", "Wie gestresst bist du?", "Wie ist deine Stimmung?"]) {
      await page.getByRole("group", { name: new RegExp(q.replace("?", "\\?")) }).getByRole("radio", { name: "4" }).check();
    }
    await page.getByLabel(/Wie viele Stunden hast du geschlafen/).fill("8.5");
    await page.getByRole("button", { name: "Absenden" }).click();
    await expect(page.getByText("Schon beantwortet. Danke!")).toBeVisible();

    await page.context().clearCookies();
    await login(page, users.coach);
    await page.goto("/umfragen");
    // Der Zähler zählt die heutigen Teammitglieder. Im Gesamtlauf ist Ben dann schon in die U13 gewechselt
    // (teamalltag.spec.ts), war bei Öffnung des Check-ins aber noch in der U11. Die Einwilligung prüft die Tagesübersicht.
    await expect(page.getByText(/^\d+ von \d+ eingewilligt$/)).toBeVisible();
    await page.getByRole("link", { name: /Tagesübersicht/ }).click();
    await expect(page.getByText("1 von 1 haben an diesem Tag geantwortet.")).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Ben Beispiel");
    await page.goto("/umfragen");
    await page.getByRole("link", { name: /Täglicher Check-in/ }).click();
    await expect(page.getByRole("table")).toContainText("Ben Beispiel");

    // Teil F: eigener Verlauf für die Eltern unter Mein Konto.
    await page.context().clearCookies();
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    await expect(page.getByRole("heading", { name: "Verlauf von Ben" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Stimmung" })).toBeVisible();
  });
});
