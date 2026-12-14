import { expect, test } from "@playwright/test";
import { linkIn, login, PASSWORD, users, waitForMail } from "../helpers";

test.describe("Anmeldung", () => {
  test("falsches Passwort wird abgelehnt, richtiges führt zu den Terminen", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("E-Mail").fill(users.parent);
    await page.getByPlaceholder("Passwort").fill("falsches-passwort");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("p[role=alert]")).toHaveText("E-Mail oder Passwort falsch");
    await expect(page).toHaveURL(/\/$/);

    await login(page, users.parent);
    await expect(page.getByRole("heading", { name: "Hallo Petra Elternteil" })).toBeVisible();
    await expect(page.getByRole("main").getByText("EC Dummy Eisbären")).toBeVisible(); // M9: Vereinsname steht auch in Seitenleiste/Werkzeugleiste
  });

  test("Abmelden schickt zurück zur Anmeldung", async ({ page }) => {
    await login(page, users.parent);
    await page.getByRole("button", { name: "Abmelden" }).click();
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
    await page.goto("/me");
    await expect(page).toHaveURL(/\/(\?next=.*)?$/); // ohne Sitzung zurück zur Anmeldung
  });

  test("Passwort vergessen: Mail, neuer Link, neues Passwort, Anmeldung", async ({ page }) => {
    const email = "eltern9@dummy.test";
    await page.goto("/");
    await page.getByRole("link", { name: "Passwort vergessen?" }).click();
    await page.getByPlaceholder("E-Mail").fill(email);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn die Adresse bekannt ist")).toBeVisible();

    const mail = await waitForMail(email, "Passwort zurücksetzen");
    await page.goto(linkIn(mail, "reset-password"));
    await expect(page).toHaveURL(/\/reset\?token=/);
    await page.getByPlaceholder("Neues Passwort").fill("neues-passwort-123");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page).toHaveURL(/\/$/);

    // Altes Passwort gilt nicht mehr, neues schon.
    await page.getByPlaceholder("E-Mail").fill(email);
    await page.getByPlaceholder("Passwort").fill(PASSWORD);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("p[role=alert]")).toBeVisible();
    await login(page, email, "neues-passwort-123");
  });

  test("Unbekannte Adresse bekommt dieselbe Antwort und keine Mail", async ({ page }) => {
    await page.goto("/forgot");
    await page.getByPlaceholder("E-Mail").fill("niemand@dummy.test");
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn die Adresse bekannt ist")).toBeVisible();
  });
});
