import { expect, test, type Page } from "@playwright/test";
import { forgetSession, linkIn, login, users, waitForMail, openClubArea, openInvite } from "../helpers";

/** Passwort über den Link aus der Einladungsmail setzen (wie admin.spec.ts). */
async function setPassword(page: Page, email: string, password: string) {
  const mail = await waitForMail(email, "Einladung zu EC Dummy Eisbären");
  await forgetSession(page);
  await page.goto(linkIn(mail, "reset-password"));
  await page.getByLabel("Neues Passwort").fill(password);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page).toHaveURL(/\/$/);
  return mail;
}
const kids = (page: Page) => page.evaluate(async () => ((await (await fetch("/api/me")).json()).kids as { firstName: string }[]).map((k) => k.firstName));

test.describe("Spielerkonten (M7)", () => {
  test("Admin lädt einen 16-Jährigen ein, er setzt sein Passwort und gibt seinem Elternteil Zugriff", async ({ page }) => {
    test.setTimeout(180_000);
    const born = `${new Date().getFullYear() - 17}-01-15`; // sicher über 16
    await login(page, users.admin);
    await openClubArea(page, "Stammdaten");
    await page.getByRole("button", { name: "Neuer Spieler" }).click();
    await page.getByLabel("Vorname").fill("Lena");
    await page.getByLabel("Nachname").fill("Konto");
    await page.getByLabel("Geburtsdatum").fill(born);
    await page.getByRole("combobox", { name: "Team", exact: true }).selectOption({ label: "U13 A" });
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(page.getByText("Lena Konto", { exact: true })).toBeVisible();

    // Elternteil für Lena (neue E-Mail) über die Verwaltung
    await openClubArea(page, "Verwaltung");
    await openInvite(page);
    await page.getByLabel("Name", { exact: true }).fill("Lars Konto");
    await page.getByLabel("E-Mail", { exact: true }).fill("lars-konto@dummy.test");
    await page.getByRole("checkbox", { name: "Lena Konto" }).check();
    await page.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Einladung per E-Mail verschickt.");

    // Spielerkonto aus den Stammdaten; die Eltern-E-Mail wird abgelehnt
    await openClubArea(page, "Stammdaten");
    await page.getByRole("button", { name: /^Lena Konto/ }).click(); // M9: Zeile aufklappen
    const invite = page.getByRole("form", { name: "Spielerkonto für Lena einladen" });
    await invite.getByLabel("E-Mail von Lena").fill("lars-konto@dummy.test");
    await invite.getByRole("button", { name: "Spielerkonto einladen" }).click();
    await expect(page.getByText(/Diese E-Mail gehört einem Elternteil/)).toBeVisible();
    await invite.getByLabel("E-Mail von Lena").fill("lena-konto@dummy.test");
    await invite.getByRole("button", { name: "Spielerkonto einladen" }).click();
    await expect(page.getByRole("status")).toContainText("Einladung an lena-konto@dummy.test verschickt");
    await expect(page.getByText(/Spielerkonto: eingeladen.*lena-konto@dummy\.test/)).toBeVisible();

    // Elternteil: Lena ist 16, ohne ihre Zustimmung sieht Lars sie nicht
    await setPassword(page, "lars-konto@dummy.test", "lars-passwort-1");
    await login(page, "lars-konto@dummy.test", "lars-passwort-1");
    expect(await kids(page)).toEqual([]);

    // Lena: eigenes Konto, Mail nennt sie, sie erlaubt Lars den Zugriff
    const mail = await setPassword(page, "lena-konto@dummy.test", "lena-passwort-1");
    expect(mail.text).toContain("als Spieler Lena");
    await login(page, "lena-konto@dummy.test", "lena-passwort-1");
    expect(await kids(page)).toEqual(["Lena"]);
    await page.goto("/konto/eltern");
    const box = page.getByRole("region", { name: "Eltern-Zugriff" });
    await expect(box).toContainText("Deine Eltern sehen deine Termine und sagen für dich zu, nur wenn du es hier erlaubst.");
    await box.getByLabel("Lars Konto darf meine Termine sehen und für mich antworten").check();
    await expect(box.getByRole("status")).toHaveText("Gespeichert.");

    await login(page, "lars-konto@dummy.test", "lars-passwort-1");
    expect(await kids(page)).toEqual(["Lena"]);
  });
});
