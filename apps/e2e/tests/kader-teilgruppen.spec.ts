import { expect, test } from "@playwright/test";
import { futureLocal, login, users, openNewEvent, HOME } from "../helpers";

/**
 * M14 Teil C+D: Teilgruppe anlegen, Termin nur für die Teilgruppe (Eltern anderer Kinder sehen ihn nicht),
 * Nominieren holt einen Spieler dazu. Termin liegt weit vorn und wird am Ende abgesagt, damit spätere Specs unberührt bleiben.
 */
test.describe.serial("M14: Teilgruppen und Nominieren", () => {
  const where = `Torwarthalle E2E ${Date.now()}`;
  const group = "Torhüter E2E";

  test("Trainer legt im Kader eine Teilgruppe mit Anna an", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/kader");
    await page.getByRole("button", { name: "Neue Teilgruppe" }).click();
    const form = page.getByRole("form", { name: "Neue Teilgruppe" });
    await form.getByRole("textbox", { name: "Name" }).fill(group);
    await form.getByRole("checkbox", { name: /Anna Muster/ }).check();
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText(`Teilgruppe ${group} gespeichert.`)).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: group })).toContainText("Anna");
  });

  test("Termin für die Teilgruppe: Petra sieht ihn mit Anna, Bens Elternteil nicht", async ({ page, browser }) => {
    await login(page, users.coach);
    await page.goto("/me");
    await openNewEvent(page);
    await page.getByLabel("Art").selectOption("training");
    await page.getByLabel("Beginn").fill(futureLocal(45, "18:00"));
    await page.getByLabel("Ende").fill(futureLocal(45, "19:30"));
    await page.getByLabel("Für wen").selectOption({ label: `Teilgruppe ${group}` });
    await page.getByLabel("Ort", { exact: true }).fill(where);
    await page.getByRole("button", { name: `Anlegen und Eltern der Teilgruppe ${group} benachrichtigen` }).click();
    await expect(page).toHaveURL(HOME);
    await page.goto("/me");
    await expect(page.locator("section", { hasText: where })).toBeVisible();

    const petra = await browser.newPage();
    await login(petra, users.parent);
    await expect(petra.locator("section", { hasText: where })).toContainText("Anna");
    await petra.close();

    const other = await browser.newPage();
    await login(other, users.parent1);
    await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(other.locator("section", { hasText: where })).toHaveCount(0);
    await other.close();
  });

  test("Trainer nominiert Ben; danach sieht Bens Elternteil den Termin", async ({ page, browser }) => {
    await login(page, users.coach);
    await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where }).getByRole("link", { name: /Details/ }).click();
    await expect(page.getByText(`Teilgruppe ${group}`)).toBeVisible();
    const section = page.locator("section", { has: page.getByRole("heading", { name: "Nominieren" }) });
    await section.getByRole("checkbox", { name: /Ben Beispiel/ }).check();
    await section.getByRole("button", { name: "Nominierung speichern" }).click();
    await expect(page.getByText("1 Athlet nominiert, die Eltern bekommen eine Einladung.")).toBeVisible();

    const other = await browser.newPage();
    await login(other, users.parent1);
    await expect(other.locator("section", { hasText: where })).toContainText("Ben");
    await other.close();
  });

  test("Aufräumen: Termin absagen, dann lässt sich die Teilgruppe löschen", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/me"); // Trainerstab landet auf „Heute“
    await page.locator("section", { hasText: where }).getByRole("link", { name: /Details/ }).click();
    await page.getByRole("button", { name: "Termin absagen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Absagen" }).click();
    await expect(page.getByText("Dieser Termin fällt aus.")).toBeVisible();
    await page.goto("/kader");
    await page.getByRole("button", { name: `Teilgruppe ${group} bearbeiten` }).click();
    await page.getByRole("form", { name: `Teilgruppe ${group} bearbeiten` }).getByRole("button", { name: "Löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByText(`Teilgruppe ${group} gelöscht.`)).toBeVisible();
  });

  test("Spiel: von allen auf nur nominierte Spieler umstellen, dann den Kader wählen", async ({ page, browser }) => {
    const place = `Kaderhalle E2E ${Date.now()}`;
    await login(page, users.coach);
    await page.goto("/me");
    await openNewEvent(page);
    await page.getByLabel("Art").selectOption("game");
    await page.getByLabel("Beginn").fill(futureLocal(46, "18:00"));
    await page.getByLabel("Ende").fill(futureLocal(46, "20:00"));
    await page.getByLabel("Ort", { exact: true }).fill(place);
    await page.getByRole("button", { name: /^Anlegen und Eltern von/ }).click();
    await expect(page).toHaveURL(HOME);
    await page.goto("/me");
    await page.locator("section", { hasText: place }).getByRole("link", { name: /Details/ }).click();
    const section = page.getByRole("region", { name: "Nominieren" });
    await section.getByRole("button", { name: "Nur nominierte Athleten einladen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Nur nominierte Athleten einladen" }).click();
    await expect(section.getByText(/^0 von \d+ Athleten ausgewählt/)).toBeVisible();
    await section.getByRole("checkbox", { name: /Anna Muster/ }).check();
    await section.getByRole("button", { name: "Nominierung speichern" }).click();
    await expect(page.getByText("1 Athlet nominiert, die Eltern bekommen eine Einladung.")).toBeVisible();

    const petra = await browser.newPage();
    await login(petra, users.parent);
    await expect(petra.locator("section", { hasText: place })).toContainText("Anna");
    await petra.close();
    const other = await browser.newPage();
    await login(other, users.parent1);
    await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(other.locator("section", { hasText: place })).toHaveCount(0);
    await other.close();
    await page.getByRole("button", { name: "Termin absagen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Absagen" }).click();
    await expect(page.getByText("Dieser Termin fällt aus.")).toBeVisible();
  });

  test("Turnier gleich nur für Nominierte anlegen führt zur Auswahl", async ({ page }) => {
    await login(page, users.coach);
    await page.goto("/me");
    await openNewEvent(page);
    await page.getByLabel("Art").selectOption("tournament");
    await page.getByLabel("Beginn").fill(futureLocal(47, "09:00"));
    await page.getByLabel("Ende").fill(futureLocal(47, "17:00"));
    await page.getByLabel("Für wen").selectOption({ label: "Nur nominierte Athleten" });
    await page.getByLabel("Ort", { exact: true }).fill("Turnierhalle E2E");
    await page.getByRole("button", { name: "Anlegen und Athleten nominieren" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]+#nominieren$/);
    const section = page.getByRole("region", { name: "Nominieren" });
    await section.getByRole("button", { name: "Alle auswählen" }).click();
    await section.getByRole("button", { name: "Nominierung speichern" }).click();
    await expect(page.getByText(/Athleten nominiert, die Eltern bekommen eine Einladung/)).toBeVisible();
    await page.getByRole("button", { name: "Termin absagen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Absagen" }).click();
    await expect(page.getByText("Dieser Termin fällt aus.")).toBeVisible();
  });

  test("Stammdaten: zweites Team wird Zweitteam mit nur nominierten Terminen, Art lässt sich ändern", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("radio", { name: "Athleten" }).click();
    await page.getByLabel("Athleten suchen").fill("Carla");
    await page.getByRole("button", { name: /Carla Test/ }).click();
    await page.getByLabel("Team für Carla hinzufügen").selectOption({ label: "U13 A" });
    await expect(page.getByText("Carla aufgenommen (Zweitteam, nur nominierte Termine).")).toBeVisible();
    const row = page.getByRole("group", { name: "Carla in U13 A" });
    await expect(row.getByLabel("Art")).toHaveValue("secondary");
    await expect(row.getByLabel("Termine")).toHaveValue("nominated");
    await row.getByLabel("Art").selectOption({ label: "Gast" });
    await expect(row.getByLabel("Art")).toHaveValue("guest");
    // Stammteam bleibt U11 A; ein zweites Stammteam lehnt der Server ab
    await row.getByLabel("Art").selectOption({ label: "Stammteam" });
    await expect(page.getByText(/schon ein Stammteam/)).toBeVisible();
    // Aufräumen
    await page.getByRole("button", { name: "Aus U13 A nehmen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Aus Team nehmen" }).click();
    await expect(page.getByText("Carla ist nicht mehr in U13 A.")).toBeVisible();
  });
});
