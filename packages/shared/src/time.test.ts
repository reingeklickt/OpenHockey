import { describe, expect, it } from "vitest";
import { addDaysKeepLocalTime, formatLocal, isSendableNow, localToUtc, reminderDueAt, utcToLocal } from "./time";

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

describe("Erinnerungen (M5)", () => {
  const due = (local: string, lead: number) => { const d = reminderDueAt(localToUtc(local, TZ), lead, TZ); return d && utcToLocal(d, TZ); };
  it("18:00 mit 48 h: zwei Tage vorher 18:00", () => expect(due("2026-12-17T18:00", 48)).toBe("2026-12-15T18:00"));
  it("06:00 wird 19:00 am Vortag der Fälligkeit (früher, nie später)", () => expect(due("2026-12-19T06:00", 48)).toBe("2026-12-16T19:00"));
  it("22:00 wird 19:00 am selben Tag", () => expect(due("2026-12-19T22:00", 24)).toBe("2026-12-18T19:00"));
  it("Grenzen 08:00 und 19:00 bleiben", () => {
    expect(due("2026-12-19T08:00", 24)).toBe("2026-12-18T08:00");
    expect(due("2026-12-19T19:00", 24)).toBe("2026-12-18T19:00");
  });
  it("Vorlauf 0 = aus", () => expect(due("2026-12-19T18:00", 0)).toBeNull());
  it("über die Sommerzeitumstellung (28.03.2027): Fenster in Ortszeit", () => {
    // Termin Montag 29.03. 07:00 Sommerzeit, 48 h vorher = Samstag 27.03. 06:00 Winterzeit -> 19:00 am Freitag 26.03.
    expect(due("2027-03-29T07:00", 48)).toBe("2027-03-26T19:00");
    expect(reminderDueAt(localToUtc("2027-03-29T07:00", TZ), 48, TZ)!.toISOString()).toBe("2027-03-26T18:00:00.000Z");
  });
  it("über die Winterzeitumstellung (31.10.2027)", () => {
    expect(due("2027-11-01T21:00", 48)).toBe("2027-10-30T19:00");
    expect(reminderDueAt(localToUtc("2027-11-01T21:00", TZ), 48, TZ)!.toISOString()).toBe("2027-10-30T17:00:00.000Z");
  });
  it("Senden nur 08:00 bis 21:00 und mehr als 2 h vor Beginn", () => {
    const start = localToUtc("2026-12-19T18:00", TZ);
    expect(isSendableNow(localToUtc("2026-12-17T20:04", TZ), start, TZ)).toBe(true);
    expect(isSendableNow(localToUtc("2026-12-17T21:00", TZ), start, TZ)).toBe(false);
    expect(isSendableNow(localToUtc("2026-12-18T03:00", TZ), start, TZ)).toBe(false);
    expect(isSendableNow(localToUtc("2026-12-18T07:59", TZ), start, TZ)).toBe(false);
    expect(isSendableNow(localToUtc("2026-12-18T08:00", TZ), start, TZ)).toBe(true);
    expect(isSendableNow(localToUtc("2026-12-19T15:59", TZ), start, TZ)).toBe(true);
    expect(isSendableNow(localToUtc("2026-12-19T16:00", TZ), start, TZ)).toBe(false);
  });
});
