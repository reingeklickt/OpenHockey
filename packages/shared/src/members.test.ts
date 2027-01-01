import { describe, expect, it } from "vitest";
import { addressEntrySchema, addressEntryUpdateSchema, addressListSchema, entryFieldSchema, entryFieldValue, membershipSchema } from "./members";

const ID = "7c0f5a52-6c57-4f0e-9d51-0d6b6d7d1a11";
const person = { kind: "person", firstName: "Mia", lastName: "Muster" };
const ok = (schema: { safeParse: (x: unknown) => { success: boolean } }, x: unknown) => schema.safeParse(x).success;

describe("Adresseintrag", () => {
  it("nimmt nie ein Konto an (F6)", () => {
    expect(ok(addressEntrySchema, person)).toBe(true);
    expect(ok(addressEntrySchema, { ...person, userId: ID })).toBe(false);
    expect(ok(addressEntryUpdateSchema, { userId: ID })).toBe(false);
  });
  it("mit Spieler ohne eigenen Namen, Organisation ohne Mitgliedschaft", () => {
    expect(ok(addressEntrySchema, { kind: "person", playerId: ID })).toBe(true);
    expect(ok(addressEntrySchema, { ...person, playerId: ID })).toBe(false);
    expect(ok(addressEntrySchema, { kind: "organization", orgName: "Eishalle", membership: { typeId: ID, validFrom: "2026-01-01" } })).toBe(false);
  });
  it("leere Angaben werden null, das Geburtsdatum liegt nicht in der Zukunft", () => {
    expect(addressEntrySchema.parse({ ...person, street: " ", email: "", country: "de" })).toMatchObject({ street: null, email: null, country: "DE" });
    expect(ok(addressEntrySchema, { ...person, birthDate: "2999-01-01" })).toBe(false);
    expect(ok(addressEntrySchema, { ...person, country: "Deutschland" })).toBe(false);
  });
  it("Telefon: nur was eine Nummer sein kann, in jeder üblichen Schreibweise (QA 01.01.)", () => {
    for (const phone of ["0171 0000000", "+49 (0) 30 / 123-45", "030.12345", "030 123–45", "12345"]) expect(addressEntrySchema.parse({ ...person, phone })).toMatchObject({ phone });
    expect(addressEntrySchema.parse({ ...person, phone: " " })).toMatchObject({ phone: null });
    for (const phone of ["abc", "keine Nummer", "-", "mama@dummy.test"]) {
      expect(ok(addressEntrySchema, { ...person, phone }), phone).toBe(false);
      expect(ok(addressEntryUpdateSchema, { phone }), phone).toBe(false);
    }
  });
  it("leere Änderung, Ende vor Beginn und doppelte Kennzeichen sind Fehler", () => {
    expect(ok(addressEntryUpdateSchema, {})).toBe(false);
    expect(ok(membershipSchema, { typeId: ID, validFrom: "2026-02-01", validTo: "2026-01-31" })).toBe(false);
    expect(ok(membershipSchema, { typeId: ID, validFrom: "2026-02-01", validTo: "2026-02-01" })).toBe(true);
    expect(ok(addressEntryUpdateSchema, { labels: [{ labelId: ID }, { labelId: ID }] })).toBe(false);
  });
  it("Liste zeigt ohne Angabe die Mitglieder", () => {
    expect(addressListSchema.parse({})).toMatchObject({ status: "members", page: 1 });
    expect(addressListSchema.parse({ page: "3" }).page).toBe(3);
  });
});

describe("eigene Felder", () => {
  it("nur die Auswahl hat Möglichkeiten", () => {
    expect(ok(entryFieldSchema, { name: "Trikot", type: "choice", options: ["S", "M"] })).toBe(true);
    expect(ok(entryFieldSchema, { name: "Trikot", type: "choice" })).toBe(false);
    expect(ok(entryFieldSchema, { name: "Spind", type: "text", options: ["A"] })).toBe(false);
  });
  it.each([
    ["boolean", true, true], ["boolean", "true", undefined], ["number", 0, 0], ["number", Number.NaN, undefined], ["number", "1", undefined],
    ["date", "2026-02-28", "2026-02-28"], ["date", "2026-02-30", undefined], ["choice", "M", "M"], ["choice", "XL", undefined], ["text", " Spind 4 ", "Spind 4"], ["text", " ", undefined],
  ] as const)("%s: %s wird %s", (type, value, result) => {
    expect(entryFieldValue({ type, options: ["S", "M"] }, value)).toBe(result);
  });
});
