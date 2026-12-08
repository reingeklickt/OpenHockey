import { describe, expect, it } from "vitest";
import { addDaysKeepLocalTime, formatLocal, localToUtc, utcToLocal } from "./time";

const TZ = "Europe/Berlin";
describe("Zeitzone", () => {
  it("Winter- und Sommerzeit", () => {
    expect(localToUtc("2026-12-13T09:30", TZ).toISOString()).toBe("2026-12-13T08:30:00.000Z");
    expect(localToUtc("2027-07-01T09:30", TZ).toISOString()).toBe("2027-07-01T07:30:00.000Z");
  });
  it("Hin und zurück", () => {
    for (const l of ["2026-12-13T09:30", "2027-03-28T04:00", "2027-10-31T01:30"]) expect(utcToLocal(localToUtc(l, TZ), TZ)).toBe(l);
  });
  it("Serie behält die Ortszeit über die Umstellung (28.03.2027)", () => {
    const sat = new Date("2027-03-20T16:30:00Z"); // 17:30 Berlin
    expect(addDaysKeepLocalTime(sat, 7, TZ).toISOString()).toBe("2027-03-27T16:30:00.000Z");
    expect(addDaysKeepLocalTime(sat, 14, TZ).toISOString()).toBe("2027-04-03T15:30:00.000Z"); // 17:30 Sommerzeit
  });
  it("Serie über die Umstellung im Herbst (31.10.2027)", () => {
    const sat = new Date("2027-10-23T15:30:00Z"); // 17:30 Berlin (Sommerzeit)
    expect(addDaysKeepLocalTime(sat, 14, TZ).toISOString()).toBe("2027-11-06T16:30:00.000Z");
  });
  it("Anzeige in Vereinszeit", () => {
    expect(formatLocal(new Date("2026-12-13T08:30:00Z"), TZ)).toContain("09:30");
  });
});
