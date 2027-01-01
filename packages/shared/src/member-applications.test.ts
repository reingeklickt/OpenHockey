import { describe, expect, it } from "vitest";
import { applicationDataSchema, applicationHints, applicationPeople, applicationSettingsSchema, applicationSlugSchema, slugOf, type ApplicationData } from "./member-applications";

const today = "2027-01-01";
const person = (birthDate: string, email: string | null) => ({ firstName: "A", lastName: "B", birthDate, gender: null, typeId: "t", areaIds: [], email, phone: null });
const data = (over: Partial<ApplicationData>): ApplicationData => ({ street: "", postalCode: "", city: "", country: "DE", startsOn: today, persons: [], guardians: [], soleCustody: false, ...over });
const guardian = (email: string) => ({ firstName: "G", lastName: email, email, phone: null, sameAddress: false });

describe("M27 D: Regeln zum Aufnahmeantrag", () => {
  it("schlägt aus dem Vereinsnamen eine gültige Adresse vor", () => {
    for (const [name, slug] of [["EHC Größe & Söhne e. V.", "ehc-groesse-soehne-e-v"], ["Évian  Île", "evian-ile"], ["A".repeat(60), "a".repeat(40)]] as const) {
      expect(slugOf(name)).toBe(slug);
      expect(applicationSlugSchema.safeParse(slug).success).toBe(true);
    }
    for (const bad of ["ab", "-abc", "a--b", "Abc", "bestaetigen"]) expect(applicationSlugSchema.safeParse(bad).success, bad).toBe(false);
  });

  it("sagt, dass eine Mitgliedsart fehlt (QA 01.01.)", () => {
    const text = "Es gilt die Satzung des Vereins.";
    const r = applicationSettingsSchema.safeParse({ slug: "ehc", statutes: text, privacy: text, typeIds: [], published: true });
    expect(r.error?.issues.map((i) => i.message)).toEqual(["Bitte mindestens eine Mitgliedsart auswählen"]);
  });

  it("nimmt als Telefon keinen Text an, bei Mitgliedern und Sorgeberechtigten (QA 01.01.)", () => {
    const typeId = "7c0f5a52-6c57-4f0e-9d51-0d6b6d7d1a11", home = { street: "Eisweg 1", postalCode: "00000", city: "Talsee" };
    const check = (own: string, guards: string) => applicationDataSchema(today).safeParse(data({
      ...home, persons: [{ ...person("2015-01-01", null), typeId, phone: own }], guardians: [{ ...guardian("g@x.test"), phone: guards }], soleCustody: true,
    })).success;
    expect(check("", "0171 0000000")).toBe(true);
    expect(check("keine", "")).toBe(false);
    expect(check("", "keine")).toBe(false);
  });

  it("nennt Hinweise nur, wo eine Bestätigung wenig beweist", () => {
    const kid = person("2015-01-01", null), adult = person("1990-01-01", "a@x.test");
    expect(applicationHints(data({ persons: [kid], guardians: [guardian("a@x.test"), guardian("b@x.test")] }), today)).toEqual([]);
    expect(applicationHints(data({ persons: [{ ...kid, email: "a@x.test" }], guardians: [guardian("a@x.test"), guardian("a@x.test")] }), today)).toEqual(["same_email_guardians", "same_email_child"]);
    expect(applicationHints(data({ persons: [adult, { ...adult, firstName: "C" }] }), today)).toEqual(["same_email_adults"]);
    // Volljährig ab dem 18. Geburtstag.
    const turned = (birthDate: string) => applicationHints(data({ persons: [person(birthDate, "a@x.test")], guardians: [guardian("a@x.test")], soleCustody: true }), today);
    expect(turned("2009-01-02")).toEqual(["sole_custody", "same_email_child"]);
    expect(turned("2009-01-01")).not.toContain("same_email_child");
  });

  it("zählt eine sorgeberechtigte Person aus dem Antrag nicht doppelt", () => {
    const x = data({ persons: [person("1990-01-01", "a@x.test"), person("2015-01-01", null)], guardians: [{ person: 0 }, guardian("b@x.test")] });
    expect(applicationPeople(x).map((p) => [p.role, p.email])).toEqual([["applicant", "a@x.test"], ["applicant", null], ["guardian", "b@x.test"]]);
  });
});
