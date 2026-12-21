import { describe, expect, it } from "vitest";
import { byName, byPersonName, compareNames } from "./sort";

describe("Sortierung (QA 21.12.)", () => {
  it("Teams mit Zahlen natürlich, Umlaute deutsch", () => {
    const names = ["U20", "U9", "U11", "Mädchen", "Laufschule", "Herren 2", "Herren 10", "Herren 1"];
    expect(byName(names.map((name) => ({ name }))).map((t) => t.name))
      .toEqual(["Herren 1", "Herren 2", "Herren 10", "Laufschule", "Mädchen", "U9", "U11", "U20"]);
    expect(compareNames("Öhler", "Ober")).toBeGreaterThan(0);
  });

  it("Personen nach Nachname, dann Vorname", () => {
    const people = [{ firstName: "Lina", lastName: "Otto" }, { firstName: "Anna", lastName: "Pohl" }, { firstName: "Emil", lastName: "Lindner" }, { firstName: "Ben", lastName: "Otto" }];
    expect(byPersonName(people).map((p) => `${p.firstName} ${p.lastName}`)).toEqual(["Emil Lindner", "Ben Otto", "Lina Otto", "Anna Pohl"]);
  });
});
