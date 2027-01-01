import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

test.describe("Arbeitsplatz-Rahmen und Vereinsfarbe (M9)", () => {
  test("Seitenleiste zeigt je Rolle nur, was sie braucht; die Verwaltung hat ein eigenes Menü", async ({ page }) => {
    await login(page, users.admin);
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    // Designkonzept 18.12. und Usability-Review 21.12. (U1): Trainerstab und Verein starten bei „Heute“.
    await expect(page).toHaveURL(/\/start$/);
    await expect(side.getByRole("link", { name: "Heute" })).toHaveAttribute("aria-current", "page");
    await expect(side.getByRole("search")).toBeVisible();
    await expect(side.getByRole("link", { name: /Mein Konto/ })).toBeVisible();
    // Vereinfachung 21.12.: keine „bald“-Einträge, Leistungsmodule unter „Leistung“, Verwaltung als ein Eintrag.
    await expect(side.getByRole("link", { name: "Training" })).toBeVisible();
    await expect(side.getByText(/bald/)).toHaveCount(0);
    await side.getByRole("link", { name: "Verwaltung", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Verwaltung" })).toBeVisible();
    for (const entry of ["Personen", "Stammdaten", "Wer ist wer", "Module", "Protokoll"]) await expect(side.getByRole("link", { name: entry, exact: true })).toBeVisible();
    await side.getByRole("link", { name: "Verwaltung verlassen" }).click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(side.getByRole("link", { name: "Training" })).toBeVisible();

    await page.getByRole("button", { name: "Abmelden" }).click();
    await login(page, users.parent);
    await expect(page).toHaveURL(/\/me$/);
    await expect(side.getByRole("link")).toHaveText(["Termine", "Kalender", /Mitteilungen/, "Team", /Mein Konto/]);
    await expect(side.getByText("Training")).toHaveCount(0);
    // M16 Teil C: Eltern erreichen den Teamvergleich über „Team“ (nur eigenes Kind, außer der Trainerstab gibt das Team frei).
    await side.getByRole("link", { name: "Team", exact: true }).click();
    await expect(page.getByRole("main").getByRole("link", { name: /^Tests/ })).toHaveAttribute("href", "/tests/vergleich");
  });

  test("Handy: Menü oben mit Abmelden, Eltern haben die Tabs Termine, Kalender, Mitteilungen und Team", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await login(page, users.parent);
    await expect(page.getByText("Hallo Petra Elternteil.")).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Bereiche" });
    await expect(tabs.getByRole("link")).toHaveText(["Termine", "Kalender", /Mitteilungen/, "Team"]); // M12: Zahl ungelesener Mitteilungen am Tab möglich
    await page.getByRole("button", { name: "Menü" }).click();
    await page.getByRole("menuitem", { name: /Mein Konto/ }).click();
    await expect(page.getByRole("heading", { name: "Mein Konto", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Menü" }).click();
    await page.getByRole("menuitem", { name: /Abmelden/ }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("Admin ändert die Vereinsfarbe: wirkt sofort, lässt sich rückgängig machen, ungültige Werte gehen nicht", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/auftritt");
    const box = page.getByRole("region", { name: "Vereinsfarbe" });
    const tint = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tint").trim().toUpperCase());

    await box.getByLabel("Hauptfarbe", { exact: true }).fill("#12AB");
    await expect(box.getByRole("button", { name: "Farben speichern" })).toBeDisabled();
    await expect(box.getByText(/Format #RRGGBB angeben/)).toBeVisible();

    await box.getByLabel("Hauptfarbe", { exact: true }).fill("#AA0000");
    await box.getByRole("button", { name: "Farben speichern" }).click();
    await expect.poll(tint).toBe("#AA0000");
    await expect(page.getByText("Vereinsfarben gespeichert")).toBeVisible();

    await page.reload();
    await expect.poll(tint).toBe("#AA0000"); // für alle, nach dem Laden von /me

    await page.getByRole("region", { name: "Vereinsfarbe" }).getByRole("button", { name: "Standardfarbe" }).click();
    await expect.poll(tint).toBe("#0B5CAD");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(tint).toBe("#AA0000");
    // „Standardfarbe“ betrifft nur die Hauptfarbe: Eine weitere, noch nicht gespeicherte Farbe bleibt im Formular stehen.
    await box.getByRole("button", { name: "Farbe hinzufügen" }).click();
    await box.getByLabel("2. Farbe", { exact: true }).fill("#D9A21B");
    await box.getByRole("button", { name: "Standardfarbe" }).click();
    await expect.poll(tint).toBe("#0B5CAD");
    await expect(box.getByLabel("2. Farbe", { exact: true })).toHaveValue("#D9A21B");
  });

  test("Logo und Akzentfarben: im Vereinskopf, am Handy, am Trikot und auf Papier, nicht auf Knöpfen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/auftritt");
    const side = page.getByRole("complementary", { name: "Hauptnavigation" });
    const logo = side.locator("img");
    await expect(side).toBeVisible();
    await expect(logo).toHaveCount(0);

    const box = page.getByRole("region", { name: "Vereinslogo" });
    const file = box.getByLabel("Logo auswählen");
    await file.setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
    await expect(box.getByText(/Kein Bild erkannt/)).toBeVisible();
    // 1 x 1 Bildpunkt, rot
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
    await file.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
    await expect(page.getByText("Logo gespeichert")).toBeVisible();
    await expect.poll(() => logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

    const colors = page.getByRole("region", { name: "Vereinsfarben" });
    await colors.getByRole("button", { name: "Farbe hinzufügen" }).click();
    await colors.getByRole("button", { name: "Farbe hinzufügen" }).click();
    await expect(colors.getByRole("button", { name: "Farbe hinzufügen" })).toHaveCount(0);
    // Einfügen mit Leerzeichen (aus einem Text kopiert) kürzt den Farbwert nicht.
    await colors.getByLabel("3. Farbe", { exact: true }).selectText();
    await page.keyboard.insertText(" #D9A21B ");
    await expect(colors.getByLabel("3. Farbe", { exact: true })).toHaveValue("#D9A21B");
    expect((await colors.getByRole("button", { name: "3. Farbe entfernen" }).boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await colors.getByRole("button", { name: "Farben speichern" }).click();
    await expect(page.getByText("Vereinsfarben gespeichert")).toBeVisible();
    const css = (name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
    expect([await css("--tint"), await css("--accent-1"), await css("--accent-2")]).toEqual(["#0B5CAD", "#FFFFFF", "#D9A21B"]);

    await page.reload();
    await expect.poll(() => css("--accent-2")).toBe("#D9A21B");
    // Windows-Kontrastdesign: Das Logo behält seinen hellen Grund, sonst verschwindet dunkle Schrift auf Schwarz.
    await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
    await expect(logo).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
    await page.emulateMedia({ media: "print" });
    await expect(side).toBeHidden();
    await expect(page.locator("main img").first()).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("banner").locator("img")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Aufräumen: andere Tests erwarten den Verein ohne Logo und Akzente.
    await colors.getByRole("button", { name: "3. Farbe entfernen" }).click();
    await colors.getByRole("button", { name: "2. Farbe entfernen" }).click();
    await colors.getByRole("button", { name: "Farben speichern" }).click();
    await expect.poll(() => css("--accent-1")).toBe("");
    await box.getByRole("button", { name: "Logo entfernen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Logo entfernen" }).click();
    await expect(page.getByText("Logo entfernt")).toBeVisible();
    await expect(page.getByRole("banner").locator("img")).toHaveCount(0);
  });
});
