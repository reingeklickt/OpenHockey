import { expect, test } from "@playwright/test";
import { createEvent, login, users, waitForMail, openClubArea } from "../helpers";

const squad = "kader@dummy.test";

/** M2: Helferdienste, Ausfallmeldung, Fahrgemeinschaften und Teamwechsel auf einem Termin der U11. Die Schritte bauen aufeinander auf. */
test.describe.serial("Teamalltag (M2)", () => {
  const where = `Eishalle M2 ${Date.now()}`;
  const openEvent = async (page: import("@playwright/test").Page) => {
    if (!page.url().endsWith("/me")) await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where }).getByRole("link", { name: "Details und Zusagen" }).click();
    await expect(page.getByRole("heading", { name: "Helferdienste" })).toBeVisible();
  };

  test("Trainer legt Termin und Helferdienst an", async ({ page }) => {
    await login(page, users.coach);
    await createEvent(page, { location: where, days: 12 });
    await openEvent(page);
    await page.getByRole("button", { name: "Dienst anlegen" }).click();
    await page.getByLabel("Art", { exact: true }).fill("Zeitnahme");
    await page.getByLabel("Plätze", { exact: true }).fill("1");
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(page.getByText("Zeitnahme: 0 von 1 Plätzen belegt")).toBeVisible();
  });

  test("Elternteil trägt sich ein, das Elternteil eines anderen Kindes sieht den vollen Dienst", async ({ page }) => {
    await login(page, users.parent);
    await openEvent(page);
    await page.getByRole("button", { name: "Eintragen" }).click();
    await expect(page.getByText("Zeitnahme: 1 von 1 Plätzen belegt")).toBeVisible();
    await expect(page.getByRole("button", { name: "Austragen" })).toBeVisible();
    await login(page, users.parent1);
    await openEvent(page);
    await expect(page.getByRole("button", { name: "Voll" })).toBeDisabled();
  });

  test("Ausfallmeldung: nur Datum, sichtbar für Trainer und die eigenen Eltern, nicht für andere Eltern", async ({ page }) => {
    await login(page, users.parent);
    await openEvent(page);
    const until = new Date(Date.now() + 5 * 86_400_000);
    const iso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(until);
    await page.getByRole("button", { name: "Ausfall melden" }).click();
    await page.locator("input[name=until]").fill(iso);
    await page.getByRole("button", { name: "Speichern" }).click();
    const de = iso.split("-").reverse().join(".");
    await expect(page.getByText(`nicht verfügbar bis ca. ${de}`)).toBeVisible();
    // Kein Freitextfeld für Art oder Diagnose
    await expect(page.getByLabel(/Diagnose|verletzt|Grund/i)).toHaveCount(0);

    await login(page, users.coach);
    await openEvent(page);
    await expect(page.getByRole("listitem").filter({ hasText: "Anna Muster" })).toContainText(`nicht verfügbar bis ca. ${de}`);

    await login(page, users.parent1);
    await openEvent(page);
    await expect(page.getByText("nicht verfügbar")).toHaveCount(0);
    await expect(page.getByText("Anna")).toHaveCount(0);
  });

  test("Fahrgemeinschaft: Elternteil bietet Plätze an, anderes Elternteil bucht für Ben", async ({ page }) => {
    await login(page, users.parent);
    await openEvent(page);
    await page.getByRole("button", { name: "Plätze anbieten" }).click();
    await page.getByLabel("Abfahrtsort").fill("Parkplatz Schule");
    const d = new Date(Date.now() + 12 * 86_400_000);
    const p = (n: number) => String(n).padStart(2, "0");
    await page.getByLabel("Abfahrt", { exact: true }).fill(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T16:45`);
    await page.getByRole("button", { name: "Anbieten" }).click();
    await expect(page.getByText("3 von 3 Plätzen frei")).toBeVisible();

    await login(page, users.parent1);
    await openEvent(page);
    await page.getByRole("button", { name: "Mitfahren" }).click();
    await expect(page.getByText("2 von 3 Plätzen frei")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ben abmelden" })).toBeVisible();

    // Fahrer und Trainer sehen den Namen des Mitfahrers
    await login(page, users.parent);
    await openEvent(page);
    await expect(page.getByText("Mit: Ben")).toBeVisible();
    // Fahrer kann keine Fahrt mit Kindern löschen
    await page.getByRole("button", { name: "Fahrt löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("Es sind noch Kinder eingetragen");
  });

  test("Teamwechsel: Trainer beantragt, Eltern dürfen die Seite nicht nutzen", async ({ page }) => {
    await login(page, users.parent1);
    await expect(page.getByRole("link", { name: "Teamwechsel" })).toHaveCount(0);
    await page.goto("/transfers");
    await expect(page.getByText("Nur für Trainer und Kaderverantwortliche.")).toBeVisible();

    await login(page, users.coach);
    await openClubArea(page, "Teamwechsel");
    await page.getByRole("button", { name: "Wechsel beantragen" }).click();
    await page.getByLabel("Spieler").selectOption({ label: "Ben Beispiel" });
    await page.getByLabel("In Team").selectOption({ label: "U13 A" });
    await page.getByRole("button", { name: "Beantragen", exact: true }).click();
    await expect(page.getByText("Antrag gestellt")).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Ben Beispiel: U11 A → U13 A" })).toContainText("Offen");
    // Trainer entscheidet nicht
    await expect(page.getByRole("button", { name: "Genehmigen" })).toHaveCount(0);
  });

  test("Kaderverantwortliche genehmigt: Zusagen, Dienste und Mitfahrt von Ben werden frei, Eltern bekommen eine Mail", async ({ page }) => {
    await login(page, squad);
    await page.goto("/transfers");
    await page.getByRole("button", { name: "Genehmigen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Genehmigen" }).click();
    await expect(page.getByText(/Wechsel durchgeführt\. Zurückgesetzt: \d+ Zusagen?, \d+ Helferdienste?, 1 Mitfahrt\./)).toBeVisible();

    const mail = await waitForMail(users.parent1, "Teamwechsel", 40_000, "U13 A");
    expect(mail.text).toContain("Ben");

    // Ben ist raus aus dem U11-Plan der Eltern
    await login(page, users.parent1);
    await expect(page.locator("section", { hasText: where })).toHaveCount(0);

    // Die Fahrt des anderen Elternteils hat wieder 3 freie Plätze
    await login(page, users.parent);
    await openEvent(page);
    await expect(page.getByText("3 von 3 Plätzen frei")).toBeVisible();
  });
});
