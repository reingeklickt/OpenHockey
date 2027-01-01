import { expect, it } from "vitest";
import type { Me } from "../lib/api";
import { clubTileBack, findPages, homeOfTests, homePath, inAdminMode, visibleNav } from "../lib/shell/nav";
import { ADMIN_ENTRIES, adminEntryAt } from "../lib/shell/admin-nav";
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
  // Admins haben die Verwaltung, Kaderverantwortliche die Sammelseite „Verein“, nie beides.
  for (const [me, own, other] of [[{ ...base, isAdmin: true, canManagePlayers: true }, "/verwaltung", "/vereinsbereich"], [{ ...base, canManagePlayers: true }, "/vereinsbereich", "/verwaltung"]] as const) {
    expect(hrefs(me)).toContain(own);
    expect(hrefs(me)).not.toContain(other);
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

// M27: Wie bei Partnern reicht das Recht `member:view` über eine Gruppe, z. B. für die Geschäftsstelle.
it("Mitglieder über eine Gruppe: „Verein“ steht im Menü und führt zur Kachel „Mitglieder“", () => {
  const me = { ...parent(["members"]), canViewMembers: true } as unknown as Me;
  expect(visibleNav(me).map((i) => i.href)).toContain("/vereinsbereich");
  expect(ADMIN_ENTRIES.filter((x) => x.show(me)).map((x) => x.href)).toEqual(["/mitglieder"]);
});

// M22: Das Recht `partner:view` kann eine Gruppe auch jemandem ohne Trainerrolle geben (z. B. Partnerbetreuung).
it("Partner über eine Gruppe: „Verein“ steht im Menü und führt zur Kachel „Partner“", () => {
  const me = { ...parent(["partners"]), canViewPartners: true } as unknown as Me;
  expect(visibleNav(me).map((i) => i.href)).toContain("/vereinsbereich");
  expect(ADMIN_ENTRIES.filter((x) => x.show(me)).map((x) => x.href)).toEqual(["/partner"]);
  expect(visibleNav(parent(["partners"])).map((i) => i.href)).not.toContain("/vereinsbereich");
});

// Verwaltung (docs/Verwaltung-Plan.md)
const admin = (modules: string[]) => ({ ...parent(modules), isAdmin: true, canManagePlayers: true, canTransfer: true, canManageGroups: false, canViewOrg: false }) as unknown as Me;
it("Verwaltung: Einträge eines Moduls nur, wenn es an ist; die Suche findet sie", () => {
  const hrefs = (me: Me) => ADMIN_ENTRIES.filter((e) => e.show(me)).map((e) => e.href);
  expect(hrefs(admin(["venues"]))).toContain("/verwaltung/module/venues");
  expect(hrefs(admin([]))).not.toContain("/verwaltung/module/venues");
  expect(search(admin([]), "Protokoll")).toEqual(["/verwaltung/protokoll"]);
  expect(search(parent([]), "Protokoll")).toEqual([]);
});
it("Verwaltung: Menü nur für Admins, genau ein Eintrag markiert, jede Seite führt zurück", () => {
  const squad = { ...admin([]), isAdmin: false } as Me;
  expect([inAdminMode(admin([]), "/stammdaten"), inAdminMode(admin([]), "/kalender"), inAdminMode(squad, "/stammdaten")]).toEqual([true, false, false]);
  expect(adminEntryAt("/verwaltung")?.label).toBe("ueberblick");
  expect(adminEntryAt("/verwaltung/module/venues")?.label).toBe("hallen");
  expect(adminEntryAt("/verwaltung/module/games")?.label).toBe("module");
  expect(adminEntryAt("/admin/123")?.label).toBe("personen");
  expect([clubTileBack(admin([]), "/stammdaten")?.href, clubTileBack(squad, "/stammdaten")?.href, clubTileBack(admin([]), "/verwaltung")]).toEqual(["/verwaltung", "/vereinsbereich", null]);
});

// M29: Kasse ohne Adminrolle. „Verein“ zeigt eine Zeile für die Finanzen, dort gilt die eigene Seitenleiste, und niemand sonst sieht sie.
it("Finanzen über eine Gruppe: „Verein“ steht im Menü, unter /finanzen gilt die Seitenleiste der Finanzen", () => {
  const me = { ...parent(["finance", "invoices"]), canViewFinance: true } as unknown as Me;
  expect(visibleNav(me).map((i) => i.href)).toContain("/vereinsbereich");
  expect(ADMIN_ENTRIES.filter((x) => x.show(me)).map((x) => x.href)).toEqual(["/finanzen", "/finanzen/rechnungen"]);
  expect(inAdminMode(me, "/finanzen/rechnungen")).toBe(true);
  const other = parent(["finance", "invoices"]);
  expect(visibleNav(other).map((i) => i.href)).not.toContain("/vereinsbereich");
  expect(inAdminMode(other, "/finanzen/rechnungen")).toBe(false);
});
