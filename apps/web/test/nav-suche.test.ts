import { expect, it } from "vitest";
import type { Me } from "../lib/api";
import { CLUB_TILES, findPages, homeOfTests, homePath, visibleNav } from "../lib/shell/nav";
import de from "../../../packages/shared/messages/de.json";

// /review PR 199: Eltern hatten „Tests“ und „Video“ im Menü; die Suche nach diesen Namen fand nichts.
const parent = (modules: string[]) => ({ clubs: [{ id: "c", name: "C" }], modules, teams: [{ id: "t", name: "U11", archived: false }] }) as unknown as Me;
const search = (me: Me, q: string) => findPages(me, q, (l) => de.nav.eintrag[l]).map((p) => p.href);

it("Eltern finden Tests und Video über den alten Menünamen, aber nur eingeschaltete Bereiche", () => {
  expect(search(parent(["tests", "video"]), "tests")).toEqual(["/tests/vergleich"]);
  expect(search(parent(["tests", "video"]), "Video")).toEqual(["/video"]);
  expect(search(parent([]), "tests")).toEqual([]);
});

// /review 23.12.: „Zurück“ im Teamvergleich führte Eltern auf die Seite des Trainerstabs mit Testtagen und Katalog.
it("Teamvergleich: Eltern gehen zurück zu „Team“, der Trainerstab zu „Tests“", () => {
  expect(homeOfTests(parent(["tests"]))).toBe("/team");
  const coach = { ...parent(["tests"]), isAdmin: true, canManagePlayers: true, teams: [{ id: "t", name: "U11", archived: false, canViewNames: true, canCreateEvents: true }] } as unknown as Me;
  expect(homeOfTests(coach)).toBe("/tests");
});

// /qa 25.12.: In einem frisch angelegten Verein (noch kein Team) bekam der erste Admin das Menü für Eltern, ohne „Verein“.
it("Admin und Kaderverantwortliche kommen auch ohne aktives Team zur Verwaltung, Trainer ohne Team nicht", () => {
  const base = { ...parent([]), teams: [], isAdmin: false, canManagePlayers: false } as unknown as Me;
  const hrefs = (me: Me) => visibleNav(me).map((i) => i.href);
  for (const me of [{ ...base, isAdmin: true, canManagePlayers: true }, { ...base, canManagePlayers: true }]) {
    expect(hrefs(me)).toContain("/vereinsbereich");
    expect(homePath(me)).toBe("/start");
  }
  expect(hrefs(base)).not.toContain("/vereinsbereich");
  expect(homePath(base)).toBe("/me");
});

// /review 26.12.: Das Recht `assessment:manage` aus einer Gruppe (ohne Trainerrolle) hatte keinen Menüeintrag zu den Einschätzungen.
it("Einschätzungen über eine Gruppe: „Leistung“ steht im Menü, solange der Bereich an und das Team aktiv ist", () => {
  const member = (modules: string[], archived = false) => ({ ...parent(modules), teams: [{ id: "t", name: "U11", archived, canManageAssessments: true }] }) as unknown as Me;
  const hrefs = (me: Me) => visibleNav(me).map((i) => i.href);
  expect(hrefs(member(["assessments"]))).toContain("/leistung");
  expect(hrefs(member([]))).not.toContain("/leistung");
  expect(hrefs(member(["assessments"], true))).not.toContain("/leistung");
  expect(hrefs(parent(["assessments"]))).not.toContain("/leistung");
});

// M22: Das Recht `partner:view` kann eine Gruppe auch jemandem ohne Trainerrolle geben (z. B. Partnerbetreuung).
it("Partner über eine Gruppe: „Verein“ steht im Menü und führt zur Kachel „Partner“", () => {
  const me = { ...parent(["partners"]), canViewPartners: true } as unknown as Me;
  expect(visibleNav(me).map((i) => i.href)).toContain("/vereinsbereich");
  expect(CLUB_TILES.filter((x) => x.show(me)).map((x) => x.href)).toEqual(["/partner"]);
  expect(visibleNav(parent(["partners"])).map((i) => i.href)).not.toContain("/vereinsbereich");
});
