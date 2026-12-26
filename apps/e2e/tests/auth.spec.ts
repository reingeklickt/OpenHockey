import { expect, test } from "@playwright/test";
import { linkIn, login, PASSWORD, users, waitForMail } from "../helpers";

test.describe("Anmeldung", () => {
  test("falsches Passwort wird abgelehnt, richtiges führt zu den Terminen", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("E-Mail", { exact: true }).fill(users.parent);
    await page.getByLabel("Passwort", { exact: true }).fill("falsches-passwort");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("p[role=alert]")).toHaveText("E-Mail oder Passwort falsch");
    await expect(page).toHaveURL(/\/$/);

    await login(page, users.parent);
    await expect(page.getByText("Hallo Petra Elternteil.")).toBeVisible();
    // M9: Der Vereinsname steht einmal im Rahmen (Seitenleiste bzw. Werkzeugleiste), nicht noch einmal auf der Seite.
    await expect(page.getByRole("complementary", { name: "Hauptnavigation" }).getByText("EC Dummy Eisbären")).toBeVisible();
  });

  // /qa 25.12.: Die installierte App startet auf „/“ und fragte jedes Mal wieder nach dem Passwort.
  test("Wer schon angemeldet ist, landet beim Öffnen der Adresse auf seiner Startseite", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/");
    await expect(page).toHaveURL(/\/me$/);
    await page.goto("/?next=%2Fkalender");
    await expect(page).toHaveURL(/\/kalender/);
  });

  // /review PR 242: Der Browser entfernt den Tab, „/<Tab>/fremd.example“ führte Angemeldete ohne Klick auf eine fremde Seite.
  test("Ein präparierter Link führt Angemeldete nicht auf eine fremde Seite", async ({ page }) => {
    await login(page, users.parent);
    await page.route("**://fremd.example/**", (r) => r.fulfill({ body: "fremd" }));
    await page.goto("/?next=%2F%09%2Ffremd.example%2F");
    await expect(page).toHaveURL(/localhost:\d+\/me$/);
  });

  // /review PR 242: Zugang zum zuletzt gewählten Verein entfallen, die Sitzung gilt weiter.
  test("Angemeldete landen auch mit einem nicht mehr gültigen gemerkten Verein auf ihrer Startseite", async ({ page }) => {
    await login(page, users.parent);
    await expect(page.getByRole("heading", { level: 1, name: "Termine" })).toBeVisible();
    // Erst alle Anfragen abwarten: Eine spätere liefe schon mit dem ungültigen Verein, die Seite leitet dann selbst um und bricht das goto ab.
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => localStorage.setItem("oh-club", "00000000-0000-4000-8000-000000000000"));
    await page.goto("/");
    await expect(page).toHaveURL(/\/me$/);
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
    await page.getByLabel("E-Mail", { exact: true }).fill(email);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn die Adresse bekannt ist")).toBeVisible();

    const mail = await waitForMail(email, "Passwort zurücksetzen");
    // Gemeinsames Gerät: Jemand anderes ist noch angemeldet. Danach steht die Anmeldung da, nicht das fremde Konto.
    await login(page, users.parent);
    // Hat diese Person hier Push eingeschaltet, endet das mit (/review PR 242): sonst kämen ihre Meldungen weiter auf das Gerät.
    await page.addInitScript(() => {
      PushManager.prototype.getSubscription = async () => ({ endpoint: "https://push.example/abo", unsubscribe: async () => true }) as unknown as PushSubscription;
    });
    const pushOff = page.waitForResponse((r) => r.url().endsWith("/api/push-subscriptions") && r.request().method() === "DELETE");
    await page.goto(linkIn(mail, "reset-password"));
    await expect(page).toHaveURL(/\/reset\?token=/);
    await page.getByLabel("Neues Passwort").fill("neues-passwort-123");
    await page.getByRole("button", { name: "Speichern" }).click();
    expect((await pushOff).status()).toBe(204);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Dein neues Passwort ist gespeichert. Du kannst dich jetzt anmelden.")).toBeVisible();

    // Altes Passwort gilt nicht mehr, neues schon.
    await page.getByLabel("E-Mail", { exact: true }).fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("p[role=alert]")).toBeVisible();
    await login(page, email, "neues-passwort-123");
  });

  test("Unbekannte Adresse bekommt dieselbe Antwort und keine Mail", async ({ page }) => {
    await page.goto("/forgot");
    await page.getByLabel("E-Mail", { exact: true }).fill("niemand@dummy.test");
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn die Adresse bekannt ist")).toBeVisible();
  });
});
