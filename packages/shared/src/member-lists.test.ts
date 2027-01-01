import { describe, expect, it } from "vitest";
import { ADDRESS_EXPORT_FIELDS, ADDRESS_EXPORT_HEADERS, entryListSchema, findDuplicates, mergeRanges, mergeSchema, type DuplicateCandidate } from "./member-lists";

const r = (key: string, from: string, to: string | null = null) => ({ key, from, to });
describe("Zeiträume zusammenführen", () => {
  it("ohne Überschneidung bleiben beide, der behaltene gilt bei Überschneidung, Lücken bleiben Lücken", () => {
    expect(mergeRanges([r("a", "2020-01-01")], [r("b", "2010-01-01", "2015-12-31")], true)).toEqual([r("b", "2010-01-01", "2015-12-31"), r("a", "2020-01-01")]);
    expect(mergeRanges([r("a", "2020-01-01", "2020-12-31")], [r("b", "2019-07-01", "2021-06-30")], true)).toEqual([r("b", "2019-07-01", "2019-12-31"), r("a", "2020-01-01", "2020-12-31"), r("b", "2021-01-01", "2021-06-30")]);
  });
  it("gleiche Art ohne Lücke wird ein Zeitraum, auch wenn einer weiterläuft", () => {
    expect(mergeRanges([r("a", "2020-01-01")], [r("a", "2018-01-01")], true)).toEqual([r("a", "2018-01-01")]);
    expect(mergeRanges([r("a", "2018-01-01", "2019-12-31")], [r("a", "2019-01-01")], true)).toEqual([r("a", "2018-01-01")]);
  });
  it("Abteilungen überschneiden sich nur mit derselben", () => {
    expect(mergeRanges([r("a", "2020-01-01")], [r("b", "2018-01-01")], false)).toEqual([r("b", "2018-01-01"), r("a", "2020-01-01")]);
  });
});

describe("Doppelte Einträge", () => {
  const p = (id: string, firstName: string, lastName: string, birthDate: string | null, email: string | null = null): DuplicateCandidate => ({ id, kind: "person", firstName, lastName, orgName: null, birthDate, email });
  it("gleicher Name ohne Widerspruch beim Geburtsdatum, Umlaute egal", () => {
    expect(findDuplicates([p("1", "Jörg", "Groß", "1980-01-01"), p("2", "Joerg", "Gross", null), p("3", "Jörg", "Groß", "1999-01-01")])).toEqual([["1", "2"], ["2", "3"]]);
  });
  it("gleiche E-Mail: ähnlicher Vorname ja, Geschwister und Eltern nein", () => {
    const mail = "familie@beispiel.test";
    expect(findDuplicates([p("1", "Alex", "Muster", null, mail), p("2", "Alexander", "Beispiel", "1980-01-01", mail), p("3", "Anna", "Muster", "2012-01-01", mail), p("4", "Annika", "Muster", "2014-01-01", mail)])).toEqual([["1", "2"]]);
  });
  it("Organisation und Person bilden kein Paar", () => {
    expect(findDuplicates([{ ...p("1", "", "", null), kind: "organization", firstName: null, lastName: null, orgName: "Eisbau" }, p("2", "Eisbau", "", null)])).toEqual([]);
  });
});

describe("Schemas", () => {
  it("jede Spalte hat eine Überschrift in beiden Sprachen", () => {
    for (const l of ["de", "en"] as const) expect(new Set(ADDRESS_EXPORT_FIELDS.map((f) => ADDRESS_EXPORT_HEADERS[l][f])).size).toBe(ADDRESS_EXPORT_FIELDS.length);
  });
  it("gespeicherte Listen nehmen keinen Suchtext (meist ein Name); Zusammenführen braucht zwei Einträge", () => {
    expect(entryListSchema.safeParse({ name: "Aktive", filter: { status: "members" }, fields: ["last_name"] }).success).toBe(true);
    expect(entryListSchema.safeParse({ name: "Aktive", filter: { status: "members", q: "Mia" }, fields: ["last_name"] }).success).toBe(false);
    const id = "11111111-1111-4111-8111-111111111111";
    expect(mergeSchema.safeParse({ keepId: id, dropId: id }).success).toBe(false);
  });
});
