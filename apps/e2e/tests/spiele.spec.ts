import { expect, test } from "@playwright/test";
import { futureLocal, login, users } from "../helpers";

/** M15 Teil A: Spiel am Termin mit Wettbewerb, Aufstellung mit Reihen, Endstand von Hand (Beendet erst nach Spielbeginn); Eltern sehen nur den eigenen Platz. */

const PLACE = "Eishalle Spiel M15";
const OPPONENT = "EC Musterstadt";

test.describe.serial("M15: Spiele und Aufstellung", () => {
  let eventUrl = "";

  test("Trainer legt Spieldaten mit neuem Wettbewerb an und plant die Aufstellung", async ({ page }) => {
    await login(page, users.coach);
    await page.getByRole("link", { name: /Neuer Termin U11 A/ }).click();
    await page.getByLabel("Art").selectOption("game");
    await page.getByLabel("Beginn").fill(futureLocal(9, "11:00"));
    await page.getByLabel("Ende").fill(futureLocal(9, "13:00"));
    await page.getByLabel("Ort", { exact: true }).fill(PLACE);
    await page.getByRole("button", { name: /Anlegen/ }).click();
    await expect(page).toHaveURL(/\/me$/);
    await page.goto(`/suche?q=${encodeURIComponent(PLACE)}`);
    await page.getByRole("link", { name: /Spiel U11 A/ }).first().click();
    await expect(page).toHaveURL(/\/events\//);
    eventUrl = new URL(page.url()).pathname;

    const section = page.getByRole("region", { name: "Spiel", exact: true });
    await section.getByRole("button", { name: "Spieldaten anlegen" }).click();
    const form = page.getByRole("form", { name: "Spiel anlegen" });
    await form.getByLabel("Gegner").fill(OPPONENT);
    await form.getByLabel("Wettbewerb").selectOption("new");
    await form.getByLabel("Name des Wettbewerbs").fill("Liga M15");
    await form.getByRole("button", { name: "Spiel anlegen" }).click();
    await expect(page.getByText("Spiel angelegt.")).toBeVisible();
    await expect(section.getByRole("heading", { name: `Gegen ${OPPONENT}`, exact: true })).toBeVisible();
    await expect(section.getByText(/Heimspiel · Liga M15 · 3 × 20 Min\./)).toBeVisible();
    // Beim Spiel-Termin höchstens ein Spiel
    await expect(section.getByRole("button", { name: /Spieldaten anlegen|Weiteres Spiel/ })).toHaveCount(0);

    // Aufstellung: doppelt belegter Platz lässt sich nicht speichern
    await section.getByRole("button", { name: "Aufstellung planen" }).click();
    await section.getByLabel(/^Platz für Anna/).selectOption("1-C");
    await section.getByLabel(/^Platz für Ben/).selectOption("1-C");
    await expect(section.getByText("Reihe 1: Position C doppelt besetzt")).toBeVisible();
    await expect(section.getByRole("button", { name: "Aufstellung speichern" })).toBeDisabled();
    await section.getByLabel(/^Platz für Ben/).selectOption("G1");
    await section.getByRole("button", { name: "Aufstellung speichern" }).click();
    await expect(page.getByText("Aufstellung gespeichert.")).toBeVisible();
    await expect(section.getByRole("heading", { name: "Reihe 1" })).toBeVisible();
    await expect(section.getByRole("heading", { name: "Tor" })).toBeVisible();
    await expect(section.getByRole("listitem").filter({ hasText: /^Start\s*Ben / })).toBeVisible();
    await expect(section.getByRole("listitem").filter({ hasText: /^C\s*Anna / })).toBeVisible();

    // Endstand von Hand
    await section.getByRole("button", { name: "Spiel bearbeiten" }).click();
    const edit = page.getByRole("form", { name: "Spiel bearbeiten" });
    await edit.getByLabel("Stand").selectOption("final");
    await edit.getByLabel("Tore eigenes Team").fill("4");
    await edit.getByLabel(`Tore ${OPPONENT}`).fill("3");
    await edit.getByLabel("Entschieden").selectOption("ot");
    await edit.getByRole("button", { name: "Speichern" }).click();
    // Teil B: ein Spiel in der Zukunft kann nicht beendet sein
    await expect(edit.getByText("Ein Spiel in der Zukunft kann nicht beendet sein.")).toBeVisible();
    await edit.getByLabel("Stand").selectOption("scheduled");
    await edit.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Spiel gespeichert.")).toBeVisible();
    await expect(section.getByLabel("Endstand 4:3 n. V.")).toBeVisible();
  });

  test("Eltern sehen das Spiel, aber in der Aufstellung nur das eigene Kind", async ({ page }) => {
    await login(page, users.parent);
    await page.goto(eventUrl);
    const section = page.getByRole("region", { name: "Spiel", exact: true });
    await expect(section.getByRole("heading", { name: `Gegen ${OPPONENT}`, exact: true })).toBeVisible();
    await expect(section.getByRole("listitem").filter({ hasText: /^C\s*Anna / })).toBeVisible();
    await expect(section.getByText(/Ben /)).toHaveCount(0);
    await expect(section.getByText("Du siehst nur den eigenen Platz.", { exact: false })).toBeVisible();
    await expect(section.getByRole("button", { name: /Spiel bearbeiten|Aufstellung/ })).toHaveCount(0);
  });
});
