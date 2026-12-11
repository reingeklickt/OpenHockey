import { describe, expect, it } from "vitest";
import { IMPORT_MAX_ROWS, parseDay, parsePlayerCsv } from "./csv-import";

const TODAY = "2026-12-11";

describe("CSV-Import: Datei lesen", () => {
  it("Semikolon (deutsches Excel), BOM und Umlaute", () => {
    const r = parsePlayerCsv("﻿Vorname;Nachname;Geburtsdatum;Team;Eltern-E-Mail-1\nJürgen;Öztürk;03.04.2016;U11 A;Mama@Example.org\n", TODAY);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ line: 2, firstName: "Jürgen", lastName: "Öztürk", birthDate: "2016-04-03", team: "U11 A", parents: [{ email: "mama@example.org", name: "Eltern von Jürgen" }] }]);
  });

  it("Komma, Anführungszeichen mit Zeilenumbruch und ISO-Datum", () => {
    const r = parsePlayerCsv('vorname,nachname,geburtsdatum,team\n"Anna\nMarie",Muster,2015-12-31,\n', TODAY);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ firstName: "Anna\nMarie", birthDate: "2015-12-31", team: "" });
  });

  it("Formel-Zellen werden abgelehnt (CSV-Injection)", () => {
    for (const bad of ["=HYPERLINK(\"x\")", "+49", "-1", "@SUM(A1)"]) {
      const r = parsePlayerCsv(`vorname;nachname;geburtsdatum\n${bad};X;01.01.2016`, TODAY);
      expect(r.errors[0]).toMatchObject({ line: 2, message: expect.stringContaining("nicht erlaubt") });
    }
  });

  it("Fehler mit Zeilennummer: Datum, E-Mail, Duplikat, fehlende Spalten", () => {
    const r = parsePlayerCsv("vorname;nachname;geburtsdatum;eltern_email_1\nA;B;31.02.2016;\nC;D;01.01.2016;keine-mail\nE;F;01.01.2016;\ne;f;01.01.2016;\nG;H;01.01.2099;", TODAY);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 5, 6]);
    expect(r.rows.map((x) => x.firstName)).toEqual(["E"]);
    expect(parsePlayerCsv("name;geburtsdatum\nA;01.01.2016", TODAY).errors[0]!.message).toMatch(/Kopfzeile/);
  });

  it("Zeilen- und Größengrenze", () => {
    const many = "vorname;nachname;geburtsdatum\n" + Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `A${i};B;01.01.2016`).join("\n");
    expect(parsePlayerCsv(many, TODAY).errors[0]!.message).toMatch(/Höchstens 500/);
    expect(parsePlayerCsv("x".repeat(1024 * 1024 + 1), TODAY).errors[0]!.message).toMatch(/1 MB/);
  });

  it("kaputte Umlaute (falsche Kodierung) fallen auf", () => {
    expect(parsePlayerCsv("vorname;nachname;geburtsdatum\nJ�rgen;X;01.01.2016", TODAY).errors[0]!.message).toMatch(/UTF-8/);
  });

  it("Datumsformate", () => {
    expect(parseDay("1.2.2016")).toBe("2016-02-01");
    expect(parseDay("29.02.2016")).toBe("2016-02-29");
    expect(parseDay("29.02.2015")).toBeNull();
    expect(parseDay("2016/01/01")).toBeNull();
  });
});
