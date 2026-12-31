import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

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
});
