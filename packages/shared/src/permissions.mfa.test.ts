import { describe, expect, it } from "vitest";
import * as f from "./fixtures";
import { activeModules, SENSITIVE_MODULES, type ModuleId } from "./modules";
import { can, grantsOf, mfaRequired, ROLE_PERMISSIONS, SENSITIVE_ACTIONS, teamsWithAction, visiblePlayerIds, type Action, type ActorContext } from "./permissions";

/** #324: Matrix Rolle × Bereich × zweiter Faktor. */
const withModules = (a: ActorContext, on: ModuleId[], mfaMissing = false): ActorContext =>
  ({ ...a, modules: new Set([...activeModules([]), ...on]), mfaMissing });
const physio: ActorContext = { ...f.nobody, userId: "u-physio", groupIds: ["g-physio"], groupGrants: [{ groupId: "g-physio", teamId: f.U11, actions: new Set<Action>(["team:view", "event:view", "health:record"]) }] };
const allActions = (a: ActorContext) => new Set(grantsOf(a).flatMap((b) => [...b.actions]));

describe("zweiter Faktor in den Rechten", () => {
  it("ohne sensiblen Bereich braucht ihn niemand", () => {
    for (const a of [f.admin, f.squad, f.coachU11, physio]) expect(mfaRequired(withModules(a, []))).toBe(false);
  });

  it.each(SENSITIVE_MODULES)("Bereich %s: Admins immer, andere nur mit Zugriff auf diesen Bereich", (m) => {
    expect(mfaRequired(withModules(f.admin, [m]))).toBe(true);
    expect(mfaRequired(withModules(f.squad, [m]))).toBe(false);
    expect(mfaRequired(withModules(f.parentTwoKids, [m]))).toBe(false);
    expect(mfaRequired(withModules(physio, [m]))).toBe(m === "health");
  });

  it("die Pflicht hängt nicht davon ab, ob die Rechte gerade ruhen", () => {
    expect(mfaRequired(withModules(f.coachU11, ["wellness"], true))).toBe(true);
    expect(mfaRequired(withModules(f.admin, ["wellness"], true))).toBe(true);
  });

  it("Admin ohne zweiten Faktor hat kein einziges Recht aus der Admin-Rolle", () => {
    const a = withModules(f.admin, ["health"], true);
    expect(grantsOf(a)).toEqual([]);
    for (const x of ROLE_PERMISSIONS.admin.actions) expect(can(a, x, { type: "club", clubId: f.CLUB }, f.NOW)).toBe(false);
    expect(can(withModules(f.admin, ["health"]), "role:manage", { type: "club", clubId: f.CLUB }, f.NOW)).toBe(true);
  });

  it.each([["Trainer", f.coachU11], ["Co-Trainer", f.assistantU11], ["Physio-Gruppe", physio]] as const)("%s verliert genau die sensiblen Rechte", (_, actor) => {
    const full = allActions(withModules(actor, ["wellness"])), resting = allActions(withModules(actor, ["wellness"], true));
    const lost = [...full].filter((x) => !resting.has(x)).sort();
    expect(lost).toEqual([...full].filter((x) => x in SENSITIVE_ACTIONS).sort());
    expect(lost.length).toBeGreaterThan(0);
    expect(teamsWithAction(withModules(actor, ["wellness"], true), "event:view")).toEqual(new Set([f.U11]));
  });

  it("eigene Kinder bleiben sichtbar", () => {
    expect(visiblePlayerIds(withModules(f.parentTwoKids, ["health"], true), f.NOW)).toEqual(visiblePlayerIds(f.parentTwoKids, f.NOW));
  });
});
