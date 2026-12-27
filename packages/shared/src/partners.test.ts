import { describe, expect, it } from "vitest";
import de from "../messages/de.json";
import en from "../messages/en.json";
import { AGREEMENT_KINDS, agreementHint, hasEnded, PARTNER_KINDS, partnerAgreementSchema, partnerContactSchema, partnerEndSchema, partnerSchema, partnerUpdateSchema } from "./partners";

describe("M22 Partner: Schemas", () => {
  it("Partner: Pflichtfelder, leere Angaben werden null, eigene Art erlaubt, Standard nur für Berechtigte sichtbar", () => {
    expect(partnerSchema.parse({ name: " Praxis Nord ", kind: "Eigene Art", website: "", address: " " }))
      .toEqual({ name: "Praxis Nord", kind: "Eigene Art", website: null, address: null, visibility: "managers" });
    for (const bad of [{ kind: "physio" }, { name: "X", kind: "" }, { name: "X", kind: "a".repeat(41) }, { name: "X", kind: "physio", betrag: 5 }, { name: "X", kind: "physio", startsOn: "2026-02-30" }]) {
      expect(partnerSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("Webseite nur mit http oder https (sonst wäre der Link ausführbar)", () => {
    const site = (website: string) => partnerSchema.safeParse({ name: "X", kind: "physio", website }).success;
    expect(site("https://praxis.example")).toBe(true);
    for (const x of ["javascript:alert(1)", "data:text/html,x", "praxis.example", "https://"]) expect(site(x)).toBe(false);
  });

  it("Ändern: Ende lässt sich nur aufheben, setzen geht nur über „Beenden“; leere Änderung ist ein Fehler", () => {
    expect(partnerUpdateSchema.parse({ endsOn: null })).toEqual({ endsOn: null });
    expect(partnerUpdateSchema.safeParse({ endsOn: "2026-12-31" }).success).toBe(false);
    expect(partnerUpdateSchema.safeParse({}).success).toBe(false);
    expect(partnerEndSchema.safeParse({ endsOn: "2026-12-31" }).success).toBe(false);
  });

  it("Ansprechperson und Absprache: E-Mail klein geschrieben, Längen, unbekannte Felder abgelehnt", () => {
    expect(partnerContactSchema.parse({ name: "Petra", email: "Petra@Praxis.Example" }).email).toBe("petra@praxis.example");
    expect(partnerContactSchema.parse({ name: "Petra", email: "" }).email).toBeNull();
    expect(partnerContactSchema.safeParse({ name: "Petra", email: "keine" }).success).toBe(false);
    expect(partnerAgreementSchema.parse({ title: "AVV", kind: "privacy" }).status).toBe("active");
    expect(partnerAgreementSchema.safeParse({ title: "AVV", kind: "privacy", content: "x".repeat(5001) }).success).toBe(false);
    expect(partnerAgreementSchema.safeParse({ title: "AVV", kind: "privacy", amount: 100 }).success).toBe(false);
  });
});

describe("M22 Partner: Datum und Beschriftung", () => {
  it("Ende gilt ab Beginn des Tages; Hinweise ab 30 Tagen vor dem letzten gültigen Tag, nur bei aktiven Absprachen", () => {
    expect([hasEnded(null, "2026-12-27"), hasEnded("2026-12-28", "2026-12-27"), hasEnded("2026-12-27", "2026-12-27")]).toEqual([false, false, true]);
    const hint = (validTo: string | null, status: "draft" | "active" | "ended" = "active") => agreementHint({ status, validTo }, "2026-12-01");
    expect([hint(null), hint("2027-01-01"), hint("2026-12-31"), hint("2026-12-01"), hint("2026-11-30")]).toEqual([null, null, "expiring", "expiring", "expired"]);
    expect([hint("2026-11-30", "ended"), hint("2026-11-30", "draft")]).toEqual([null, null]);
  });

  it("jede vorgeschlagene Art hat in beiden Sprachen einen Namen", () => {
    for (const m of [de, en]) {
      expect(Object.keys(m.partner.partnerArt)).toEqual([...PARTNER_KINDS]);
      expect(Object.keys(m.partner.abspracheArt)).toEqual([...AGREEMENT_KINDS]);
    }
  });
});
