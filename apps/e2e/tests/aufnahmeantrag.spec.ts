import { expect, test, type Page } from "@playwright/test";
import { forgetSession, login, users, waitForMail } from "../helpers";

/**
 * M27 Teil D: Der Verein veröffentlicht das Formular, eine Familie füllt es ohne Konto aus, beide Sorgeberechtigten stimmen über ihren Link zu und
 * die Geschäftsstelle nimmt sie auf. Regeln, Grenzen, Fristen und Gleichzeitigkeit prüft apps/api/src/m27d.test.ts.
 */
const year = new Date().getFullYear();
const link = (mail: { text: string }) => /https?:\/\/\S+\/aufnahme\/bestaetigen\?token=\S+/.exec(mail.text)![0].replace(/^https?:\/\/[^/]+/, "");

test("M27 D: vom Formular bis zum Mitglied", async ({ page }) => {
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
  const person = (n: number) => page.getByRole("region", { name: `Person ${n}`, exact: true });
  const fill = async (at: ReturnType<Page["getByRole"]>, x: Record<string, string>) => { for (const [label, value] of Object.entries(x)) await at.getByLabel(label).fill(value); };

  await login(page, users.admin);
  for (const m of ["members", "member_applications"]) expect((await page.request.put(`/api/club/modules/${m}`, { data: { enabled: true } })).ok()).toBe(true);
  await page.goto("/verwaltung/module/member_applications");
  const settings = page.getByRole("form", { name: "Aufnahmeformular" });
  await settings.getByLabel("Adresse des Formulars").fill("ehc-aufnahme");
  await settings.getByLabel("Aktiv").check();
  await settings.getByLabel("Satzung, Ordnungen und Beiträge").fill("Es gilt die Satzung des Vereins.\nDer Beitrag ist jährlich fällig.");
  await settings.getByLabel("Hinweise zum Datenschutz").fill("Der Verein verwendet deine Daten, um die Mitgliedschaft zu führen.");
  await settings.getByLabel(/^Formular ist öffentlich/).check();
  await settings.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("link", { name: /\/aufnahme\/ehc-aufnahme$/ })).toBeVisible();
  await expect(page.getByRole("img", { name: "QR-Code zum Aufnahmeformular" })).toBeVisible();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "QR-Code speichern" }).click();
  expect((await file).suggestedFilename()).toBe("aufnahmeformular-qr-code.svg");
  await fitsPhone("einstellungen");

  // Ohne Konto: Mutter und Kind werden Mitglied, der Vater ist nur sorgeberechtigt.
  await forgetSession(page);
  await page.goto("/aufnahme/gibt-es-nicht");
  await expect(page.getByText(/Dieses Formular gibt es nicht/)).toBeVisible();
  await page.goto("/aufnahme/ehc-aufnahme");
  const first = page.getByRole("region", { name: "Person 1", exact: true });
  await fill(first, { Vorname: "Nora", Nachname: "Antrag", Geburtsdatum: `${year - 40}-03-04`, "E-Mail": "nora-antrag@dummy.test" });
  await page.getByRole("button", { name: "Weitere Person hinzufügen" }).click();
  await expect(person(2).getByLabel("Nachname")).toHaveValue("Antrag");
  await fill(person(2), { Vorname: "Lia", Geburtsdatum: `${year - 9}-05-06` });
  await fill(page.getByRole("region", { name: "Anschrift und Beginn" }), { "Straße und Hausnummer": "Eisweg 9", "Postleitzahl": "01234", Ort: "Musterstadt" });
  await page.getByRole("group", { name: "Sorgeberechtigte Person 1" }).getByLabel("Wer ist das?").selectOption({ label: "Nora Antrag" });
  const father = page.getByRole("group", { name: "Sorgeberechtigte Person 2" });
  await father.getByLabel("Wer ist das?").selectOption({ label: "Jemand, der selbst nicht Mitglied wird" });
  await fill(father, { Vorname: "Timo", Nachname: "Antrag", "E-Mail": "timo-antrag@dummy.test" });
  await page.getByText("Satzung, Ordnungen und Beiträge").click();
  await expect(page.getByText(/Der Beitrag ist jährlich fällig/)).toBeVisible();
  await page.getByLabel(/^Ich beantrage die Aufnahme/).check();
  await fitsPhone("formular");
  // Die Antwort geht verloren, der Antrag ist aber gespeichert: Noch einmal senden stellt keinen zweiten (#502).
  const ids: string[] = [];
  await page.route("**/public/membership-applications/ehc-aufnahme", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    ids.push((r.request().postDataJSON() as { id: string }).id);
    if (ids.length > 1) return r.continue();
    await r.fetch(); await r.abort();
  });
  await page.getByRole("button", { name: "Antrag absenden" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Antrag absenden" }).click();
  await expect(page.getByRole("heading", { name: "Bitte bestätige deine E-Mail" })).toBeVisible();
  expect(ids).toEqual([ids[0], ids[0]]);
  await fitsPhone("gesendet");

  const mother = link(await waitForMail("nora-antrag@dummy.test", "Bitte Aufnahmeantrag bestätigen"));
  await page.goto(mother);
  await expect(page.getByRole("listitem").filter({ hasText: "Lia Antrag" })).toBeVisible();
  await fitsPhone("bestaetigen");
  await page.getByRole("button", { name: "Ja, ich stimme zu" }).click();
  await expect(page.getByText(/Eine weitere Person bekommt jetzt eine E-Mail/)).toBeVisible();
  await page.goto(mother);
  await expect(page.getByText(/Du hast schon zugestimmt/)).toBeVisible();
  await page.goto(link(await waitForMail("timo-antrag@dummy.test", "Deine Zustimmung fehlt noch")));
  await expect(page.getByRole("listitem")).toHaveText(["Lia Antrag (Aktiv)"]);
  await page.getByRole("button", { name: "Ja, ich stimme zu" }).click();
  await expect(page.getByText(/alle haben zugestimmt/)).toBeVisible();

  // Das Kind steht schon im Adressbuch, mit einer anderen sorgeberechtigten Person.
  await login(page, users.admin);
  const { types } = await (await page.request.get("/api/member-settings")).json() as { types: { id: string; name: string }[] };
  const add = async (data: object) => (await (await page.request.post("/api/address-entries", { data: { kind: "person", lastName: "Antrag", membership: { typeId: types.find((t) => t.name === "Aktiv")!.id, validFrom: `${year - 1}-01-01` }, ...data } })).json() as { id: string }).id;
  await add({ firstName: "Olga", guardianOf: await add({ firstName: "Lia", birthDate: `${year - 9}-05-06` }) });
  await page.goto("/mitglieder");
  await page.getByRole("link", { name: /^Anträge und Änderungen/ }).click();
  const box = page.getByRole("region", { name: "Aufnahmeanträge", exact: true });
  await expect(box.getByText("Nora Antrag, Lia Antrag")).toBeVisible();
  await box.getByRole("button", { name: /^Annehmen/ }).click();
  await expect(box.getByLabel("Ich habe die Hinweise geprüft.")).toHaveCount(0);
  await box.getByLabel("Gibt es Lia Antrag schon?").selectOption({ label: `Ja, schon Mitglied: Lia Antrag (06.05.${year - 9})` });
  await expect(box.getByText(/Bisher sorgeberechtigt für Lia Antrag: Olga Antrag/)).toBeVisible();
  await box.getByLabel("Ich habe die Hinweise geprüft.").check();
  await fitsPhone("antrag");
  await box.getByRole("form").getByRole("button", { name: "Annehmen" }).click();
  await expect(box.getByText("Keine offenen Aufnahmeanträge.")).toBeVisible();
  await waitForMail("nora-antrag@dummy.test", "Willkommen bei");

  await page.goto("/mitglieder");
  await page.getByLabel("Im Adressbuch suchen").fill("Lia Antrag");
  await page.getByRole("link", { name: /Lia Antrag/ }).click();
  await expect(page.getByText(/bestätigt von Nora Antrag, Timo Antrag/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Sorgeberechtigte", exact: true }).getByRole("link", { name: "Timo Antrag" })).toBeVisible();
  await fitsPhone("eintrag");
  // Aufräumen für die folgenden Tests, das Kind zuerst.
  const { entries } = await (await page.request.get("/api/address-entries?status=all&q=Antrag")).json() as { entries: { id: string; name: string }[] };
  for (const x of entries.sort((a) => (a.name.startsWith("Lia") ? -1 : 1))) expect((await page.request.delete(`/api/address-entries/${x.id}`)).ok()).toBe(true);
  for (const m of ["member_applications", "members"]) expect((await page.request.put(`/api/club/modules/${m}`, { data: { enabled: false } })).ok()).toBe(true);
  expect(errors).toEqual([]);
});
