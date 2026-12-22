import { expect, it } from "vitest";
import type { Me } from "../lib/api";
import { findPages } from "../lib/shell/nav";
import de from "../../../packages/shared/messages/de.json";

// /review PR 199: Eltern hatten „Tests“ und „Video“ im Menü; die Suche nach diesen Namen fand nichts.
const parent = (modules: string[]) => ({ clubs: [{ id: "c", name: "C" }], modules, teams: [{ id: "t", name: "U11", archived: false }] }) as unknown as Me;
const search = (me: Me, q: string) => findPages(me, q, (l) => de.nav.eintrag[l]).map((p) => p.href);

it("Eltern finden Tests und Video über den alten Menünamen, aber nur eingeschaltete Bereiche", () => {
  expect(search(parent(["tests", "video"]), "tests")).toEqual(["/tests/vergleich"]);
  expect(search(parent(["tests", "video"]), "Video")).toEqual(["/video"]);
  expect(search(parent([]), "tests")).toEqual([]);
});
