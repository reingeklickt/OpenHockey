import { expect, test } from "@playwright/test";
import { forgetSession, login, PASSWORD, users } from "../helpers";

/** Mehrsprachigkeit Teil A: Sprachwahl im Konto und auf der Anmeldeseite. Am Ende jedes Tests steht das Konto wieder auf Deutsch. */
test.describe("Sprache (Mehrsprachigkeit)", () => {
  test("Mein Konto: auf Englisch umstellen, gilt nach neuer Anmeldung weiter, zurück auf Deutsch", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto");
    await page.getByRole("link", { name: /Sprache/ }).click();
    await page.getByRole("radio", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Language" })).toBeVisible();
    const side = page.getByRole("complementary", { name: "Main navigation" });
    await expect(side.getByRole("link", { name: "Events" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    // Neue Sitzung ohne Cookie: das Konto bringt die Sprache mit.
    await forgetSession(page);
    await page.goto("/");
    await page.getByLabel("E-Mail", { exact: true }).fill(users.parent);
    await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("complementary", { name: "Main navigation" }).getByRole("link", { name: "My account" })).toBeVisible();

    await page.goto("/konto/sprache");
    await page.getByRole("radio", { name: "Deutsch" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sprache" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
  });

  test("Anmeldeseite: Sprache wählen, nach der Anmeldung übernimmt das Konto sie", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill(users.parent1);
    await page.getByLabel("Password", { exact: true }).fill("falsch-falsch");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Wrong email or password")).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByRole("complementary", { name: "Main navigation" })).toBeVisible();

    // Andere Sitzung desselben Kontos: Englisch kommt aus dem Konto.
    await forgetSession(page);
    await login(page, users.parent1); // Anmeldeseite ist ohne Cookie deutsch (Browser de-DE)
    await expect(page.getByRole("complementary", { name: "Main navigation" })).toBeVisible();
    await page.goto("/konto/sprache");
    await page.getByRole("radio", { name: "Deutsch" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sprache" })).toBeVisible();
  });

  test("Modulseite: schon das erste HTML vom Server ist in der gewählten Sprache", async ({ page }) => {
    const title = async () => /<h1>(.*?)<\/h1>/.exec(await (await page.request.get("/verwaltung/module/duties")).text())?.[1];
    await page.goto("/");
    expect(await title()).toBe("Helferdienste");
    await page.getByRole("radio", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    expect(await title()).toBe("Helper duties");
  });
});
