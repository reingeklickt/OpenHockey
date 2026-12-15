import { describe, expect, it } from "vitest";
import { inIceSlot, iceSlotSchema, localToUtc } from "./index";

const tz = "Europe/Berlin";
const slot = { teamId: "t1", weekday: 2, startsAt: "17:00:00", endsAt: "18:30:00", validFrom: "2026-09-01", validTo: "2027-04-30" };
const at = (d: string, a: string, b: string) => ({ startsAt: localToUtc(`${d}T${a}`, tz), endsAt: localToUtc(`${d}T${b}`, tz) });

describe("Eiszeit-Kontingente", () => {
  it("Termin im Block des eigenen Teams (Dienstag, Ortszeit, auch nach Zeitumstellung)", () => {
    expect(inIceSlot(at("2026-12-15", "17:00", "18:30"), "t1", [slot], tz)).toBe(true); // Winterzeit
    expect(inIceSlot(at("2026-09-08", "17:15", "18:00"), "t1", [slot], tz)).toBe(true); // Sommerzeit
  });
  it("außerhalb: anderes Team, anderer Tag, länger als der Block, außerhalb der Gültigkeit", () => {
    expect(inIceSlot(at("2026-12-15", "17:00", "18:30"), "t2", [slot], tz)).toBe(false);
    expect(inIceSlot(at("2026-12-16", "17:00", "18:00"), "t1", [slot], tz)).toBe(false);
    expect(inIceSlot(at("2026-12-15", "16:45", "18:00"), "t1", [slot], tz)).toBe(false);
    expect(inIceSlot(at("2027-05-04", "17:00", "18:00"), "t1", [slot], tz)).toBe(false);
  });
  it("später Block am Abend", () => {
    const late = { ...slot, startsAt: "22:00", endsAt: "23:59" };
    expect(inIceSlot(at("2026-12-15", "22:00", "23:30"), "t1", [late], tz)).toBe(true);
  });
  it("Eingaben prüfen", () => {
    const ok = { teamId: "6f1c1a8e-0000-4000-8000-000000000000", weekday: 2, startsAt: "17:00", endsAt: "18:30", validFrom: "2026-09-01" };
    expect(iceSlotSchema.safeParse(ok).success).toBe(true);
    expect(iceSlotSchema.safeParse({ ...ok, endsAt: "16:00" }).success).toBe(false);
    expect(iceSlotSchema.safeParse({ ...ok, weekday: 8 }).success).toBe(false);
    expect(iceSlotSchema.safeParse({ ...ok, startsAt: "25:00" }).success).toBe(false);
    expect(iceSlotSchema.safeParse({ ...ok, validTo: "2026-08-01" }).success).toBe(false);
  });
});
