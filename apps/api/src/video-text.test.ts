import { describe, expect, it } from "vitest";
import { clubNames, redact } from "./video-text";

const n = (firstName: string, lastName: string) => ({ firstName, lastName });
const erase = (text: string, player: ReturnType<typeof n>, ...others: ReturnType<typeof n>[]) => redact(text, clubNames(player, others), "own");
const exportFor = (text: string, player: ReturnType<typeof n>, ...others: ReturnType<typeof n>[]) => redact(text, clubNames(player, others), "other");
const anna = n("Anna", "Kern"), ben = n("Ben", "Müller");

describe("Namen im Freitext der Videos", () => {
  it("entfernt Vor-, Nach- und vollen Namen als ganzes Wort, auch mit Genitiv-s", () => {
    expect(erase("Ben Müller, Müller Ben, Bens Pass, ben müller, MÜLLER", ben, anna)).toBe("[entfernt], [entfernt], [entfernt] Pass, [entfernt], [entfernt]");
    expect(erase("Benjamin am Nebenplatz, Müllerstraße", ben, anna)).toBe("Benjamin am Nebenplatz, Müllerstraße");
    expect(erase("Mu\u0308ller schießt", ben)).toBe("[entfernt] schießt");
  });
  it("gewöhnliche Wörter bleiben stehen (klein geschrieben, „er“, „von der“)", () => {
    expect(erase("Hier muss er früher passen. Er wartet.", n("Can", "Er"))).toBe("Hier muss er früher passen. Er wartet.");
    expect(erase("Can Er wartet", n("Can", "Er"))).toBe("[entfernt] wartet");
    expect(erase("zu lang gewartet, Lang trifft", n("Tim", "Lang"))).toBe("zu lang gewartet, [entfernt] trifft");
    expect(erase("Anna von der Heide in der Ecke, Heide von links", n("Anna Lena", "von der Heide"))).toBe("[entfernt] in der Ecke, [entfernt] von links");
  });
  it("Teile eines Doppelnamens werden erkannt", () => {
    expect(erase("Anna steht falsch, Meyer verliert, Lena trifft", n("Anna-Lena", "Meyer-Schmidt"))).toBe("[entfernt] steht falsch, [entfernt] verliert, [entfernt] trifft");
  });
  it("Namen anderer Spieler bleiben ganz", () => {
    expect(erase("Ben Müller passt zu Ben Wolf, Ben trifft, Müller jubelt", ben, n("Ben", "Wolf"))).toBe("[entfernt] passt zu Ben Wolf, Ben trifft, [entfernt] jubelt");
    expect(erase("Anna Peters trifft, Peters jubelt, Peter wartet", n("Peter", "Müller"), n("Anna", "Peters"))).toBe("Anna Peters trifft, Peters jubelt, [entfernt] wartet");
    expect(erase("Ben-Luca trifft", ben, n("Ben-Luca", "Wolf"))).toBe("Ben-Luca trifft");
    expect(erase("Anna Lena Wolf trifft", n("Lena", "Kern"), n("Anna Lena", "Wolf"))).toBe("Anna Lena Wolf trifft");
    expect(erase("Müller, Ben Wolf", ben, n("Ben", "Wolf"))).toBe("[entfernt], Ben Wolf");
    expect(erase("Ben Müller trifft", ben, ben)).toBe("Ben Müller trifft"); // gleicher voller Name: nicht zuzuordnen
  });
  it("Auskunft: Namen anderer weg, der eigene bleibt", () => {
    expect(exportFor("Anna gewinnt, Ben verliert, Anna Wolf wartet", anna, ben, n("Anna", "Wolf"))).toBe("Anna gewinnt, [entfernt] verliert, [entfernt] wartet");
    expect(exportFor("Anna Peters und Peter", n("Anna", "Peters"), n("Peter", "Müller"))).toBe("Anna Peters und [entfernt]");
    expect(exportFor("Anna", anna)).toBe("Anna");
  });
  it("Auskunft: Namen anderer auch klein geschrieben und mit zwei Buchstaben", () => {
    const carla = n("Carla", "Test"), others = [n("Ben", "Beispiel"), n("David", "Müller"), n("Jo", "von der Heide")];
    expect(exportFor("Carla gut, ben verliert den Puck", carla, ...others)).toBe("Carla gut, [entfernt] verliert den Puck");
    expect(exportFor("carla gut, david müller zu lang", carla, ...others)).toBe("carla gut, [entfernt] zu lang");
    expect(exportFor("Carla frei, Jo passt nicht, david auch von der Ecke", carla, ...others)).toBe("Carla frei, [entfernt] passt nicht, [entfernt] auch von der Ecke");
    // Der eigene kurze Name bleibt, auch wenn ein anderer ihn trägt.
    expect(exportFor("Jo trifft", n("Jo", "Kern"), ...others)).toBe("Jo trifft");
  });
});
