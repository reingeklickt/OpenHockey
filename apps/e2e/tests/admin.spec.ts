import { expect, test } from "@playwright/test";
import { linkIn, login, users, waitForMail } from "../helpers";

test.describe("Verwaltung", () => {
  test("Admin lädt ein Elternteil ein, die Person legt ein Passwort fest und sieht das Kind", async ({ page }) => {
    const email = "neu-eltern@dummy.test";
    await login(page, users.admin);
    await page.getByRole("link", { name: "Verwaltung" }).click();
    await page.getByPlaceholder("Name").fill("Nora Neu");
    await page.getByPlaceholder("E-Mail").fill(email);
    await page.getByLabel(/Kinder/).selectOption({ label: "Greta Test" }); // U11
    await page.getByRole("button", { name: "Einladen" }).click();
    await expect(page.getByRole("status")).toContainText("Einladung per E-Mail verschickt.");
    await expect(page.getByText("Nora Neu").first()).toBeVisible();
    await expect(page.getByText(/eingeladen/).first()).toBeVisible();

    const mail = await waitForMail(email, "Einladung zu EC Dummy Eisbären");
    await page.context().clearCookies();
    await page.goto(linkIn(mail, "reset-password"));
    await expect(page).toHaveURL(/\/reset\?token=/);
    await page.getByPlaceholder("Neues Passwort").fill("einladung-passwort-1");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page).toHaveURL(/\/$/);

    await login(page, email, "einladung-passwort-1");
    await expect(page.getByRole("heading", { name: "Hallo Nora Neu" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);
  });

  test("Eltern und Trainer haben keinen Zugang zur Verwaltung", async ({ page }) => {
    for (const email of [users.parent, users.coach]) {
      await login(page, email);
      await expect(page.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);
      await page.goto("/admin");
      await expect(page.getByText("Nur für Admins.")).toBeVisible();
      await page.getByRole("button", { name: "Abmelden" }).click();
    }
  });

  test("Admin eines anderen Vereins sieht keine Personen dieses Vereins", async ({ page }) => {
    await login(page, users.foreignAdmin);
    await page.goto("/admin");
    await expect(page.getByText("Admin Fremdverein")).toBeVisible();
    await expect(page.getByText("Petra Elternteil")).toHaveCount(0);
    await expect(page.getByText("Tom Trainer")).toHaveCount(0);
  });

  test("Admin gibt der Teammanagerin die Rolle Kaderverantwortlich und entzieht sie wieder", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    const card = page.getByRole("group", { name: "Maria Manager", exact: true });
    await card.getByRole("button", { name: "Rollen ändern" }).click();
    await card.getByLabel("Vereinsrolle").selectOption({ label: "Kaderverantwortlich" }); // steht oben, Admin fragt zusätzlich nach
    await card.getByRole("button", { name: "Rolle geben" }).click();
    await expect(page.getByRole("status")).toContainText("Maria Manager ist jetzt Kaderverantwortlich.");
    await expect(card).toContainText("Kaderverantwortlich");
    await card.getByRole("button", { name: "Rollen ändern" }).click();
    await card.getByRole("button", { name: "Kaderverantwortlich entziehen" }).click();
    await expect(page.getByRole("status")).toContainText("Maria Manager ist nicht mehr Kaderverantwortlich.");
    // Die eigene Person lässt sich nicht aus dem Verein entfernen (dafür gibt es „Konto löschen“).
    const self = page.getByRole("group", { name: "Alex Admin", exact: true });
    await self.getByRole("button", { name: "Rollen ändern" }).click();
    await expect(self.getByRole("button", { name: "Aus dem Verein entfernen" })).toHaveCount(0);
  });
});
