import { describe, expect, it } from "vitest";
import { consentValid, guardianSeesAddress, memberDecisionSchema, memberRequestSchema, memberRights, selfUpdateSchema } from "./member-area";

const access = { as: "self", age: 30, ageLimit: 16, contactHidden: false } as const;
const home = { street: "Eisstraße 4", postalCode: "00000", city: "Talsee", country: "DE" };
const away = { ...home, street: "Weg 1" };
const empty = { street: null, postalCode: null, city: null, country: "DE" };

describe("M27 C: Regeln des Mitgliederbereichs", () => {
  it("Rechte nach Alter und Bezug", () => {
    expect(memberRights(access)).toEqual({ edit: true, editContact: true, request: true, consent: true });
    expect(memberRights({ ...access, age: null })).toMatchObject({ request: true });
    expect(memberRights({ ...access, age: 15 })).toEqual({ edit: false, editContact: false, request: false, consent: false });
    expect(memberRights({ ...access, age: 16 })).toEqual({ edit: true, editContact: true, request: false, consent: true });
    expect(memberRights({ ...access, age: 18 })).toMatchObject({ request: true });
    expect(memberRights({ ...access, as: "guardian", age: 10, contactHidden: true })).toEqual({ edit: true, editContact: false, request: true, consent: true });
  });

  it("Einwilligung: unter der Grenze die Vertretung, dazwischen beide, ab 18 nur selbst", () => {
    const both = { self: true, guardian: true }, g = { self: false, guardian: true }, me = { self: true, guardian: false };
    expect([both, g, me].map((x) => consentValid(x, 12, 16, true))).toEqual([true, true, false]);
    expect([both, g, me].map((x) => consentValid(x, 16, 16, true))).toEqual([true, false, false]);
    expect(consentValid(g, 16, 16, false)).toBe(true);
    expect([both, g, me].map((x) => consentValid(x, 18, 16, true))).toEqual([true, false, true]);
  });

  it("Anschrift des Kindes: nur wenn sie nichts über das andere Elternteil verrät (F12)", () => {
    const child = { ...home, hideAddress: false };
    expect(guardianSeesAddress(child, null, [])).toBe(false);
    expect(guardianSeesAddress(child, away, [])).toBe(true);
    expect(guardianSeesAddress({ ...child, hideAddress: true }, home, [home])).toBe(false);
    expect(guardianSeesAddress(child, { ...home, street: "eisstr. 4" }, [home])).toBe(true);
    expect(guardianSeesAddress(child, away, [home])).toBe(false);
    expect(guardianSeesAddress(child, home, [away])).toBe(false);
    expect(guardianSeesAddress(child, home, [null, empty])).toBe(true);
    expect(guardianSeesAddress(child, empty, [home])).toBe(false);
    expect(guardianSeesAddress({ ...empty, hideAddress: false }, empty, [empty])).toBe(false);
  });

  it("nimmt nur an, was ein Mitglied selbst darf", () => {
    expect(selfUpdateSchema.safeParse({ city: "Talsee", phone: "" }).success).toBe(true);
    for (const bad of [{}, { lastName: "X" }, { memberNumber: "1" }, { hideAddress: true }, { userId: "x" }]) expect(selfUpdateSchema.safeParse(bad).success).toBe(false);
    expect(memberRequestSchema.safeParse({ kind: "exit", on: "2027-02-30" }).success).toBe(false);
    expect(memberRequestSchema.safeParse({ kind: "birth_date", birthDate: "2999-01-01" }).success).toBe(false);
    expect(memberDecisionSchema.safeParse({ accept: false, note: "  " }).success).toBe(false);
  });
});
