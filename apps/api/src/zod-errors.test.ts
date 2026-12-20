import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createEventSchema, gameSchema, groupGrantsSchema, rsvpStatusSchema } from "@openhockey/shared";
import { parse } from "./http";

/** Zod 4 (#153): deutsche Standardtexte über die Fehlerkarte, eigene Texte am Schema haben Vorrang. */
const details = (schema: z.ZodType, body: unknown): string[] => {
  try { parse(schema, body); } catch (e) { return (e as { response: { details: string[] } }).response.details; }
  throw new Error("kein Fehler");
};

describe("deutsche Zod-Fehlertexte", () => {
  const s = z.object({ name: z.string().min(1).max(5), email: z.string().email().optional(), id: z.string().uuid().optional(), n: z.number().max(3).optional(), list: z.array(z.string()).max(1).optional(), art: z.enum(["a", "b"]).optional() }).strict();

  it("Standardfehler kommen auf Deutsch", () => {
    expect(details(s, {})).toEqual(["name: Pflichtfeld fehlt"]);
    expect(details(s, { name: 3 })).toEqual(["name: Ungültiger Wert"]);
    expect(details(s, { name: "" })).toEqual(["name: Darf nicht leer sein"]);
    expect(details(s, { name: "zu lang" })).toEqual(["name: Höchstens 5 Zeichen"]);
    expect(details(s, { name: "a", email: "x" })).toEqual(["email: Ungültige E-Mail-Adresse"]);
    expect(details(s, { name: "a", id: "nein" })).toEqual(["id: Ungültige ID"]);
    expect(details(s, { name: "a", n: 9 })).toEqual(["n: Höchstens 3"]);
    expect(details(s, { name: "a", list: ["1", "2"] })).toEqual(["list: Höchstens 1 Einträge"]);
    expect(details(s, { name: "a", art: "c" })).toEqual(["art: Ungültige Auswahl"]);
    expect(details(s, { name: "a", extra: 1 })).toEqual(["Unbekannte Felder"]);
  });

  it("eigene Texte am Schema bleiben (Positivliste der Gruppenrechte)", () => {
    const [msg] = details(groupGrantsSchema, { grants: [{ functionId: null, actions: ["club:delete"] }] });
    expect(msg).toMatch(/„club:delete“ ist kein Recht/);
    expect(details(z.string().refine(() => false, "Eigener Text"), "x")).toEqual(["Eigener Text"]);
  });
});

// Regression: ISSUE-001/002/004 — Zod 4 ließ Objekt-Prüfungen mit ungültigen Zeiten laufen (500) und meldete fehlende Auswahlfelder als „Ungültige Auswahl“
// Found by /qa on 2026-12-20
// Report: openhockey/qa-20-12-v081/QA-v0.8.1.md (Projektdateien)
describe("QA v0.8.1: Zod 4 wie vorher", () => {
  it("Termin mit Zeit ohne Zeitzone ist ein Eingabefehler, kein Absturz (ISSUE-001)", () => {
    const body = { type: "training", startsAt: "2027-01-10T10:00:00", endsAt: "2027-01-10T11:00:00", location: "Halle" };
    expect(details(createEventSchema, body)).toEqual(["startsAt: Ungültiges Format", "endsAt: Ungültiges Format"]);
  });

  it("Zeit mit Zeitzone wie in v0.8.0: Sekunden optional, Versatz auch ohne Doppelpunkt (ISSUE-004)", () => {
    const ev = (startsAt: string, endsAt: string) => createEventSchema.safeParse({ type: "training", startsAt, endsAt, location: "Halle" });
    expect(ev("2027-01-10T18:00+01:00", "2027-01-10T19:30+01:00").success).toBe(true);
    expect(ev("2027-01-10T17:00Z", "2027-01-10T18:00:00.000Z").success).toBe(true);
    expect(ev("2027-01-10T18:00+0100", "2027-01-10T19:00+0100").success).toBe(true);
    const parsed = createEventSchema.parse({ type: "training", startsAt: "2027-01-10T18:00+01:00", endsAt: "2027-01-10T19:00+01:00", location: "Halle" });
    expect(parsed.startsAt.toISOString()).toBe("2027-01-10T17:00:00.000Z");
    expect(gameSchema.safeParse({ opponent: "Gegner", startsAt: "2027-01-10T18:00+01:00" }).success).toBe(true);
    // Weiter abgelehnt: ohne Zeitzone, unmögliche Tage und Uhrzeiten.
    for (const bad of ["2027-01-10T18:00", "2027-02-30T18:00Z", "2027-01-10T24:00Z", "2027-01-10T18:00:00+01"]) expect(ev(bad, "2027-01-10T19:00Z").success, bad).toBe(false);
  });

  it("fehlendes Auswahlfeld heißt „Pflichtfeld fehlt“ (ISSUE-002)", () => {
    expect(details(z.object({ status: rsvpStatusSchema }), {})).toEqual(["status: Pflichtfeld fehlt"]);
    expect(details(z.object({ status: rsvpStatusSchema }), { status: "vielleicht" })).toEqual(["status: Ungültige Auswahl"]);
    expect(details(z.object({ ok: z.literal(true) }), {})).toEqual(["ok: Pflichtfeld fehlt"]);
  });
});

describe("0.9.0 Teil A: zurückgestellte Meldungen aus /qa v0.8.1", () => {
  it("falsches Datumsformat meldet nur einen Text", async () => {
    const { seasonSchema } = await import("@openhockey/shared");
    const d = details(seasonSchema, { name: "2027/28", startDate: "01.08.2027", endDate: "2028-07-31" });
    expect(d).toEqual(["startDate: Datum als JJJJ-MM-TT"]);
  });
  it("Einzelwert aus dem Pfad nennt den Feldnamen", () => {
    let d: string[] = [];
    try { parse(z.coerce.number().int().min(1), "0", "attempt"); } catch (e) { d = (e as { response: { details: string[] } }).response.details; }
    expect(d).toEqual(["attempt: Mindestens 1"]);
  });
});
