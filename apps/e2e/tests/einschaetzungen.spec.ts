import { expect, test } from "@playwright/test";
import { forgetSession, futureLocal, HOME, login, openNewEvent, users } from "../helpers";

/**
 * Einschätzungen: Admin schaltet den Bereich ein, der Trainer übernimmt Kriterien und schreibt für Ben, das Elternteil sieht sie
 * erst nach der Freigabe und ohne die Notiz. Spielvorbereitung: das Team sieht nur die freigegebenen Hinweise am Termin.
 */
test.describe("Einschätzungen und Spielvorbereitung", () => {
  test("einschalten, Kriterien, schreiben, freigeben, Familie sieht nur Freigegebenes", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const mod = page.getByRole("checkbox", { name: /^Einschätzungen/ });
    await mod.click();
    await expect(mod).toBeChecked();
    await expect(page.getByText(/Gespeichert/).first()).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung");
    await page.getByRole("main").getByRole("link", { name: /Einschätzungen Punkte/ }).click();
    // Der Verweis „Kriterien anlegen“ beim Spieler führt zum Abschnitt, auch wenn er erst nach dem Laden entsteht.
    await page.setViewportSize({ width: 375, height: 400 });
    await page.goto("/einschaetzungen#kriterien");
    await expect(page.getByRole("heading", { name: "Kriterien", exact: true })).toBeInViewport();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole("button", { name: "Vorschläge übernehmen" }).click();
    await expect(page.getByRole("button", { name: "Schuss archivieren" })).toBeVisible();

    // #286: Wechsel zwischen Bearbeiten und Neuanlage lässt Entwürfe stehen; Abbrechen und Speichern wirken nur auf ihr Formular.
    const shot = page.getByRole("form", { name: "Schuss ändern" }), skating = page.getByRole("form", { name: "Schlittschuhlaufen ändern" }), fresh = page.getByRole("form", { name: "Kriterium anlegen" });
    await page.getByRole("button", { name: "Schuss ändern" }).click();
    await shot.getByLabel("Hinweis").fill("Entwurf A");
    await page.getByRole("button", { name: "Schlittschuhlaufen ändern" }).click();
    await skating.getByLabel("Hinweis").fill("Entwurf B");
    await page.getByRole("button", { name: "Kriterium anlegen" }).click();
    await fresh.getByLabel("Name").fill("Entwurf C");
    await expect(shot.getByLabel("Hinweis")).toHaveValue("Entwurf A");
    await skating.getByRole("button", { name: "Speichern" }).click();
    await expect(skating).toHaveCount(0);
    await expect(page.getByText(/^Schlittschuhlaufen.*Entwurf B/)).toBeVisible();
    await expect(shot.getByLabel("Hinweis")).toHaveValue("Entwurf A");
    await fresh.getByRole("button", { name: "Abbrechen" }).click();
    await expect(fresh).toHaveCount(0);
    await expect(shot.getByLabel("Hinweis")).toHaveValue("Entwurf A");
    await shot.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByText("Entwurf A")).toHaveCount(0);

    await page.getByRole("link", { name: /^Ben/ }).click();
    await page.getByRole("button", { name: "Neue Einschätzung" }).click();
    await page.getByRole("group", { name: /^Schuss/ }).getByRole("radio", { name: "4" }).check();
    await page.getByLabel("Das klappt gut").fill("Läuft in jedem Wechsel zurück");
    await page.getByLabel("Notiz für den Trainerstab").fill("nur für uns");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("4 von 5")).toBeVisible();
    await expect(page.getByText("nur Trainerstab", { exact: true })).toBeVisible();
    const url = page.url();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/team");
    await page.getByRole("link", { name: /Einschätzungen für Ben/ }).click();
    await expect(page.getByText(/Noch nichts freigegeben/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto(url);
    await page.getByRole("button", { name: /^Einschätzung vom .* bearbeiten$/ }).click();
    await page.getByRole("checkbox", { name: /Für Athleten und Eltern freigeben/ }).click();
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("freigegeben", { exact: true })).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto(url);
    await expect(page.getByText("Läuft in jedem Wechsel zurück")).toBeVisible();
    await expect(page.getByText("4 von 5")).toBeVisible();
    await expect(page.getByText("nur für uns")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Neue Einschätzung" })).toHaveCount(0);

    // Aufräumen: spätere Tests erwarten die Standard-Bereiche.
    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await page.getByRole("checkbox", { name: /^Einschätzungen/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Einschätzungen/ })).not.toBeChecked();
  });

  test("Spieler in zwei Teams: das Team aus der Liste ist vorgewählt, und der Rückweg führt dorthin", async ({ page }) => {
    const [a, b] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"];
    await page.route("**/api/players/*/assessments", (r) => r.fulfill({ json: { canManage: true, name: "Kim Muster", teams: [{ id: a, name: "U15" }, { id: b, name: "U17" }], criteria: [], items: [] } }));
    await login(page, users.coach);
    await page.goto(`/einschaetzungen/spieler/00000000-0000-4000-8000-000000000001?team=${b}`);
    await expect(page.getByRole("main").getByRole("link", { name: "Einschätzungen", exact: true })).toHaveAttribute("href", `/einschaetzungen?team=${b}`);
    await page.getByRole("button", { name: "Neue Einschätzung" }).click();
    await expect(page.getByLabel("Team", { exact: true })).toHaveValue(b);
  });

  test("Spielvorbereitung: Hinweise erst nach der Freigabe am Termin", async ({ page }) => {
    await login(page, users.coach);
    await openNewEvent(page);
    await page.getByLabel("Art").selectOption("game");
    await page.getByLabel("Beginn").fill(futureLocal(33, "11:00"));
    await page.getByLabel("Ende").fill(futureLocal(33, "13:00"));
    await page.getByLabel("Ort", { exact: true }).fill("Vorbereitungshalle");
    await page.getByRole("button", { name: /Anlegen/ }).click();
    await expect(page).toHaveURL(HOME);
    await page.goto("/suche?q=Vorbereitungshalle");
    await page.getByRole("link", { name: /Spiel U11 A/ }).first().click();
    await expect(page).toHaveURL(/\/events\//);
    const eventUrl = page.url();
    await page.getByRole("button", { name: "Spieldaten anlegen" }).click();
    await page.getByLabel("Gegner").fill("EHC Prüfstadt");
    await page.getByRole("button", { name: "Spiel anlegen" }).click();
    await expect(page.getByText("Spiel angelegt.")).toBeVisible();
    await page.getByRole("link", { name: "Vorbereitung", exact: true }).click();
    await page.getByLabel("Unser Plan").fill("Früh stören");
    await page.getByLabel("Hinweise fürs Team", { exact: true }).fill("Treffpunkt 9 Uhr");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Vorbereitung gespeichert.")).toBeVisible();
    // Ein zweites Speichern ohne Neuladen ist kein Konflikt mit sich selbst.
    await page.getByLabel("Über den Gegner").fill("Starkes Überzahlspiel");
    const again = page.waitForResponse((r) => r.url().endsWith("/prep") && r.request().method() === "PUT");
    await page.getByRole("button", { name: "Speichern" }).click();
    expect((await again).status()).toBe(200);

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto(eventUrl);
    await expect(page.getByRole("heading", { name: "Gegen EHC Prüfstadt" })).toBeVisible();
    await expect(page.getByText("Treffpunkt 9 Uhr")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Vorbereitung", exact: true })).toHaveCount(0);

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto(eventUrl);
    await page.getByRole("link", { name: "Vorbereitung", exact: true }).click();
    await page.getByRole("checkbox", { name: /Hinweise fürs Team freigeben/ }).click();
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Vorbereitung gespeichert.")).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto(eventUrl);
    await expect(page.getByText("Treffpunkt 9 Uhr")).toBeVisible();
    await expect(page.getByText("Früh stören")).toHaveCount(0);
  });
});
