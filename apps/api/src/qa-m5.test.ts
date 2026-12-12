import { describe, expect, it } from "vitest";
import { buildMail } from "./notifications";

// /qa M5 (12.12.): Mails zu einem Termin verlinken den Termin selbst (wie die Push-Meldung), nicht nur die Startseite.
describe("Mail-Link zum Termin (QA M5, ISSUE-001)", () => {
  const to = { name: "Elternteil 1", email: "e1@example.org" };
  const base = { eventId: "8785a531-739c-4c34-8668-a8a434494d9a", teamName: "U11 A", type: "game" as const,
    startsAt: "2026-12-13T09:00:00.000Z", location: "Halle", timezone: "Europe/Berlin" };
  const club = "ccedc682-e53e-43e8-96e9-97e3238bf5e0";

  it("Erinnerung und Dienst-Hinweis: Link auf die Terminseite mit Verein", () => {
    for (const kind of ["reminder_rsvp", "reminder_helper", "helper_taken", "event_created"]) {
      const m = buildMail(kind, { ...base, children: ["Ben"], taskKind: "Zeitnahme", taskKinds: ["Zeitnahme"] }, to, "https://app.example.org", club);
      expect(m.text).toContain(`https://app.example.org/events/${base.eventId}?club=${club}`);
    }
  });

  it("Teamwechsel: Link auf die Startseite (der Termin gehört zum alten Team)", () => {
    const m = buildMail("player_transferred", { ...base, children: ["Ben"], fromTeamName: "U11 A", toTeamName: "U13" }, to, "https://app.example.org", club);
    expect(m.text).toContain("Zusagen und Details: https://app.example.org/\n");
    expect(m.text).not.toContain("/events/");
  });

  it("Fußzeile nennt den Bereich, den es in der App wirklich gibt", () => {
    const m = buildMail("reminder_rsvp", { ...base, children: ["Ben"] }, to, "https://app.example.org", club);
    expect(m.text).toContain("unter „Benachrichtigungen“");
  });
});
