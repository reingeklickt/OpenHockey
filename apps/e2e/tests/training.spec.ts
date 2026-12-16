import { expect, test } from "@playwright/test";
import { futureLocal, login, users } from "../helpers";

/** M13: Übung mit Bild, Plan am Termin, Anwesenheit aus den Zusagen bestätigen, Bericht; Eltern sehen davon nichts. */

// 1×1-PNG als Skizze (sharp wandelt es in WebP ohne Metadaten).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PLACE = "Halle Training M13";

test.describe("M13: Training", () => {
  let eventUrl = "";

  test("Trainer legt Übung mit Bild an, plant das Training am Termin und bestätigt die Anwesenheit", async ({ page }) => {
    await login(page, users.coach);
    await page.getByRole("link", { name: "Training" }).first().click();
    await expect(page).toHaveURL(/\/training/);
    await page.getByRole("radio", { name: "Übungen" }).click();
    await page.getByRole("button", { name: "Neue Übung" }).click();
    const form = page.getByRole("form", { name: "Neue Übung" });
    await form.getByLabel("Titel").fill("Doppelpass im Dreieck");
    await form.getByLabel("Ablauf").fill("Drei Hütchen im Dreieck, Pass und Laufweg zum freien Hütchen.");
    await form.getByLabel(/Dauer in Minuten/).fill("15");
    await form.getByLabel(/Schlagworte/).fill("Passen, Aufwärmen");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Doppelpass im Dreieck" })).toBeVisible();
    await page.getByLabel("Bild auswählen").setInputFiles({ name: "skizze.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByText("Bild gespeichert.")).toBeVisible();
    await expect(page.getByRole("img", { name: "Skizze zu Doppelpass im Dreieck" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bild ersetzen" })).toBeVisible();

    // Vergangener Termin (nachgetragen), damit die Anwesenheit schon geht
    await page.goto("/me");
    await page.getByRole("link", { name: /Neuer Termin U11 A/ }).click();
    await page.getByLabel("Art").selectOption("training");
    await page.getByLabel("Beginn").fill(futureLocal(-1, "17:00"));
    await page.getByLabel("Ende").fill(futureLocal(-1, "18:30"));
    await page.getByLabel("Ort", { exact: true }).fill(PLACE);
    await page.getByRole("button", { name: /Anlegen/ }).click();
    await page.getByRole("button", { name: /Trotzdem anlegen/ }).click();
    await expect(page).toHaveURL(/\/me$/);
    await page.goto(`/suche?q=${encodeURIComponent(PLACE)}`);
    await page.getByRole("link", { name: /Training U11 A/ }).first().click();
    await expect(page).toHaveURL(/\/events\//);
    eventUrl = new URL(page.url()).pathname;

    // Plan am Termin, mit der Übung aus dem Katalog
    await page.getByRole("button", { name: "Plan anlegen" }).click();
    const plan = page.getByRole("form", { name: "Neuer Plan" });
    await plan.getByLabel("Titel", { exact: true }).fill("Passen unter Druck");
    await plan.getByRole("button", { name: "Punkt hinzufügen" }).click();
    await plan.getByLabel("Übung").selectOption({ label: "Doppelpass im Dreieck" });
    await expect(plan.getByLabel("Minuten")).toHaveValue("15");
    await plan.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Passen unter Druck" })).toBeVisible();
    await expect(page.getByText(/15 Min\./).first()).toBeVisible();
    await expect(page.getByText("1. Doppelpass im Dreieck")).toBeVisible();
    await expect(page.getByRole("button", { name: "Drucken oder als PDF sichern" })).toBeVisible();

    // Anwesenheit: ohne Zusagen ist nichts vorbelegt, Speichern verlangt eine Angabe für jeden
    await page.goto(eventUrl);
    await expect(page.getByRole("link", { name: /Passen unter Druck/ })).toBeVisible();
    const section = page.getByRole("region", { name: "Anwesenheit" });
    await section.getByRole("button", { name: "Anwesenheit speichern" }).click();
    await expect(section.getByText(/fehlt noch die Angabe/)).toBeVisible();
    const groups = section.getByRole("radiogroup", { name: /^Anwesenheit / });
    const n = await groups.count();
    expect(n).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) await groups.nth(i).getByRole("radio", { name: i === 0 ? "Entschuldigt" : "Anwesend", exact: true }).click();
    await section.getByRole("button", { name: "Anwesenheit speichern" }).click();
    await expect(page.getByText(`Anwesenheit gespeichert: ${n - 1} von ${n} da.`)).toBeVisible();
    await expect(section.getByText(`${n - 1} von ${n} anwesend`)).toBeVisible();

    // Bericht über den Tag
    await page.goto("/training?ansicht=bericht");
    const day = futureLocal(-1, "00:00").slice(0, 10);
    await page.getByLabel("Von").fill(day);
    await page.getByLabel("Bis").fill(day);
    await expect(page.getByRole("list", { name: "Überblick" })).toContainText("1Training");
    await expect(page.getByRole("list", { name: "Überblick" })).toContainText("0,3Stunden geplant");
    await expect(page.getByRole("table").first()).toContainText("100 %");
  });

  test("Eltern sehen am Termin weder den internen Plan noch die Anwesenheit", async ({ page }) => {
    test.skip(!eventUrl, "braucht den Termin aus dem vorigen Test");
    await login(page, users.parent); // Petra: Anna bleibt in der ganzen Suite in U11 (Ben wechselt in teamalltag.spec nach U13)
    await page.goto(eventUrl);
    await expect(page.getByRole("heading", { level: 2, name: "Zusagen" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Trainingsplan" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Anwesenheit" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Training", exact: true })).toHaveCount(0);
  });
});
