import { describe, expect, it } from "vitest";
import { ageGroup, anniversariesIn, figuresOn, flowOf, hideSmallGroup, stockReport, reportExportSchema, reportSettingsSchema, type FigurePerson } from "./member-figures";

const person = (id: string, over: Partial<FigurePerson> = {}): FigurePerson => ({ id, name: id, birthDate: "2000-06-15", gender: "f", memberships: [{ typeId: "aktiv", from: "2020-01-01", to: null }], areas: [], ...over });
const span = (from: string, to: string | null = null, typeId = "aktiv") => ({ typeId, from, to });

describe("Zahlen zum Stichtag", () => {
  it("Altersgruppen nach dem Alter am Stichtag, nicht nach dem Jahrgang", () => {
    expect([["2020-01-01", "2026-12-31"], ["2020-01-01", "2027-01-01"], ["2008-01-02", "2027-01-01"], ["2008-01-01", "2027-01-01"], ["1966-01-01", "2027-01-01"]].map(([b, on]) => ageGroup(b!, on!)))
      .toEqual(["0-6", "7-14", "15-18", "19-26", "61+"]);
  });
  it("Eintritts- und Austrittstag zählen mit; mehrere Abteilungen zählen je einmal, auch nach einem Wechsel", () => {
    const p = person("a", { memberships: [span("2026-03-01", "2026-03-31")], areas: [{ areaId: "eis", from: "2026-03-01", to: null }, { areaId: "eis", from: "2026-03-05", to: null }, { areaId: "inline", from: "2026-03-10", to: null }] });
    expect(["2026-02-28", "2026-03-01", "2026-03-31", "2026-04-01"].map((d) => figuresOn([p], d).total)).toEqual([0, 1, 1, 0]);
    expect(figuresOn([p], "2026-03-20").area).toEqual({ eis: 1, inline: 1 });
    expect(figuresOn([person("b", { birthDate: null, gender: null })], "2026-01-01")).toEqual({ total: 1, age: { none: 1 }, gender: { none: 1 }, type: { aktiv: 1 }, area: { none: 1 } });
  });
  it("Artwechsel ohne Lücke ist kein Ein- oder Austritt, eine Lücke schon; 9999-12-31 ist kein Austritt", () => {
    const change = person("a", { memberships: [span("2020-01-01", "2026-06-30"), span("2026-07-01", null, "passiv")] });
    const gap = person("b", { memberships: [span("2020-01-01", "2026-03-31"), span("2026-09-01")] });
    const atEnd = person("c", { memberships: [span("2026-01-01", "2026-12-31")] });
    expect(flowOf([change, gap, atEnd, person("d", { memberships: [span("2026-02-01", "9999-12-31")] })], 2026)).toEqual({ joined: 3, left: 2 });
  });
});

describe("kleine Werte verdecken", () => {
  it("verdeckt weitere Werte, bis sich keiner mehr ausrechnen lässt", () => {
    expect(hideSmallGroup({ m: 12, f: 6 })).toEqual({ m: 12, f: 6 });
    expect(hideSmallGroup({ m: 12, f: 6, d: 2 })).toEqual({ m: 12, f: null, d: null });
    expect(hideSmallGroup({ a: 1, b: 1, c: 4, d: 9 })).toEqual({ a: null, b: null, c: null, d: 9 });
    expect(hideSmallGroup({ a: 2, b: 2, c: 4 })).toEqual({ a: null, b: null, c: 4 });
    expect(hideSmallGroup({ a: 2, b: 2 })).toEqual({ a: null, b: null });
    for (const of of <Record<string, number>[]>[{ a: 1 }, { a: 1, b: 2 }, { a: 1, b: 1, c: 1, d: 1, e: 1 }]) expect(hideSmallGroup(of)).toEqual({});
    expect(hideSmallGroup({})).toEqual({});
  });
});

describe("Geburtstage und Jubiläen", () => {
  it("nur Erwachsene, nur wer am Tag Mitglied ist, 29. Februar am 1. März", () => {
    const people = [person("zehn", { birthDate: "2017-05-01" }), person("achtzehn", { birthDate: "2009-05-01" }), person("schalt", { birthDate: "1957-02-28" }), person("schalttag", { birthDate: "1952-02-29" }),
      person("weg", { birthDate: "1977-08-01", memberships: [span("2000-01-02", "2027-07-31")] }), person("krumm", { birthDate: "1982-01-01" })];
    expect(anniversariesIn(people, 2027).birthdays.map((x) => [x.id, x.on, x.years])).toEqual([["schalt", "2027-02-28", 70], ["schalttag", "2027-03-01", 75], ["achtzehn", "2027-05-01", 18]]);
  });
  it("Jubiläum ab dem ersten Eintritt, Unterbrechung steht dabei, ein Artwechsel nicht", () => {
    const people = [person("treu", { memberships: [span("2002-04-01", "2010-12-31"), span("2011-01-01", null, "passiv")] }), person("zurueck", { memberships: [span("2017-04-01", "2019-12-31"), span("2022-01-01")] })];
    expect(anniversariesIn(people, 2027).jubilees.map((x) => [x.id, x.years, x.gap])).toEqual([["treu", 25, false], ["zurueck", 10, true]]);
  });
});

describe("Bestandsmeldung", () => {
  it("A je Jahrgang einmal, B je Fachverband; zwei Abteilungen im selben Verband zählen einmal; Lücken werden genannt", () => {
    const area = (...ids: string[]) => ids.map((areaId) => ({ areaId, from: "2020-01-01", to: null }));
    const people = [person("a", { areas: area("eis", "inline") }), person("b", { gender: "m", areas: area("eis", "turnen") }), person("c", { gender: null, areas: area("fan") }), person("d", { birthDate: null, gender: "d", areas: area("eis") }), person("e", { birthDate: "1999-01-01", gender: "d", areas: area("eis"), memberships: [span("2020-01-01", "2026-12-31")] })];
    const { lines, gaps } = stockReport(people, "2027-01-01", new Map([["eis", "12"], ["inline", "12"], ["turnen", "3"]]));
    expect(lines).toEqual([{ kind: "A", code: "", year: 2000, m: 1, w: 1, d: 0, o: 1 }, { kind: "B", code: "3", year: 2000, m: 1, w: 0, d: 0, o: 0 }, { kind: "B", code: "12", year: 2000, m: 1, w: 1, d: 0, o: 0 }]);
    expect([gaps.birthDate, gaps.gender, gaps.federation].map((g) => g.map((x) => x.id))).toEqual([["d"], ["c"], ["c"]]);
  });
  it("prüft Stichtag und Nummern", () => {
    expect(reportExportSchema.safeParse({ on: "1999-12-31", format: "xml" }).success).toBe(false);
    expect(reportExportSchema.parse({ on: "2026-01-01", format: "csv" })).toEqual({ on: "2026-01-01", format: "csv", contact: "", checked: false });
    expect(reportSettingsSchema.safeParse({ associationNumber: "12<3", codes: [] }).success).toBe(false);
  });
});
