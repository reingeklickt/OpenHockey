import { expect, test } from "@playwright/test";
import { futureLocal, login, users } from "../helpers";

/**
 * M15 Teil B: Live-Erfassung mit Warteschlange ohne Netz, Spielbericht zum Korrigieren,
 * Eltern sehen im Bericht nur die Beteiligung des eigenen Kindes (D4, Standard „nur eigene“).
 */

const PLACE = "Eishalle Live M15";
const OPPONENT = "ERC Probehausen";

test.describe.serial("M15: Live-Erfassung und Spielbericht", () => {
  let gameId = "";

  test("Trainer erfasst live, auch ohne Netz, und korrigiert im Spielbericht", async ({ page, context }) => {
    await login(page, users.coach);
    await page.getByRole("link", { name: /Neuer Termin U11 A/ }).click();
    await page.getByLabel("Art").selectOption("game");
    await page.getByLabel("Beginn").fill(futureLocal(10, "11:00"));
    await page.getByLabel("Ende").fill(futureLocal(10, "13:00"));
    await page.getByLabel("Ort", { exact: true }).fill(PLACE);
    await page.getByRole("button", { name: /Anlegen/ }).click();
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
    await expect(page.getByLabel("Spielstand 0:0")).toBeVisible();
    await page.getByRole("button", { name: "Spiel starten" }).click();
    await expect(page.getByText("Spiel läuft.")).toBeVisible();

    // Tor mit zwei Vorlagen
    await page.getByRole("button", { name: "Tor für uns", exact: true }).click();
    const goal = page.getByRole("form", { name: "Tor erfassen" });
    await goal.getByLabel("Torschütze").selectOption({ label: "Carla Test" });
    await goal.getByLabel("1. Vorlage").selectOption({ label: "David Probe" });
    await goal.getByLabel("2. Vorlage").selectOption({ label: "Emil Muster" });
    await goal.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Alles gesendet.")).toBeVisible();
    await expect(page.getByLabel("Spielstand 1:0")).toBeVisible();
    await expect(page.getByText("Carla Test (David Probe, Emil Muster)")).toBeVisible();

    // Ohne Netz: Schuss und Tor landen in der Warteschlange
    await context.setOffline(true);
    await page.getByRole("button", { name: "Schuss von uns", exact: true }).click();
    await page.getByRole("button", { name: "Tor für uns", exact: true }).click();
    await page.getByRole("form", { name: "Tor erfassen" }).getByLabel("Torschütze").selectOption({ label: "Anna Muster" });
    await page.getByRole("form", { name: "Tor erfassen" }).getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("2 Einträge warten aufs Senden")).toBeVisible();
    await expect(page.getByLabel("Spielstand 2:0")).toBeVisible();

    // Netz wieder da: beides kommt an
    await context.setOffline(false);
    await expect(page.getByText("Alles gesendet.")).toBeVisible({ timeout: 15_000 });

    // Spielbericht: alles da, Korrektur mit Spielzeit
    await page.goto(`/spiele/${gameId}`);
    await expect(page.getByLabel("Spielstand 2:0")).toBeVisible();
    const flow = page.getByRole("region", { name: "Ablauf" });
    await expect(flow.getByText("Tor für uns")).toHaveCount(2);
    await expect(flow.getByText("Schuss von uns")).toHaveCount(1);
    await flow.getByRole("button", { name: "Tor für uns bearbeiten" }).first().click();
    const edit = page.getByRole("form", { name: "Tor erfassen" });
    await edit.getByLabel("Spielzeit").fill("5:10");
    await edit.getByRole("button", { name: "Änderung speichern" }).click();
    await expect(page.getByText("Änderung gespeichert.")).toBeVisible();
    await expect(flow.getByText("5:10")).toBeVisible();

    // Ein zweites Tor zurücknehmen und nachtragen: Endstand folgt den Ereignissen
    await page.getByRole("button", { name: "Ereignis nachtragen" }).click();
    const add = page.getByRole("form", { name: "Tor erfassen" });
    await add.getByLabel("Ereignis").selectOption("goal:against");
    await add.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Nachgetragen.")).toBeVisible();
    await expect(page.getByLabel("Spielstand 2:1")).toBeVisible();
  });

  test("Eltern sehen den Spielbericht mit der Beteiligung des eigenen Kindes", async ({ page }) => {
    await login(page, users.parent);
    await page.goto(`/spiele/${gameId}`);
    await expect(page.getByLabel("Spielstand 2:1")).toBeVisible();
    const flow = page.getByRole("region", { name: "Ablauf" });
    await expect(flow.getByText("Anna Muster")).toBeVisible();
    await expect(flow.getByText(/Carla|David|Emil/)).toHaveCount(0);
    await expect(flow.getByRole("button", { name: /bearbeiten|löschen/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ereignis nachtragen" })).toHaveCount(0);
  });
});
