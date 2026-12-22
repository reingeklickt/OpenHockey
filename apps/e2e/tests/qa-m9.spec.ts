import { expect, test } from "@playwright/test";
import { login, users, openInvite } from "../helpers";

/** /qa M9 (14.12.): Meldungen stehen dort, wo man gerade ist, und sind deutsch. */
test.describe("QA M9: Meldungen", () => {
  test("ISSUE-001 / D5: ohne Verbindung geht die Zusage in die Warteschlange und wird später gesendet", async ({ page }) => {
    await login(page, users.parent1);
    await page.route("**/api/events/*/rsvp*", (r) => r.abort());
    const card = page.locator("main section").filter({ has: page.getByRole("radio", { name: "Nein" }) }).first();
    const no = card.getByRole("radio", { name: "Nein" });
    await no.click();
    await expect(page.getByText("Ohne Netz gespeichert", { exact: false })).toBeVisible();
    await expect(card.getByRole("status").filter({ hasText: "wird gesendet" })).toBeVisible();
    await expect(page.getByText("Failed to fetch")).toHaveCount(0);
    await page.unroute("**/api/events/*/rsvp*");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(card.getByRole("status").filter({ hasText: "wird gesendet" })).toHaveCount(0);
    await page.reload();
    await expect(card.getByRole("radio", { name: "Nein", checked: true })).toBeVisible();
    // zurück zum alten Stand (Antwort offen bzw. die frühere), damit andere Tests nicht davon abhängen
    const href = await card.getByRole("link").first().getAttribute("href");
    const restored = await page.evaluate(async ({ id, before }) => {
      const evs = await (await fetch("/api/me/events")).json();
      const ev = evs.find((e: { id: string }) => e.id === id);
      const p = ev.players[0].playerId;
      const r = await fetch(`/api/events/${id}/rsvp?player=${p}`, before ? { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: before }) } : { method: "DELETE" });
      return r.ok;
    }, { id: href!.split("/").pop()!, before: null as string | null });
    expect(restored).toBe(true);
  });

  test("ISSUE-003: Einladen ohne Kind meldet den Fehler am Formular", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/admin");
    await openInvite(page);
    const form = page.getByRole("form", { name: "Person einladen" });
    await form.getByLabel("Name", { exact: true }).fill("Ohne Kind");
    await form.getByLabel("E-Mail", { exact: true }).fill("ohne-kind@dummy.test");
    await form.getByRole("button", { name: "Einladen", exact: true }).click();
    await expect(form.getByRole("alert")).toHaveText("Bitte mindestens ein Kind auswählen.");
  });

  test("ISSUE-002: Neuer Spieler meldet den Erfolg im Formular, das zum Weitererfassen offen bleibt", async ({ page }) => {
    await login(page, users.admin);
    await page.goto("/stammdaten");
    await page.getByRole("button", { name: "Neuer Spieler" }).click();
    const form = page.getByRole("form", { name: "Spieler anlegen" });
    await form.getByLabel("Vorname").fill("Quentin");
    await form.getByLabel("Nachname").fill("Erfasst");
    await form.getByLabel("Geburtsdatum").fill("2015-03-03");
    await form.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(form.getByRole("status")).toContainText("Quentin Erfasst angelegt.");
    await expect(form.getByLabel("Vorname")).toBeFocused();
    await expect(form.getByLabel("Vorname")).toHaveValue("");
    await form.getByRole("button", { name: "Fertig" }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Quentin Erfasst/ })).toBeVisible();
  });
});
