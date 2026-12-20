import { describe, expect, it } from "vitest";
import { buildFeed } from "./calendar-feed";
import { MAIL_TEXTS, MAIL_TEXTS_EN, renderMail, type MailKind, type MailPayload } from "./mail-texts";
import { buildMail } from "./notifications";
import { buildPush } from "./push";

/** v0.9.0 Teil C: Mail, Push und Kalender in der Konto-Sprache des Empfängers. Deutsch bleibt Standard. */
const base: MailPayload = {
  eventId: "e1", teamName: "U11", type: "game", startsAt: "2026-12-20T15:00:00.000Z", location: "Halle 2", timezone: "Europe/Berlin",
  children: ["Ben"], taskKinds: ["Kasse"], taskKind: "Kasse", open: [{ kind: "Kasse", open: 1 }], title: "Info", body: "Text", from: "Dein Verein",
  targetLabel: "ganzer Verein", fromTeamName: "U11", toTeamName: "U13", freed: { rsvps: 1, helpers: 0, rides: 0 },
};
const GERMAN = /\b(und|nicht|für|Termin|Spiel|Wann|Ort|Bitte|Dein|dein|ist|wurde|Hallo|abbestellen)\b|[äöüß]/;

describe("Mails auf Englisch", () => {
  it("hat für jede Art einen englischen Text", () => {
    expect(Object.keys(MAIL_TEXTS_EN).sort()).toEqual(Object.keys(MAIL_TEXTS).sort());
  });
  for (const kind of Object.keys(MAIL_TEXTS) as MailKind[]) {
    it(kind, () => {
      const m = buildMail(kind, { ...base, count: kind === "event_created" ? 2 : undefined }, { name: "Anna", email: "a@x.test", locale: "en" }, "https://app.test", "c1");
      expect(m.text.startsWith("Hello Anna,")).toBe(true);
      expect(`${m.subject}\n${m.text}`, `${m.subject}\n${m.text}`).not.toMatch(GERMAN);
    });
  }
  it("ohne oder mit deutscher Sprache bleibt alles wie bisher", () => {
    const de = buildMail("event_cancelled", base, { name: "Anna", email: "a@x.test" }, "https://app.test");
    expect(de.text).toContain("Hallo Anna,");
    expect(de.subject).toContain("Abgesagt: Spiel U11");
    expect(renderMail("event_cancelled", base, "https://app.test", "en").subject).toMatch(/^Cancelled: Game U11, /);
  });
});

describe("Push und Kalender auf Englisch", () => {
  it("Push nennt Art und Ziel in der Sprache des Kontos", () => {
    expect(buildPush("event_updated", base, "c1", "en").title).toBe("Event changed");
    expect(buildPush("announcement", base, "c1", "en").body).toBe("To whole club, details in the app");
    expect(buildPush("announcement", base, "c1").body).toBe("An ganzer Verein, Details in der App");
  });
  it("Kalender-Abo beschriftet in der Sprache des Abo-Kontos", () => {
    const ev = { id: "e1", type: "training", status: "cancelled", startsAt: new Date(), endsAt: new Date(Date.now() + 3600_000), location: "Halle", note: null, updatedAt: new Date(), teamName: "U11" };
    const en = buildFeed([ev], { id: "c1", name: "Club" }, "https://app.test", "en");
    expect(en).toContain("SUMMARY:Cancelled: Practice U11");
    expect(buildFeed([ev], { id: "c1", name: "Club" }, "https://app.test")).toContain("SUMMARY:Abgesagt: Training U11");
  });
});
