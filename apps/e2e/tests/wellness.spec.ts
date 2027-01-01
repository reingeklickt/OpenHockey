import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * v0.9.0 Teil E: Admin schaltet Wellness (auch für Minderjährige) ein, der Trainer richtet den Check-in ein, ein Elternteil
 * willigt für sein Kind ein und beantwortet den Check-in, der Trainer sieht die Werte. Ohne Einwilligung wird nicht gefragt.
 */
// Elternteil von Carla (U11). Nicht Ben: Er wechselt in teamalltag.spec.ts in die U13. Der Check-in öffnet zwei bis drei Minuten
// in der Vergangenheit und fragt das Team von damals; ob Ben noch dazugehört, hinge also von der Dauer der Tests dazwischen ab.
const parent = "eltern2@dummy.test";

const berlinTime = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

test.describe("v0.9.0 Teil E: Wellness", () => {
  test("einschalten, einrichten, einwilligen, antworten, Werte nur für den Trainer", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const mod = page.getByRole("checkbox", { name: /^Wellness Täglicher/ });
    await mod.click();
    await expect(mod).toBeChecked();
    await expect(page.getByText(/Gespeichert/).first()).toBeVisible();
    await page.getByRole("link", { name: "Wellness: Einstellungen und Seiten" }).click();
    const minors = page.getByRole("checkbox", { name: /auch für Minderjährige/ });
    await expect(minors).toBeVisible();
    if (!(await minors.isChecked())) { // belastung.spec.ts kann den gemeinsamen Schalter schon eingeschaltet haben
      await minors.click();
      await expect(page.getByText("Gespeichert.").first()).toBeVisible();
    }
    await expect(minors).toBeChecked();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung");
    await expect(page.getByRole("heading", { name: "Wellness-Check-in" })).toBeVisible();
    // Weit genug zurück, dass Ben bei der Öffnung noch in der U11 ist: Im Gesamtlauf wechselt er Minuten vorher (teamalltag.spec.ts).
    // Kurz nach Mitternacht höchstens bis 00:00, der Check-in beginnt erst heute.
    const now = berlinTime(new Date()), earlier = berlinTime(new Date(Date.now() - 30 * 60_000));
    await page.getByLabel("Uhrzeit").fill(earlier < now ? earlier : "00:00");
    await page.getByRole("button", { name: "Check-in einrichten" }).click();
    await expect(page.getByText(/^0 von \d+ eingewilligt$/)).toBeVisible();

    await forgetSession(page);
    await login(page, parent);
    await page.goto("/umfragen");
    await expect(page.getByRole("link", { name: /Wellness-Check-in/ })).toHaveCount(0);
    await page.goto("/konto/wellness");
    await page.getByRole("region", { name: "Einwilligung Wellness" }).getByRole("checkbox", { name: /Einwilligen für Carla/ }).click();
    await expect(page.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    await page.goto("/umfragen");
    await page.getByRole("link", { name: /Wellness-Check-in/ }).click();
    for (const q of ["Wie hast du geschlafen?", "Wie frisch fühlst du dich?", "Wie stark ist dein Muskelkater?", "Wie gestresst bist du?", "Wie ist deine Stimmung?"]) {
      await page.getByRole("group", { name: new RegExp(q.replace("?", "\\?")) }).getByRole("radio", { name: "4" }).check();
    }
    await page.getByLabel(/Wie viele Stunden hast du geschlafen/).fill("8.5");
    await page.getByRole("button", { name: "Absenden" }).click();
    await expect(page.getByText("Schon beantwortet. Danke!")).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung");
    await expect(page.getByText(/^1 von \d+ eingewilligt$/)).toBeVisible();
    await page.getByRole("link", { name: /Tagesübersicht/ }).click();
    await expect(page.getByText("1 von 1 haben an diesem Tag geantwortet.")).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Carla Test");
    await page.goto("/leistung");
    await page.getByRole("link", { name: /Täglicher Check-in/ }).click();
    await expect(page.getByRole("table")).toContainText("Carla Test");

    // Teil F: eigener Verlauf für die Eltern unter Mein Konto.
    await forgetSession(page);
    await login(page, parent);
    await page.goto("/konto/wellness");
    await expect(page.getByRole("heading", { name: "Verlauf von Carla" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Stimmung" })).toBeVisible();

    // #325: Die Familie sieht, dass der Trainer die Werte geöffnet hat.
    await page.goto("/konto");
    await page.getByRole("link", { name: /Wer hat gelesen/ }).click();
    const log = page.getByRole("region", { name: "Zugriffe auf Daten von Carla" });
    await expect(log.getByText(/Wellness, Übersicht im Team/).first()).toBeVisible();
    await expect(log.getByText(/Wellness, Antworten eines Tages/).first()).toBeVisible();
  });
});
