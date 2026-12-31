import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { careerEntrySchema, careerFileSchema, parseCareer } from "./career";
import { ICE_HOCKEY_TEMPLATE, TEST_TEMPLATE } from "./metric-templates";

const doc = readFileSync(new URL("../../../docs/Karrieredatei.md", import.meta.url), "utf8");
const example = () => JSON.parse(/```json\n([\s\S]*?)```/.exec(doc)![1]!);

describe("Karrieredatei", () => {
  it("das Beispiel in docs/Karrieredatei.md ist gültig", () => {
    expect(careerFileSchema.parse(example())).toEqual(example());
  });
  it("docs/karrieredatei.schema.json passt zum Code (sonst: npx vitest run src/career.test.ts -u)", async () => {
    const schema = { title: "OpenHockey Karrieredatei, Version 1", ...z.toJSONSchema(careerFileSchema, { io: "input" }) };
    await expect(`${JSON.stringify(schema, null, 2)}\n`).toMatchFileSnapshot("../../../docs/karrieredatei.schema.json");
  });
  it("unbekannte Felder fallen weg, damit neuere Dateien lesbar bleiben", () => {
    const f = example();
    f.neu = 1; f.sections[0].neu = { a: 1 }; f.sections[0].tests[0].neu = "x";
    expect(careerFileSchema.parse(f)).toEqual(example());
  });
  it("lehnt fremdes Format, andere Version und Werte ohne Beschreibung ab", () => {
    const bad = (change: (f: ReturnType<typeof example>) => void) => { const f = example(); change(f); return careerFileSchema.safeParse(f).success; };
    expect(bad((f) => { f.format = "openhockey-testpaket"; })).toBe(false);
    expect(bad((f) => { f.version = 2; })).toBe(false);
    expect(bad((f) => { f.sections[0].tests[0].metric = "unbekannt"; })).toBe(false);
    expect(bad((f) => { f.sections[0].seasonStats[0].values.constructor = 1; })).toBe(false);
    expect(bad((f) => { f.sections[0].tests[0].attempts = []; })).toBe(false);
    expect(bad((f) => { f.sections[0].tests[0].attempts = [Infinity]; })).toBe(false);
    expect(bad((f) => { f.player.birthDate = "2013-02-30"; })).toBe(false);
    expect(bad((f) => { f.sections[0].honours = Array.from({ length: 101 }, () => ({ title: "x", enteredBy: "club" })); })).toBe(false);
    expect(bad((f) => { f.sections[0].club = "x".repeat(121); })).toBe(false);
  });
  it("ein __proto__ in den Werten verändert nichts", () => {
    const raw = JSON.stringify(example()).replace('"values":{', '"values":{"__proto__":{"admin":1},');
    const r = careerFileSchema.safeParse(JSON.parse(raw));
    if (r.success) expect(Object.getPrototypeOf(r.data.sections[0]!.seasonStats[0]!.values)).toBe(Object.prototype);
    expect(({} as { admin?: unknown }).admin).toBeUndefined();
  });
  /** Andere Programme und andere Vereine lesen diese Schlüssel. Neue dürfen dazukommen, ein vorhandener nie umbenannt oder umgedeutet werden. */
  it("Schlüssel der Vorlage sind öffentlich: keiner verschwindet, keine Einheit ändert sich", () => {
    const now = new Map([...ICE_HOCKEY_TEMPLATE, ...TEST_TEMPLATE].map((m) => [m.key, m.unit ?? null]));
    const known = /<!-- schluessel -->\n([\s\S]*?)<!-- \/schluessel -->/.exec(doc)![1]!;
    const listed = [...known.matchAll(/`([a-z0-9_]+)`(?:\s\(([^)]+)\))?/g)].map((m) => [m[1]!, m[2] ?? null] as const);
    expect(listed.length).toBeGreaterThan(50);
    for (const [key, unit] of listed) expect([key, now.get(key)]).toEqual([key, unit]);
    for (const key of now.keys()) if (!key.startsWith("t_")) expect(listed.map((l) => l[0]), `${key} fehlt in docs/Karrieredatei.md`).toContain(key);
  });
});

describe("Datei prüfen", () => {
  const check = (change: (f: ReturnType<typeof example>) => void) => { const f = example(); change(f); return parseCareer(f, "2027-07-01"); };
  it("nimmt das Beispiel an", () => { expect(check(() => {})).toEqual({ ok: true, file: example() }); });
  it("sagt bei Auskunft, fremder Datei und neuerer Version, woran es liegt", () => {
    expect(parseCareer({ exportedAt: "x", player: {} }, "2027-07-01")).toMatchObject({ message: "Das ist die Datenauskunft. Bitte die Karrieredatei wählen." });
    for (const x of [null, "x", [], {}, { format: "openhockey-testpaket", player: {}, exportedAt: "x" }]) expect(parseCareer(x, "2027-07-01")).toMatchObject({ message: "Das ist keine Karrieredatei." });
    expect(check((f) => { f.version = 2; f.sections = "neu"; })).toMatchObject({ message: "Diese Datei braucht eine neuere Version von OpenHockey." });
    expect(check((f) => { f.version = "1"; })).toMatchObject({ message: "Die Karrieredatei ist beschädigt oder wurde verändert." });
  });
  it("Daten nur zwischen Geburt und heute, mit einem Tag Spielraum", () => {
    const at = (r: ReturnType<typeof check>) => (r.ok ? [] : r.details.map((d) => d.split(":")[0]));
    expect(at(check((f) => { f.sections[0].tests[0].heldOn = "2027-07-02"; }))).toEqual([]);
    expect(at(check((f) => { f.sections[0].tests[0].heldOn = "2027-07-03"; }))).toEqual(["sections.0.tests.0.heldOn"]);
    expect(at(check((f) => { f.sections[0].stations[0].from = "2013-03-13"; }))).toEqual(["sections.0.stations.0.from"]);
    expect(at(check((f) => { f.sections[0].stations[0].to = "2026-07-31"; }))).toEqual(["sections.0.stations.0.to"]);
    expect(at(check((f) => { f.sections[0].updatedAt = "2099-01-01T00:00:00.000Z"; }))).toEqual(["sections.0.updatedAt"]);
    expect(at(check((f) => { f.player.birthDate = "1800-01-01"; }))).toEqual(["player.birthDate"]);
  });
  it("Zahlen, die beim Mitteln überlaufen, fallen heraus", () => {
    expect(check((f) => { f.sections[0].tests[0].attempts = [1.7e308, 1.7e308]; }).ok).toBe(false);
    expect(check((f) => { f.sections[0].seasonStats[0].values.goals = 1e10; }).ok).toBe(false);
  });
  it("doppelte Abschnitte und Zeichen, die sich nicht speichern lassen", () => {
    expect(check((f) => { f.sections.push(f.sections[0]); }).ok).toBe(false);
    for (const bad of ["a\0b", "a\ud800b"]) {
      expect(check((f) => { f.sections[0].club = bad; }).ok).toBe(false);
      expect(check((f) => { f.sections[0].metrics.goals.unit = bad; }).ok).toBe(false);
    }
    expect(check((f) => { f.sections[0].club = "EC 🏒"; }).ok).toBe(true);
  });
});

describe("Einträge von Hand", () => {
  it("Station braucht einen Verein, Erfolg einen Titel; leere Angaben entfallen", () => {
    expect(careerEntrySchema.parse({ kind: "station", clubName: " EC Beispiel ", team: "", season: " " })).toEqual({ kind: "station", clubName: "EC Beispiel" });
    expect(careerEntrySchema.parse({ kind: "honour", title: "Meister" })).toEqual({ kind: "honour", title: "Meister" });
    expect(careerEntrySchema.safeParse({ kind: "station" }).success).toBe(false);
    expect(careerEntrySchema.safeParse({ kind: "honour", clubName: "EC Beispiel" }).success).toBe(false);
    expect(careerEntrySchema.safeParse({ kind: "honour", title: "x", enteredBy: "club" }).success).toBe(false);
  });
});
