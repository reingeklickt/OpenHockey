import { describe, expect, it } from "vitest";
import { parseFixtureCsv } from "./adapters/game-data";
import { parseFitnessCsv } from "./adapters/fitness";
import { csvCell, IMPORT_MAX_ROWS, parseDay, parseDecimal, parsePlayerCsv, parseTestCsv } from "./csv-import";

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

describe("M16 Teil B: Testwerte-CSV", () => {
  const tests = [{ key: "test_sprint_30", attempts: 2 }, { key: "test_broad_jump", attempts: 1 }];
  const head = "spieler_id;nummer;vorname;nachname;test_sprint_30_1;test_sprint_30_2;test_broad_jump_1;unbekannt";
  it("Dezimalkomma und -punkt, leere Zellen, unbekannte Spalten", () => {
    expect(parseDecimal("4,85")).toBe(4.85);
    expect(parseDecimal("4.85")).toBe(4.85);
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("4,8,5")).toBeNaN();
    const r = parseTestCsv(`${head}\n;7;Anna;M;4,85;;150;x\n;8;Ben;B;;;;`, tests);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ line: 2, playerId: null, number: 7, name: "Anna M", values: [{ key: "test_sprint_30", attempt: 1, value: 4.85 }, { key: "test_broad_jump", attempt: 1, value: 150 }] }]);
  });
  it("Fehler je Zeile: keine Zahl, Formel, ungültige ID, fehlende Zuordnung, falsche Kopfzeile", () => {
    const r = parseTestCsv(`${head}\n;7;A;;abc;;;\n;7;=1+1;;4;;;\nkaputt;;;;4;;;\n;;A;;4;;;`, tests);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4, 5]);
    expect(parseTestCsv("vorname;nachname\nA;B", tests).errors[0]!.line).toBe(1);
    expect(parseTestCsv("nummer;foo\n1;2", tests).errors[0]!.message).toMatch(/Keine Spalte/);
  });
  it("csvCell entschärft Formeln und quotet", () => {
    expect(csvCell("=SUMME(A1)")).toBe("'=SUMME(A1)");
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell("x,=1")).toBe('"x,=1"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(7)).toBe("7");
  });
});

/** QA 26.12. (#263, #264): Endzeit nach Mitternacht am Tag der Zeitumstellung, Einträge ohne Spalte fielen still weg. */
describe("Alle CSV-Dateien: Einträge neben der Kopfzeile", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const read: Record<string, (extra: string) => { errors: { line: number; message: string }[] }> = {
    Spieler: (x) => parsePlayerCsv(`vorname;nachname;geburtsdatum\nMia;Muster;03.04.2016${x}`, TODAY),
    Testwerte: (x) => parseTestCsv(`spieler_id;nummer;sprint_1\n${id};7;5,1${x}`, [{ key: "sprint", attempts: 1 }]),
    Spielplan: (x) => parseFixtureCsv(`datum;uhrzeit;gegner\n05.10.2026;18:00;Gast${x}`, "Europe/Berlin"),
    Fitness: (x) => parseFitnessCsv(`datum;minuten;id\n18.12.2026;60;a1${x}`, new Set(["wellness", "load"])),
  };
  for (const [name, parse] of Object.entries(read)) {
    it(`${name}: ein Eintrag zu viel ist ein Fehler mit Zeile, leere Zellen am Ende nicht`, () => {
      expect(parse(";;").errors).toEqual([]);
      expect(parse(";;verloren").errors).toEqual([{ line: 2, message: "Mehr Einträge als Spalten in der Kopfzeile (3). Text mit Trennzeichen bitte in Anführungszeichen setzen." }]);
    });
  }
});

describe("Spielplan: Ende nach Mitternacht", () => {
  it.each([["28.03.2026", "2026-03-29T02:00:00.000Z"], ["24.10.2026", "2026-10-25T03:00:00.000Z"], ["27.11.2026", "2026-11-28T03:00:00.000Z"]])("%s bis 04:00 Uhr am nächsten Tag", (day, end) => {
    const r = parseFixtureCsv(`datum;uhrzeit;gegner;ende\n${day};23:30;Gast;04:00`, "Europe/Berlin");
    expect(r.fixtures[0]!.endsAt.toISOString()).toBe(end);
  });
});

/** /qa 31.12.: Leere Zeilen verschoben die genannte Zeile, und ein Vertipper im Jahr legte Spiele für 2099 an. */
describe("Alle CSV-Dateien: Zeilennummern wie in der Datei", () => {
  const read: Record<string, (csv: string) => { errors: { line: number }[] }> = {
    Spieler: (x) => parsePlayerCsv(`vorname;nachname;geburtsdatum\n${x};\n`, TODAY),
    Testwerte: (x) => parseTestCsv(`nummer;sprint_1;x\n${x}\n`, [{ key: "sprint", attempts: 1 }]),
    Spielplan: (x) => parseFixtureCsv(`datum;uhrzeit;gegner\n${x}\n`, "Europe/Berlin"),
    Fitness: (x) => parseFitnessCsv(`datum;minuten;id\n${x}\n`, new Set(["wellness", "load"])),
  };
  it.each(Object.entries(read))("%s: leere Zeilen zählen mit, melden aber nichts", (_, parse) => {
    expect(parse("\n;;\n=A();b;c").errors.map((e) => e.line)).toEqual([4]);
  });
  it("Dezimalkomma und leere Zeilen: Trennzeichen bleibt `;`", () => {
    const r = parseFitnessCsv("datum;schlaf_stunden\n\n18.12.2026;7,5\n19.12.2026;8,5\n\n", new Set(["wellness", "load"]));
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
  });
  it("leere Zeilen vor der Kopfzeile", () => {
    const r = parseFixtureCsv("\n;;\ndatum;uhrzeit;gegner\n05.10.2026;18:00;Gast\n05.10.2026;99:00;Gast 2", "Europe/Berlin");
    expect(r.fixtures.map((f) => f.line)).toEqual([4]);
    expect(r.errors.map((e) => e.line)).toEqual([5]);
  });
});

describe("Spielplan: Ort ohne Angabe", () => {
  it("nur ein Heimspiel heißt „Heimspiel“", () => {
    const r = parseFixtureCsv("datum;uhrzeit;gegner;heim\n05.10.2026;18:00;A;heim\n06.10.2026;18:00;B;auswärts\n07.10.2026;18:00;C;neutral\n08.10.2026;18:00;D;", "Europe/Berlin");
    expect(r.fixtures.map((f) => f.location)).toEqual(["Heimspiel", "Auswärts bei B", "Ort offen", "Ort offen"]);
  });
});
