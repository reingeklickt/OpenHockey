import { describe, expect, it } from "vitest";
import { eventText } from "../app/spiele/events";

// /qa v0.7.0 ISSUE-002: Eltern sehen im Spielbericht die eigene Beteiligung. Die API liefert dann nur den eigenen Namen,
// bei einer Vorlage also ohne Torschützen; die Vorlage darf trotzdem nicht verschwinden.
const goal = (players: { playerId: string; role: string; name?: string }[]) => ({
  id: "e1", type: "goal", side: "for", period: 1, clockSec: null, seq: 1, strength: "even", emptyNet: false, shotKind: "regular",
  shotResult: null, penaltyKind: null, penaltyMinutes: null, coincidental: false, opponentNumber: null, tallyKey: null, source: "live",
  revision: 1, recordedAt: "2026-12-18T10:00:00.000Z", deleted: false, players,
}) as any;

describe("eventText: Tor mit Vorlage", () => {
  it("nennt Torschützen und Vorlage", () => {
    expect(eventText(goal([{ playerId: "f", role: "scorer", name: "Finn Beispiel" }, { playerId: "a", role: "assist1", name: "Anna Muster" }]), "EV Gegner").detail)
      .toBe("Finn Beispiel (Anna Muster)");
  });
  it("zeigt die eigene Vorlage auch ohne sichtbaren Torschützen", () => {
    expect(eventText(goal([{ playerId: "a", role: "assist1", name: "Anna Muster" }]), "EV Gegner").detail).toBe("Vorlage: Anna Muster");
  });
});
