import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { forgetSession, HOME, login, PASSWORD, users } from "../helpers";

/** Code nach RFC 6238 aus dem Schlüssel, den die Seite zum Abschreiben zeigt (wie die App auf dem Handy). */
function totp(key: string): string {
  const bits = [...key.replace(/\s/g, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))).update(step).digest();
  return String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
async function password(page: Page, email: string) {
  await forgetSession(page);
  await page.goto("/");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Code eingeben" })).toBeVisible();
}

test("Zweiter Faktor: einrichten, mit Code und Wiederherstellungscode anmelden, Admin setzt zurück", async ({ page }) => {
  await login(page, users.parent1);
  await page.goto("/konto");
  await page.getByRole("link", { name: /Anmeldung und Sicherheit/ }).click();
  await page.getByLabel("Dein Passwort").fill("falsch-falsch");
  await page.getByRole("button", { name: "Zweiten Faktor einrichten" }).click();
  await expect(page.getByText("Passwort stimmt nicht")).toBeVisible();
  await page.getByLabel("Dein Passwort").fill(PASSWORD);
  await page.getByRole("button", { name: "Zweiten Faktor einrichten" }).click();
  await expect(page.getByRole("img", { name: "QR-Code für die Authenticator-App" })).toBeVisible();
  await page.getByText("Schlüssel von Hand eingeben").click();
  const key = await page.getByText(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/).innerText();
  await page.getByLabel("Code aus der App").fill(totp(key));
  await page.getByRole("button", { name: "Bestätigen" }).click();
  const codes = page.getByRole("list", { name: "Wiederherstellungscodes" }).getByRole("listitem");
  await expect(codes).toHaveCount(10);
  const backup = await codes.first().innerText();
  await page.getByRole("button", { name: "Ich habe die Codes gesichert" }).click();
  await expect(page.getByText("Noch 10 Codes übrig.")).toBeVisible();

  await password(page, users.parent1);
  await page.getByLabel("Code aus deiner App").fill("aaaaa-bbbbb");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Der Wiederherstellungscode stimmt nicht");
  await page.getByLabel("Code aus deiner App").fill("12345"); // eine Ziffer zu wenig: vertippter App-Code, kein Wiederherstellungscode
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Der Code stimmt nicht");
  await page.getByLabel("Code aus deiner App").fill(totp(key));
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(HOME);

  // Ohne Handy: Wiederherstellungscode, dabei das Gerät merken. Danach reicht hier das Passwort.
  await password(page, users.parent1);
  await page.getByLabel("Code aus deiner App").fill(backup.replace("-", "")); // QA 27.12.: ohne Bindestrich abgetippt
  await page.getByLabel("Auf diesem Gerät 30 Tage nicht mehr fragen").check();
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(HOME);
  await login(page, users.parent1);

  // Handy und Codes weg: Der Admin setzt zurück, danach reicht wieder das Passwort.
  await forgetSession(page);
  await login(page, users.admin);
  await page.goto("/admin");
  await page.getByRole("searchbox").first().fill(users.parent1);
  const row = page.getByRole("listitem").filter({ hasText: users.parent1 });
  await row.getByRole("button", { name: "Rollen ändern" }).click();
  await row.getByRole("button", { name: "Zweiten Faktor zurücksetzen" }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(page.getByText(/^Zweiter Faktor von .+ zurückgesetzt\.$/)).toBeVisible();
  await forgetSession(page);
  await login(page, users.parent1);
});
