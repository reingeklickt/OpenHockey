import { describe, expect, it } from "vitest";
import { passHint, passSchema, passStatus } from "./passes";

const today = "2026-12-31";
const p = (validFrom: string | null, validTo: string | null) => ({ validFrom, validTo });

describe("Spielerpass (M23 Teil A)", () => {
  it("Stand: beide Grenzen zählen mit, unbefristet bleibt gültig", () => {
    expect(passStatus(p(null, null), today)).toBe("valid");
    expect(passStatus(p(null, "2026-12-30"), today)).toBe("expired");
    expect(passStatus(p(null, today), today)).toBe("expiring");
    expect(passStatus(p(null, "2027-01-30"), today)).toBe("expiring");
    expect(passStatus(p(null, "2027-01-31"), today)).toBe("valid");
    expect(passStatus(p(today, null), today)).toBe("valid");
    expect(passStatus(p("2027-01-01", null), today)).toBe("upcoming");
  });
  it("Kaderhinweis nur ohne gültigen Pass", () => {
    expect(passHint([], today)).toBe("missing");
    expect(passHint([p(null, "2026-01-01")], today)).toBe("expired");
    expect(passHint([p(null, "2026-01-01"), p(null, null)], today)).toBeNull();
    expect(passHint([p(null, "2026-01-01"), p("2027-02-01", null)], today)).toBe("expired");
    expect(passHint([p("2027-02-01", null)], today)).toBeNull();
  });
  it("Eingabe: führende Nullen bleiben, Leerraum wird bereinigt, Ende nicht vor Beginn", () => {
    expect(passSchema.parse({ association: " Verband  Nord ", number: " 0012  34 " })).toEqual({ association: "Verband Nord", number: "0012 34", validFrom: null, validTo: null });
    expect(passSchema.safeParse({ association: "V", number: "  " }).success).toBe(false);
    expect(passSchema.safeParse({ association: "V", number: "1", validFrom: "2026-02-01", validTo: "2026-01-01" }).success).toBe(false);
  });
});
