import { expect, test } from "@playwright/test";
import { login, users } from "../helpers";

/**
 * Rollen wechseln im Testsystem. Die API der Oberflächentests läuft ohne TEST_ROLE_SWITCH (sonst stünde die Zeile auf jeder Seite),
 * daher antwortet hier der Test für die neuen Adressen. Den echten Wechsel prüft `role-switch.test.ts` (API).
 */
test("Testsystem: Rolle und Konto wechseln und zurück", async ({ page }) => {
  await login(page, users.admin);
  await expect(page.getByRole("region", { name: "Testsystem" })).toHaveCount(0); // ohne Schalter unsichtbar

  let as: { id: string; name: string } | null = null;
  const sent: string[] = [];
  const coaches = [{ id: "c1", name: "Tom Trainer", detail: "U11 A" }, { id: "c2", name: "Tina Trainerin", detail: "U13 A" }];
  await page.route("**/api/me", async (r) => {
    const json = await (await r.fetch()).json();
    await r.fulfill({ json: { ...json, user: { ...json.user, ...as }, roleSwitch: { self: as ? "Alex Admin" : null } } });
  });
  await page.route("**/api/role-switch", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { roles: [{ key: "head_coach", name: null, people: coaches }, { key: "group:g", name: "Physio", people: [{ id: "g1", name: "Pia Physio", detail: null }] }] } });
    const { userId } = r.request().postDataJSON();
    sent.push(userId); as = coaches.find((c) => c.id === userId) ?? null;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/role-switch/end", (r) => { as = null; return r.fulfill({ json: { ok: true } }); });

  await page.goto("/kalender");
  const bar = page.getByRole("region", { name: "Testsystem" });
  await expect(bar.getByRole("option", { name: "Gruppe Physio" })).toBeAttached();
  await bar.getByLabel("Rolle").selectOption({ label: "Cheftrainer" });
  await expect(bar.getByLabel("Konto")).toHaveValue("c1");
  await expect(page).toHaveURL(/\/kalender(\?|$)/); // dieselbe Seite aus Sicht der neuen Rolle
  await bar.getByLabel("Konto").selectOption({ label: "Tina Trainerin (U13 A)" });
  await expect(bar.getByLabel("Konto")).toHaveValue("c2");
  expect(sent).toEqual(["c1", "c2"]);
  await bar.getByRole("button", { name: "Zurück zu Alex Admin" }).click();
  await expect(bar.getByLabel("Konto")).toHaveCount(0);
  await expect(bar.getByLabel("Rolle")).toHaveValue("");
});
