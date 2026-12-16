import { describe, expect, it } from "vitest";
import { contactSchema, formatPhone, normalizePhone } from "./schemas";

describe("M10 Telefonnummern", () => {
  it("normalisiert deutsche und ausländische Nummern, lehnt Unsinn ab", () => {
    expect(normalizePhone("0171 0000000")).toBe("+491710000000");
    expect(normalizePhone("+43 664 0000000")).toBe("+436640000000");
    expect(normalizePhone("12")).toBeNull();
    expect(normalizePhone("abc")).toBeNull();
    expect(formatPhone("+491710000000")).toBe("0171 0000000");
    expect(formatPhone("+436640000000")).toMatch(/^\+43 /);
    // Design-Review M10: Nummern, deren Muster die kleinen Metadaten nicht kennen, behalten die führende 0.
    expect(formatPhone("+4915200000000")).toMatch(/^0/);
  });
  it("Freigabe ohne Nummer geht nicht, leere Nummer ist null", () => {
    expect(contactSchema.safeParse({ phone: "", sharePhone: true, shareEmail: false }).success).toBe(false);
    expect(contactSchema.parse({ phone: "", sharePhone: false, shareEmail: true })).toEqual({ phone: null, sharePhone: false, shareEmail: true, shareInOrg: false });
    expect(contactSchema.safeParse({ phone: "12", sharePhone: false, shareEmail: false }).success).toBe(false);
  });
});
