import { expect, test, type Page } from "@playwright/test";
import { futureLocal, login, users } from "../helpers";

/**
 * M15 Teil C: Statistik aus einem beendeten Spiel (Feldspieler, Team), Einstellungen je Team:
 * Namen für Spieler und Eltern nur nach Freigabe (D4), Auswahl der Knöpfe auf der Live-Seite.
 */

const PLACE = "Eishalle Statistik M15";
const OPPONENT = "EV Zahlenwerk";

async function openStats(page: Page) {
  await page.goto("/statistik");
  const team = page.getByLabel("Team", { exact: true });
  if (await team.count()) await team.selectOption({ label: "U11 A" });
}

test.describe.serial("M15: Statistik", () => {
  let gameId = "";

  test("Trainer erfasst ein vergangenes Spiel und sieht die Werte", async ({ page }) => {
    await login(page, users.coach);
    await page.getByRole("link", { name: /Neuer Termin U11 A/ }).click();
    await page.getByLabel("Art").selectOption("game");
    await page.getByLabel("Beginn").fill(futureLocal(-1, "10:00"));
    await page.getByLabel("Ende").fill(futureLocal(-1, "12:00"));
    await page.getByLabel("Ort", { exact: true }).fill(PLACE);
    await page.getByRole("button", { name: /Anlegen/ }).click();
    await page.getByRole("button", { name: /Trotzdem anlegen/ }).click();
    await expect(page).toHaveURL(/\/me$/);
    await page.goto(`/suche?q=${encodeURIComponent(PLACE)}`);
    await page.getByRole("link", { name: /Spiel U11 A/ }).first().click();
    const section = page.getByRole("region", { name: "Spiel", exact: true });
    await section.getByRole("button", { name: "Spieldaten anlegen" }).click();
    const form = page.getByRole("form", { name: "Spiel anlegen" });
    await form.getByLabel("Gegner").fill(OPPONENT);
    await form.getByRole("button", { name: "Spiel anlegen" }).click();
    await expect(page.getByText("Spiel angelegt.")).toBeVisible();

    await section.getByRole("link", { name: "Live erfassen" }).click();
    await expect(page).toHaveURL(/\/spiele\/[0-9a-f-]+\/live$/);
    gameId = page.url().split("/spiele/")[1]!.split("/")[0]!;
    await page.getByRole("button", { name: "Spiel starten" }).click();
    await expect(page.getByText("Spiel läuft.")).toBeVisible();
    await page.getByRole("button", { name: "Tor für uns", exact: true }).click();
    const goal = page.getByRole("form", { name: "Tor erfassen" });
    await goal.getByLabel("Torschütze").selectOption({ label: "Anna Muster" });
    await goal.getByLabel("1. Vorlage").selectOption({ label: "David Probe" });
    await goal.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Alles gesendet.")).toBeVisible();
    await page.getByRole("button", { name: "Spiel beenden" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Beenden" }).click();
    await expect(page.getByText("Spiel beendet.")).toBeVisible();

    await openStats(page);
    await expect(page.getByRole("row", { name: /Anna Muster/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /David Probe/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nach Punkte sortieren" })).toBeVisible();
    await page.getByRole("radio", { name: "Team", exact: true }).click();
    await expect(page.getByRole("link", { name: new RegExp(OPPONENT) })).toBeVisible();
  });

  test("Einstellungen: ganzes Team sieht Namen, weniger Knöpfe bei der Live-Erfassung", async ({ page }) => {
    await login(page, users.coach);
    await openStats(page);
    await page.getByRole("radio", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("radio", { name: "Ganzes Team", exact: true }).click();
    const buttons = page.getByRole("region", { name: "Knöpfe bei der Live-Erfassung" });
    await buttons.getByRole("checkbox", { name: /^Eigene Auswahl/ }).check();
    await buttons.getByRole("checkbox", { name: "Bullys", exact: true }).uncheck();
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Einstellungen gespeichert.")).toBeVisible();

    await page.goto(`/spiele/${gameId}/live`);
    await expect(page.getByRole("button", { name: "Tor für uns", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bully gewonnen" })).toHaveCount(0);
  });

  test("Eltern: mit Freigabe alle Namen, nach Zurücksetzen nur das eigene Kind", async ({ page, browser }) => {
    await login(page, users.parent);
    await openStats(page);
    await expect(page.getByRole("row", { name: /Anna Muster/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /David Probe/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Einstellungen", exact: true })).toHaveCount(0);

    const coach = await browser.newPage();
    await login(coach, users.coach);
    await openStats(coach);
    await coach.getByRole("radio", { name: "Einstellungen", exact: true }).click();
    await coach.getByRole("radio", { name: "Nur eigene Werte", exact: true }).click();
    await coach.getByRole("region", { name: "Knöpfe bei der Live-Erfassung" }).getByRole("checkbox", { name: /^Eigene Auswahl/ }).uncheck();
    await coach.getByRole("button", { name: "Speichern" }).click();
    await expect(coach.getByText("Einstellungen gespeichert.")).toBeVisible();
    await coach.close();

    await page.reload();
    await expect(page.getByRole("row", { name: /Anna Muster/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /David Probe/ })).toHaveCount(0);
    await expect(page.getByText("Du siehst nur deine eigenen Werte")).toBeVisible();
  });
});
