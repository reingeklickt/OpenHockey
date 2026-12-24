import { describe, expect, it } from "vitest";
import { otherNames, ownName, redact } from "./video-text";

const anna = { firstName: "Anna", lastName: "Kern" };
const ben = { firstName: "Ben", lastName: "Müller" };

describe("Namen im Freitext der Videos", () => {
  it("entfernt Vor-, Nach- und vollen Namen als ganzes Wort, auch mit Genitiv-s und klein geschrieben", () => {
    const re = ownName(ben, [anna]);
    expect(redact("Ben Müller, Müller Ben, Bens Pass, ben zu spät, MÜLLER", re)).toBe("[entfernt], [entfernt], [entfernt] Pass, [entfernt] zu spät, [entfernt]");
    expect(redact("Benjamin am Nebenplatz, Müllerstraße", re)).toBe("Benjamin am Nebenplatz, Müllerstraße");
    expect(redact("Mu\u0308ller schießt", re)).toBe("[entfernt] schießt");
  });
  it("gemeinsamer Namensteil: nur der volle Name wird entfernt", () => {
    const re = ownName(ben, [{ firstName: "Ben", lastName: "Wolf" }]);
    expect(redact("Ben Müller passt zu Ben Wolf, Ben trifft, Müller jubelt", re)).toBe("[entfernt] passt zu Ben Wolf, Ben trifft, [entfernt] jubelt");
  });
  it("mehrteilige Namen: „der“ und „von“ bleiben stehen", () => {
    const re = ownName({ firstName: "Anna Lena", lastName: "von der Heide" }, []);
    expect(redact("Anna von der Heide in der Ecke, Heide von links", re)).toBe("[entfernt] in der Ecke, [entfernt] von links");
  });
  it("Auskunft: Namen anderer weg, der eigene bleibt", () => {
    const re = otherNames(anna, [ben, { firstName: "Anna", lastName: "Wolf" }]);
    expect(redact("Anna gewinnt, Ben verliert, Anna Wolf wartet", re)).toBe("Anna gewinnt, [entfernt] verliert, [entfernt] wartet");
    expect(redact("Anna", otherNames(anna, []))).toBe("Anna");
  });
});
