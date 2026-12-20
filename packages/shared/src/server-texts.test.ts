import { describe, expect, it } from "vitest";
import { serverTextKeys, translateServerText } from "./server-texts";
import { SERVER_TEXTS_EN } from "./server-texts.en";

describe("translateServerText", () => {
  it("lässt Deutsch und Unbekanntes unverändert", () => {
    expect(translateServerText("Bitte Eingaben prüfen.", "de")).toBe("Bitte Eingaben prüfen.");
    expect(translateServerText("Gibt es nicht als Meldung", "en")).toBe("Gibt es nicht als Meldung");
  });
  it("übersetzt genaue Texte und Vorlagen mit Platzhaltern", () => {
    expect(translateServerText("Bitte Eingaben prüfen.", "en")).toBe(SERVER_TEXTS_EN["Bitte Eingaben prüfen."]);
    const t = translateServerText("Höchstens 200 Zeichen", "en");
    expect(t).toContain("200");
    expect(t).not.toMatch(/Höchstens|Zeichen/);
  });
  it("behält den Feldnamen der Details", () => {
    expect(translateServerText("name: Pflichtfeld fehlt", "en")).toBe(`name: ${SERVER_TEXTS_EN["Pflichtfeld fehlt"]}`);
    expect(translateServerText("players.0.birthDate: Ungültiges Datum", "en")).toBe(`players.0.birthDate: ${SERVER_TEXTS_EN["Ungültiges Datum"]}`);
  });
  it("hat in jeder Vorlage dieselben Platzhalter wie im Deutschen", () => {
    for (const k of serverTextKeys("en")) {
      const ph = (s: string) => (s.match(/\{\d\}/g) ?? []).sort().join();
      expect(ph(SERVER_TEXTS_EN[k]!), k).toBe(ph(k));
      expect(SERVER_TEXTS_EN[k]!.trim(), k).not.toBe("");
    }
  });
});
