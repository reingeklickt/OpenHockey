import { expect, test } from "@playwright/test";
import { forgetSession, linkIn, login, users, waitForMail } from "../helpers";

/**
 * M27 Teil C: Der Verein legt eine Einwilligung an und lädt eine sorgeberechtigte Person ein, die selbst Mitglied ist. Sie ändert ihre Anschrift,
 * stimmt zu und stellt Anträge für sich und ihr Kind; die Geschäftsstelle entscheidet. Zugang, Rechte und Fristen prüft apps/api/src/m27c.test.ts.
 */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const EMAIL = "jana-mitglied@dummy.test", PASSWORD = "ein-langes-passwort-27";

test("M27 C: einladen, eigene Angaben ändern, zustimmen, beantragen, entscheiden", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  /** Am Handy darf keine Seite seitlich laufen. */
  const fitsPhone = async (shot: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-handy.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await login(page, users.admin);
  for (const m of ["members", "member_area"]) expect((await page.request.put(`/api/club/modules/${m}`, { data: { enabled: true } })).ok()).toBe(true);
  const { types } = await (await page.request.get("/api/member-settings")).json() as { types: { id: string; name: string }[] };
  const add = async (data: object) => (await (await page.request.post("/api/address-entries", { data: { kind: "person", lastName: "Mitglied", street: "Eisweg 4", city: "Musterstadt", membership: { typeId: types.find((t) => t.name === "Aktiv")!.id, validFrom: day(-400) }, ...data } })).json() as { id: string }).id;
  const child = await add({ firstName: "Mia", birthDate: day(-10 * 365) });
  const jana = await add({ firstName: "Jana", birthDate: day(-40 * 365), email: EMAIL, guardianOf: child });

  await page.goto("/verwaltung/module/member_area");
  await page.getByRole("button", { name: "Einwilligung hinzufügen" }).click();
  const purpose = page.getByRole("form", { name: "Einwilligung hinzufügen" });
  await purpose.getByLabel("Name").fill("Fotos auf der Website");
  await purpose.getByLabel("Wortlaut").fill("Der Verein darf Fotos von Training und Spielen auf seiner Website zeigen.");
  await purpose.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Fassung 1")).toBeVisible();
  await fitsPhone("einstellungen");

  await page.goto(`/mitglieder/${jana}`);
  const area = page.getByRole("region", { name: "Mitgliederbereich" });
  await area.getByRole("button", { name: "Zum Mitgliederbereich einladen" }).click();
  await expect(area.getByLabel("E-Mail für die Einladung")).toHaveValue(EMAIL);
  await area.getByRole("button", { name: "Einladung senden" }).click();
  await expect(area.getByText(`Konto: Jana Mitglied, ${EMAIL}`)).toBeVisible();

  // Das Mitglied setzt sein Passwort und sieht nur die eigene Mitgliedschaft und die des Kindes.
  const mail = await waitForMail(EMAIL, "Einladung zu");
  await forgetSession(page);
  await page.goto(linkIn(mail, "reset-password"));
  await page.getByLabel("Neues Passwort").fill(PASSWORD);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page).toHaveURL(/\/$/);
  await login(page, EMAIL, PASSWORD);
  await fitsPhone("start-mitglied");
  await page.goto("/konto");
  await page.getByRole("link", { name: /^Mitgliedschaft/ }).click();
  await expect(page.getByText("Eisweg 4")).toBeVisible();
  await page.getByRole("button", { name: "Anschrift und Kontakt ändern" }).click();
  const edit = page.getByRole("form", { name: "Anschrift und Kontakt ändern" });
  await edit.getByLabel("Telefon").fill("+49 000 12345");
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit).toHaveCount(0);
  await page.getByRole("checkbox", { name: /^Fotos auf der Website/ }).click();
  await expect(page.getByText(/Eingewilligt am/)).toBeVisible();

  const ask = page.getByRole("form", { name: "Antrag stellen" });
  await page.getByRole("button", { name: "Antrag stellen" }).click();
  await ask.getByLabel("Worum geht es?").selectOption({ label: "Mitgliedsart wechseln" });
  await ask.getByLabel("Gewünschte Mitgliedsart").selectOption({ label: "Passiv" });
  await ask.getByRole("button", { name: "Antrag senden" }).click();
  await expect(page.getByText("Neue Mitgliedsart: Passiv")).toBeVisible();
  await fitsPhone("mitgliedschaft");

  await page.getByLabel("Mitgliedschaft von").selectOption({ label: "Mia Mitglied" });
  await expect(page.getByRole("checkbox", { name: /^Fotos auf der Website \(Mia\)/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Antrag stellen" }).click();
  await ask.getByLabel("Worum geht es?").selectOption({ label: "Austritt" });
  await ask.getByLabel("Letzter Tag").fill(day(30));
  await ask.getByRole("button", { name: "Antrag senden" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Austritt erklären" }).click();
  await expect(page.getByText(/^Austritt zum/)).toBeVisible();
  await fitsPhone("kind");
  await page.goto("/mitglieder");
  await expect(page.getByText(/denen eine Gruppe das Recht dazu gibt/)).toBeVisible();

  // Die Geschäftsstelle sieht zwei Anträge und eine Änderung.
  await forgetSession(page);
  await login(page, users.admin);
  await page.goto("/mitglieder");
  await expect(page.getByRole("complementary", { name: "Hauptnavigation" }).getByRole("link", { name: /^Mitglieder.*3 offen/ })).toBeVisible();
  // Am Handy ist das Menü zu: Die Übersicht der Verwaltung nennt sie auch.
  await page.goto("/verwaltung");
  await page.getByRole("region", { name: "Zu erledigen" }).getByRole("link", { name: /^3 Anträge und Änderungen von Mitgliedern/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Anträge und Änderungen" })).toBeVisible();
  await page.getByRole("button", { name: /^Ablehnen: Jana Mitglied/ }).click();
  const no = page.getByRole("form", { name: /^Ablehnen/ });
  await no.getByLabel("Begründung").fill("Passiv geht erst zum Jahreswechsel.");
  await page.getByRole("button", { name: /^Austritt eintragen: Mia Mitglied/ }).click();
  await fitsPhone("antraege");
  await no.getByRole("button", { name: "Ablehnen" }).click();
  await expect(no).toHaveCount(0);
  const exit = page.getByRole("form", { name: /^Austritt eintragen/ });
  await expect(exit.getByLabel("Letzter Tag")).toHaveValue(day(30));
  await exit.getByRole("button", { name: "Austritt eintragen" }).click();
  await expect(exit).toHaveCount(0);
  expect((await waitForMail(EMAIL, "Austritt")).text).toContain("Mia Mitglied");

  await page.getByRole("region", { name: "Selbst geändert" }).getByRole("link", { name: /Jana Mitglied/ }).click();
  await expect(page.getByText(/hat am .* selbst Angaben geändert/)).toBeVisible();
  await expect(area.getByText("erteilt", { exact: true })).toBeVisible();
  await fitsPhone("eintrag");
  await page.getByRole("button", { name: "Als angesehen markieren" }).click();
  await expect(page.getByText(/selbst Angaben geändert/)).toHaveCount(0);
  await area.getByRole("button", { name: "Konto lösen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Konto lösen" }).click();
  await expect(area.getByText(/Noch kein Konto/)).toBeVisible();

  // Aufräumen für die folgenden Tests.
  for (const id of [child, jana]) expect((await page.request.delete(`/api/address-entries/${id}`)).ok()).toBe(true);
  for (const m of ["member_area", "members"]) expect((await page.request.put(`/api/club/modules/${m}`, { data: { enabled: false } })).ok()).toBe(true);
  expect(errors).toEqual([]);
});
