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

describe("Katalogtexte aus der API (Rechte, Rollen, Module, Gruppenvorlagen)", () => {
  it("haben alle einen englischen Eintrag", async () => {
    const { ACTION_LABELS, MODULES, ROLE_PERMISSIONS, GROUP_TEMPLATES, permissionOverview } = await import("./index");
    const all = new Set<string>();
    Object.values(ACTION_LABELS).forEach((x) => all.add(x));
    Object.values(MODULES).forEach((m) => { all.add(m.name); all.add(m.description); });
    Object.values(ROLE_PERMISSIONS).forEach((r) => { all.add(r.label); all.add(r.description); });
    GROUP_TEMPLATES.forEach((g) => { all.add(g.label); all.add(g.description); });
    permissionOverview(16).rules.forEach((r) => { all.add(r.label); all.add(r.description); });
    const SAME = new Set(["Admin", "Scouting", "Wellness", "Video"]); // heißen auf Englisch gleich
    const missing = [...all].filter((x) => !SAME.has(x) && translateServerText(x, "en") === x);
    expect(missing).toEqual([]);
  });
});
