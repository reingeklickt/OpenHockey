import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { forgetSession, linkIn, login, PASSWORD, users, waitForMail } from "../helpers";

test.describe("Karriere (M24)", () => {
  test("Eltern tragen Station und Erfolg ein, laden die Karrieredatei und entfernen einen Eintrag", async ({ page }) => {
    await login(page, users.parent);
    await page.goto("/konto/daten");
    const kid = (await (await page.request.get("/api/me")).json()).kids.find((k: { firstName: string }) => k.firstName === "Anna").id;
    const add = async (button: string, fields: Record<string, string>) => {
      await page.getByRole("button", { name: button }).click();
      const form = page.getByRole("form", { name: button });
      for (const [label, value] of Object.entries(fields)) await form.getByLabel(label, { exact: true }).fill(value);
      await form.getByRole("button", { name: "Eintragen" }).click();
      await expect(form).toHaveCount(0);
      // Mit Tastatur oder Vorlesehilfe geht es an derselben Stelle weiter.
      await expect(page.getByRole("button", { name: button })).toBeFocused();
    };
    await page.goto(`/spieler/${kid}`);
    await add("Station eintragen", { Verein: "SC Muster", "Saison (optional)": "2024/25" });
    await add("Erfolg eintragen", { Erfolg: "Turniersieg E2E", "Team (optional)": "U9" });
    await expect(page.getByText("2024/25, von der Familie eingetragen")).toBeVisible();
    await expect(page.getByText("U9, von der Familie eingetragen")).toBeVisible();

    await page.goto("/konto/daten");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Karriere von Anna" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("openhockey-karriere-Anna.json");
    const career = JSON.parse(readFileSync(await file.path(), "utf8"));
    expect(career).toMatchObject({ format: "openhockey-karriere", version: 1, player: { firstName: "Anna" } });
    expect(career.sections[0].honours).toEqual([{ title: "Turniersieg E2E", team: "U9", enteredBy: "family" }]);
    expect(career.sections[0].stations).toContainEqual({ club: "SC Muster", season: "2024/25", enteredBy: "family" });

    await page.goto(`/spieler/${kid}`);
    await expect(page.getByText("Turniersieg E2E")).toBeVisible();
    // Ein zweites Fenster zeigt noch den alten Stand: Entfernen räumt dort nur die Liste auf, ohne Fehlermeldung.
    const other = await page.context().newPage();
    await other.goto(`/spieler/${kid}`);
    await expect(other.getByText("Turniersieg E2E")).toBeVisible();
    await page.getByRole("button", { name: "Turniersieg E2E entfernen" }).click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Entfernen" }).click();
    await expect(page.getByText("Noch kein Erfolg eingetragen.")).toBeVisible();
    await expect(page.getByText("SC Muster")).toBeVisible();
    await expect(page.getByRole("button", { name: "Erfolg eintragen" })).toBeFocused();
    await other.getByRole("button", { name: "Turniersieg E2E entfernen" }).click();
    await other.getByRole("dialog").or(other.getByRole("alertdialog")).getByRole("button", { name: "Entfernen" }).click();
    await expect(other.getByText("Noch kein Erfolg eingetragen.")).toBeVisible();
    await expect(other.getByText("Nicht gefunden.")).toHaveCount(0);
  });

  test("Familie liest die Datei eines früheren Vereins ein, der Verein bestätigt ihren Wunsch und entfernt sie wieder", async ({ page, browser }) => {
    await login(page, users.parent);
    const kid = (await (await page.request.get("/api/me")).json()).kids.find((k: { firstName: string }) => k.firstName === "Anna");
    const career = await (await page.request.get(`/api/players/${kid.id}/career/file`)).json();
    const section = {
      id: "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b", club: "EC Früher", updatedAt: "2026-06-30T10:00:00.000Z",
      stations: [{ team: "U9", season: "2024/25", kind: "primary" }],
      metrics: {
        goals: { name: "Tore", unit: null, valueType: "count", better: "higher", standard: true },
        schuss_10: { name: "Schuss 10", unit: "km/h", valueType: "number", better: "higher", standard: false },
        schuss_9: { name: "Schuss 9", unit: "km/h", valueType: "number", better: "higher", standard: false },
        test_sprint_30: { name: "Sprint 30 m", unit: "s", valueType: "time", better: "lower", pick: "best", decimals: 2, standard: true },
      },
      seasonStats: [{ team: "U9", season: "2024/25", values: { goals: 7, schuss_10: 95.5, schuss_9: 90 } }],
      tests: [{ metric: "test_sprint_30", heldOn: "2025-09-10", attempts: [5.4, 5.2] }],
      honours: [{ title: "Pokalsieger U9", enteredBy: "club" }],
    };
    const upload = (name: string, content: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)) });

    await page.goto("/konto/daten");
    const input = page.getByLabel("Karrieredatei für Anna einlesen");
    await input.setInputFiles(upload("notiz.json", "kein JSON"));
    await expect(page.getByText("Das ist keine Karrieredatei.")).toBeVisible();
    await input.setInputFiles(upload("auskunft.json", await (await page.request.get(`/api/players/${kid.id}/export`)).json()));
    await expect(page.getByText("Das ist die Datenauskunft. Bitte die Karrieredatei wählen.")).toBeVisible();
    await input.setInputFiles(upload("karriere.json", { ...career, sections: [...career.sections, section] }));
    await expect(page.getByRole("heading", { name: /^Karriere von Anna/ })).toBeFocused();
    await expect(page.getByText("Angaben aus diesem Verein, die Originale sind schon hier")).toBeVisible();
    await expect(page.getByText("1 Station, 1 Saison mit Statistik, 1 Testergebnis, 1 Erfolg")).toBeVisible();
    await page.getByRole("button", { name: "Übernehmen" }).click();
    await expect(page.getByText("Karriere von Anna übernommen")).toBeVisible();

    await page.goto(`/spieler/${kid.id}`);
    await expect(page.getByRole("heading", { name: "Früher: EC Früher" })).toBeVisible();
    await expect(page.getByText("Pokalsieger U9")).toBeVisible();
    await page.getByText("Statistik (1 Saison)").click();
    await expect(page.getByText("Tore", { exact: true }).last()).toBeVisible();
    // Eigene Werte des früheren Vereins sind nur mit Einheit verständlich.
    await expect(page.locator("dd", { hasText: "km/h" })).toHaveText(["90 km/h", "95,50 km/h"]);
    await page.getByText("Leistungstests (1 Test)").click();
    await expect(page.getByText("5,20 s")).toBeVisible();

    // Der Verein liest für die Familie eine neuere Datei ein: erst mit Bestätigung.
    const ctx = await browser.newContext();
    const admin = await ctx.newPage();
    await login(admin, users.admin);
    await admin.goto(`/spieler/${kid.id}`);
    await admin.getByLabel("Karrieredatei einlesen").setInputFiles(upload("karriere.json", { ...career, sections: [{ ...section, updatedAt: "2026-07-30T10:00:00.000Z", honours: [] }] }));
    await expect(admin.getByText("1 bisheriger Eintrag fehlt im neueren Stand und fällt weg.")).toBeVisible();
    const apply = admin.getByRole("button", { name: "Übernehmen" });
    await expect(apply).toBeDisabled();
    await admin.getByLabel("Die Familie wünscht, dass der Verein diese Datei einliest.").check();
    await apply.click();
    await expect(admin.getByText("Pokalsieger U9")).toHaveCount(0);
    await admin.getByRole("button", { name: "Angaben von EC Früher entfernen" }).click();
    await admin.getByRole("dialog").or(admin.getByRole("alertdialog")).getByRole("button", { name: "Entfernen" }).click();
    await expect(admin.getByRole("heading", { name: "Früher: EC Früher" })).toHaveCount(0);
    await ctx.close();
  });

  test("Speichern dauert: Formular gesperrt, ein Fehler behält den Text; zwei Fenster mit derselben Datei (#409, #412)", async ({ page }) => {
    await login(page, users.parent);
    const kid = (await (await page.request.get("/api/me")).json()).kids.find((k: { firstName: string }) => k.firstName === "Anna").id;
    await page.goto(`/spieler/${kid}`);
    await page.getByRole("button", { name: "Erfolg eintragen" }).click();
    const form = page.getByRole("form", { name: "Erfolg eintragen" });
    const title = form.getByLabel("Erfolg", { exact: true });
    let release = () => {};
    const until = new Promise<void>((r) => { release = r; });
    let calls = 0;
    await page.route("**/career/entries", async (r) => { calls++; await until; await r.fulfill({ status: 400, json: { message: "Gestört" } }); });
    await title.fill("Turnier A");
    await title.press("Enter");
    await expect(form.getByRole("button", { name: "Wird gespeichert …" })).toBeDisabled();
    await expect(title).toBeDisabled();
    await expect(form.getByRole("button", { name: "Abbrechen" })).toBeDisabled();
    release();
    await expect(page.getByText("Gestört")).toBeVisible();
    await expect(title).toHaveValue("Turnier A");
    await expect(title).toBeEnabled();
    expect(calls).toBe(1);
    await form.getByRole("button", { name: "Abbrechen" }).click();

    const career = await (await page.request.get(`/api/players/${kid}/career/file`)).json();
    const section = (club: string, id: string) => ({ id, club, updatedAt: "2026-06-30T10:00:00.000Z", stations: [{ team: "U9", season: "2024/25", kind: "primary" }], metrics: {}, seasonStats: [], tests: [], honours: [] });
    const first = section("EC Zwei Fenster", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5c"), second = section("SC Später", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5d");
    const choose = (p: typeof page, sections: unknown[]) => p.getByLabel("Karrieredatei einlesen").setInputFiles({ name: "k.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...career, sections })) });
    const apply = (p: typeof page) => p.getByRole("button", { name: "Übernehmen" }).click();
    const [b, both] = [await page.context().newPage(), await page.context().newPage()];
    for (const p of [b, both]) await p.goto(`/spieler/${kid}`);
    await choose(page, [first]); await choose(b, [first]); await choose(both, [first, second]);
    for (const p of [page, b, both]) await expect(p.getByRole("button", { name: "Übernehmen" })).toBeEnabled();
    await apply(page);
    await expect(page.getByText("Karriere von Anna übernommen")).toBeVisible();
    await apply(b);
    await expect(b.getByText("Diese Datei enthält nichts Neues.")).toBeVisible();
    await expect(b.getByText("Karriere von Anna übernommen")).toHaveCount(0);
    await expect(b.getByRole("heading", { name: "Früher: EC Zwei Fenster" })).toBeVisible();
    await apply(both);
    await expect(both.getByText("Karriere von Anna übernommen. Unverändert, weil inzwischen schon aktuell: EC Zwei Fenster")).toBeVisible();
    for (const club of ["EC Zwei Fenster", "SC Später"]) {
      await both.getByRole("button", { name: `Angaben von ${club} entfernen` }).click();
      await both.getByRole("dialog").or(both.getByRole("alertdialog")).getByRole("button", { name: "Entfernen" }).click();
      await expect(both.getByRole("heading", { name: `Früher: ${club}` })).toHaveCount(0);
    }
  });

  test("Ehemalige: ohne Konto lädt der Admin die Karrieredatei, sonst erinnert er die Familie; der Hinweis steht vor dem Anonymisieren", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    const lastName = `E2E${Date.now()}`;
    const email = `familie-${lastName.toLowerCase()}@dummy.test`;
    // Spieler, der das Team schon wieder verlassen hat; die Oberfläche dafür prüft vereinsbetrieb.spec.ts.
    const id = await page.evaluate(async (last) => {
      const call = async (path: string, body?: unknown) => {
        const r = await fetch(`/api${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
        return r.json();
      };
      const teamId = (await call("/me")).teams[0].id;
      const { id } = await call("/players", { firstName: "Jonte", lastName: last, birthDate: "2016-03-04", teamId });
      await call(`/teams/${teamId}/members/${id}/end`, {});
      return id as string;
    }, lastName);
    const open = async () => {
      await page.goto("/stammdaten");
      await page.getByLabel("Athleten suchen").fill(lastName);
      await page.getByRole("button", { name: new RegExp(`Jonte ${lastName}`) }).click();
    };
    await open();
    await expect(page.getByText("Niemand kann die Karrieredatei selbst laden")).toBeVisible();
    await expect(page.getByRole("button", { name: "Familie erinnern" })).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Karrieredatei herunterladen" }).click();
    expect((await download).suggestedFilename()).toBe("openhockey-karriere-Jonte.json");

    await page.evaluate(async ([to, player]) => {
      const r = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: to, name: "Familie Jonte", parentOfPlayerIds: [player] }) });
      if (!r.ok) throw new Error(await r.text());
    }, [email, id]);
    const invite = await waitForMail(email, "Einladung zu");
    await forgetSession(page);
    await page.goto(linkIn(invite, "reset-password"));
    await page.getByLabel("Neues Passwort").fill(PASSWORD);
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page).toHaveURL(/\/$/);

    await login(page, users.admin);
    await open();
    await expect(page.getByText("Die Familie wurde noch nicht erinnert.")).toBeVisible();
    const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await page.getByRole("button", { name: "Anonymisieren", exact: true }).click();
    await expect(dialog.getByText("Die Familie wurde noch nicht an die Karrieredatei erinnert.")).toBeVisible();
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await page.getByRole("button", { name: "Familie erinnern" }).click();
    await expect(page.getByText("Die Familie bekommt eine E-Mail mit dem Link zur Karrieredatei.")).toBeVisible();
    await expect(page.getByText(/Zuletzt erinnert am/)).toBeVisible();
    await page.getByRole("button", { name: "Familie erinnern" }).click();
    await expect(page.getByText("In den letzten 24 Stunden ging schon eine Erinnerung raus")).toBeVisible();
    await page.getByRole("button", { name: "Anonymisieren", exact: true }).click();
    await expect(dialog.getByText(/Die Familie wurde erst am .* erinnert/)).toBeVisible();
    await dialog.getByRole("button", { name: "Abbrechen" }).click();

    // Der Link in der Mail führt die Familie zur Datei.
    const mail = await waitForMail(email, "Karrieredatei von Jonte sichern");
    await forgetSession(page);
    await login(page, email);
    await page.goto(linkIn(mail, "/spieler/"));
    const own = page.waitForEvent("download");
    await page.getByRole("button", { name: "Karrieredatei herunterladen" }).click();
    expect(JSON.parse(readFileSync(await (await own).path(), "utf8")).format).toBeTruthy();
  });

  test("viele Fällige: der Hinweis steht vorn im Dialog, die Knöpfe bleiben erreichbar", async ({ page }) => {
    await login(page, users.admin);
    // 60 fällige Ehemalige nur in der Antwort: Der Dialog ist damit höher als der Bildschirm.
    await page.route("**/api/players", async (route) => {
      const body = await (await route.fetch()).json();
      const due = Array.from({ length: 60 }, (_, i) => ({ ...body.players[0], id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, firstName: "Karl-Theodor", lastName: `Beispiel${i}`,
        memberships: [], formerSince: "2020-06-30", reviewDueOn: "2022-06-30", career: { remindedAt: null, reachable: true } }));
      await route.fulfill({ json: { ...body, players: due, formerReviewMonths: 24 } });
    });
    for (const size of [{ width: 1100, height: 800 }, { width: 375, height: 667 }]) {
      await page.setViewportSize(size);
      await page.goto("/stammdaten");
      await page.getByText(/Nur Ehemalige ohne Team/).click();
      await page.getByRole("button", { name: "Fällige anonymisieren (60)" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog.getByText(/^Alle Familien wurden noch nicht/)).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Anonymisieren" })).toBeInViewport({ ratio: 1 });
      await dialog.getByRole("button", { name: "Abbrechen" }).click();
      await expect(dialog).toHaveCount(0);
    }
  });
});
