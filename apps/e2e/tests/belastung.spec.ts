import { expect, test } from "@playwright/test";
import { forgetSession, login, users } from "../helpers";

/**
 * v0.9.0 Teil G: Admin schaltet Belastung (und den gemeinsamen Schalter für Minderjährige) ein, der Trainer richtet die Abfrage
 * nach Training und Spiel ein, ein Elternteil willigt ein, der Trainer sieht die Teamübersicht und stellt die Berechnung ein.
 * Antworten und Rechnen deckt apps/api/src/v090g.test.ts ab (braucht einen beendeten Termin). Am Ende wird das Modul wieder
 * ausgeschaltet, damit wellness.spec.ts nur seine eigene Einwilligung sieht.
 */
test.describe("v0.9.0 Teil G: Belastung", () => {
  test("einschalten, einrichten, einwilligen, Übersicht und Einstellungen", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    const mod = page.getByRole("checkbox", { name: /^Belastung Nach Training/ });
    await mod.click();
    await expect(mod).toBeChecked();
    await expect(page.getByText(/Gespeichert/).first()).toBeVisible();
    await page.getByRole("link", { name: "Belastung: Einstellungen und Seiten" }).click();
    const minors = page.getByRole("checkbox", { name: /Wellness und Belastung auch für Minderjährige/ });
    await expect(minors).toBeVisible();
    if (!(await minors.isChecked())) {
      await minors.click();
      await expect(page.getByText("Gespeichert.").first()).toBeVisible();
    }
    await expect(minors).toBeChecked();

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung"); // Vereinfachung 21.12.: Einrichten unter „Leistung“
    await expect(page.getByRole("heading", { name: "Belastung", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Abfrage einrichten" }).click();
    await expect(page.getByText(/^0 von \d+ eingewilligt$/)).toBeVisible();

    await forgetSession(page);
    await login(page, users.parent1);
    await page.goto("/konto/wellness");
    await expect(page.getByRole("heading", { name: "Einwilligung Belastung" })).toBeVisible();
    await page.getByRole("checkbox", { name: /Einwilligen für Ben/ }).click();
    await expect(page.getByText("Gilt. Ab jetzt wird gefragt.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Belastung von Ben" })).toBeVisible();
    // #280: Tage ohne Angabe sind unbekannt, erst bestätigte Ruhetage zählen als 0.
    await page.getByRole("button", { name: "Ruhetage eintragen: Ruhetage von Ben" }).click();
    const rest = page.getByRole("group", { name: "Ruhetage von Ben" });
    await expect(rest.getByRole("checkbox")).toHaveCount(27);
    await rest.getByRole("button", { name: "Alle ohne Training und Spiel" }).click();
    const free = rest.getByRole("checkbox", { name: /^(?!.*Training oder Spiel)/ });
    const restDays = await free.count();
    expect(restDays).toBeGreaterThan(0);
    await expect(free.first()).toBeChecked();
    await rest.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Ruhetage gespeichert.")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Ruhetage eintragen: Ruhetage von Ben" }).click();
    await expect(rest.getByRole("checkbox", { checked: true })).toHaveCount(restDays);
    // #319: Das Profil nennt das Team der Berechnung. Ben ist nur in einem Team, es gibt nichts zu wählen.
    const own = page.getByRole("region", { name: "Belastung von Ben" });
    await expect(own.getByText(/Berechnet nach den Einstellungen von .*: Gleitend gewichtet, üblicher Bereich 0,8 bis 1,3\. Ein Verhältnis gibt es ab 21 /)).toBeVisible();
    await expect(own.getByLabel("Berechnen wie im Team")).toHaveCount(0);
    // Zwei Teams mit verschiedenen Einstellungen (Rechnen und Rechte prüft v090g.test.ts). Die erste Antwort zum Zweitteam kommt zu spät.
    const [a, b] = [{ id: "00000000-0000-4000-8000-00000000000a", name: "Team A" }, { id: "00000000-0000-4000-8000-00000000000b", name: "Team B" }];
    let slow = true;
    await page.route(/\/api\/players\/[^/]+\/load(\?|$)/, async (r) => {
      const url = new URL(r.request().url());
      const team = url.searchParams.get("team") === b.id ? b : a;
      url.search = "";
      const json = await (await r.fetch({ url: url.toString() })).json();
      if (team === b && slow) { slow = false; await new Promise((ok) => setTimeout(ok, 1500)); }
      const settings = team === a ? { method: "rolling", zones: { low: 0.8, high: 1.3, veryHigh: 1.5 }, minDays: 14 } : { method: "ewma", zones: { low: 0.7, high: 1.2, veryHigh: 1.5 }, minDays: 21 };
      await r.fulfill({ json: { ...json, teams: [a, b], context: { team, settings }, ...(team === a ? { enough: true, ratio: 1, zone: "normal", minDays: 14, minAcute: 4 } : { enough: false, ratio: null, zone: null, minDays: 21, minAcute: 5 }) } });
    });
    await page.reload();
    const choice = own.getByLabel("Berechnen wie im Team");
    await expect(choice).toHaveValue(a.id);
    await expect(own.getByText(/Verhältnis 1,00, im üblichen Bereich/)).toBeVisible();
    await choice.selectOption(b.id);
    await choice.selectOption(a.id);
    await page.waitForTimeout(2000);
    await expect(own.getByText(/Einstellungen von Team A: Einfacher Durchschnitt/)).toBeVisible();
    await choice.selectOption(b.id);
    await expect(own.getByText(/Einstellungen von Team B: Gleitend gewichtet, üblicher Bereich 0,7 bis 1,2\./)).toBeVisible();
    await expect(own.getByText(/Noch kein Verhältnis: Dafür müssen 21/)).toBeVisible();
    if (process.env.SHOTS) { await page.setViewportSize({ width: 390, height: 844 }); await own.screenshot({ path: `${process.env.SHOTS}/belastung-teamwahl.png` }); await page.setViewportSize({ width: 1280, height: 720 }); }
    await page.unroute(/\/api\/players\/[^/]+\/load(\?|$)/);

    await forgetSession(page);
    await login(page, users.coach);
    await page.goto("/leistung");
    await expect(page.getByText(/^1 von \d+ eingewilligt$/)).toBeVisible();
    await page.getByRole("link", { name: /Belastung im Team/ }).click();
    const ben = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Ben/ }) });
    await expect(ben).toContainText(`${restDays} von 28`);
    await expect(page.getByText(/^Berechnet nach den Einstellungen von .*: Gleitend gewichtet/)).toBeVisible();
    await page.getByRole("radio", { name: "Einfacher Durchschnitt" }).click();
    await page.getByLabel(/Über diesem Wert: mehr als sonst/).fill("1.2");
    await page.getByLabel(/^So viele der letzten 28 Tage/).fill("14");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Über diesem Wert: mehr als sonst/)).toHaveValue("1,2");
    await expect(page.getByLabel(/^So viele der letzten 28 Tage/)).toHaveValue("14");
    // /review PR 219: mehr als zwei Nachkommastellen standen gerundet im Feld, das nächste Speichern änderte die Grenze still.
    await page.getByLabel(/Über diesem Wert: mehr als sonst/).fill("1,304");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Über diesem Wert: mehr als sonst/)).toHaveValue("1,304");

    await forgetSession(page);
    await login(page, users.admin);
    await page.goto("/verwaltung/module");
    await page.getByRole("checkbox", { name: /^Belastung Nach Training/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Belastung Nach Training/ })).not.toBeChecked();
  });
});
