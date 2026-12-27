import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * #56: Admin schaltet die mitgelieferte Beispiel-Erweiterung ein (Lizenz, Datenzugriff und Löschfrist sichtbar), ein Elternteil öffnet
 * ihre Seite in einem neuen Tab, ein zweiter Aufruf derselben Adresse geht nicht. Danach schaltet der Admin sie wieder aus.
 */
test("Erweiterung einschalten, öffnen, ausschalten (#56)", async ({ page, browser }) => {
  const parent = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await login(parent, users.parent1);
  await parent.goto("/erweiterungen");
  await expect(parent.getByText("Für dich gibt es keine Erweiterungen.")).toBeVisible();

  await login(page, users.admin);
  await page.goto("/einstellungen");
  const box = page.getByRole("region", { name: "Erweiterungen" });
  await expect(box.getByText("Version 1.0.0, Lizenz AGPL-3.0-or-later.")).toBeVisible();
  await expect(box.getByText("Liest: Teams (Name, Altersklasse, Saison); Termine (Art, Zeit, Ort, Team, ohne Notizen und Zusagen).")).toBeVisible();
  // QA ISSUE-006: Der Abschnitt fehlte in der Übersicht der Seite.
  await expect(page.getByRole("navigation", { name: "Auf dieser Seite" }).getByRole("link", { name: "Erweiterungen" })).toBeVisible();
  const toggle = box.getByRole("checkbox", { name: /^Beispiel: Nächste Termine/ });
  await toggle.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Einschalten" }).click();
  await expect(toggle).toBeChecked();
  await expect(box.getByText("Gespeichert.")).toBeVisible();
  if (process.env.SHOTS) await box.screenshot({ path: `${process.env.SHOTS}/erw-admin.png` });

  await parent.reload();
  await expect(parent.getByRole("heading", { name: "Beispiel: Nächste Termine" })).toBeVisible();
  if (process.env.SHOTS) await parent.screenshot({ path: `${process.env.SHOTS}/erw-eltern.png` });
  const popup = parent.waitForEvent("popup");
  await parent.getByRole("button", { name: "Beispiel: Nächste Termine öffnen" }).click();
  const tab = await popup;
  await expect(tab.getByRole("heading", { name: "Nächste Termine" })).toBeVisible();
  expect(new URL(tab.url()).origin).toBe("http://127.0.0.1:8090");
  expect((await tab.request.post("http://127.0.0.1:8090/openhockey/events", { data: "x".repeat(70_000) })).status()).toBe(413); // vor der Signatur begrenzt
  expect((await tab.request.get(tab.url())).status()).toBe(502); // der Schlüssel in der Adresse ist verbraucht

  await toggle.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Ausschalten" }).click();
  await expect(toggle).not.toBeChecked();
  await parent.reload();
  await expect(parent.getByText("Für dich gibt es keine Erweiterungen.")).toBeVisible();
  await parent.close();
});
