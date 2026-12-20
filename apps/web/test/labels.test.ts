import { describe, expect, it } from "vitest";
import * as sh from "@openhockey/shared";
import de from "@openhockey/shared/messages/de.json";
import { POSITION_L, ROLE_L, TYPE_L } from "../lib/labels";

/** Die deutschen Bezeichnungen in den Sprachdateien müssen den Listen in packages/shared entsprechen (API nutzt die Listen). */
describe("feste Bezeichnungen", () => {
  const L = (de as any).labels;
  const pairs: [string, Record<string, string>][] = [
    ["gameEventType", sh.GAME_EVENT_TYPE_DE], ["penaltyKind", sh.PENALTY_KIND_DE], ["strength", sh.STRENGTH_DE], ["shotResult", sh.SHOT_RESULT_DE],
    ["eventRole", sh.EVENT_ROLE_DE], ["competitionKind", sh.COMPETITION_KIND_DE], ["gameStatus", sh.GAME_STATUS_DE], ["lineupSlot", sh.LINEUP_SLOT_DE],
    ["role", sh.ROLE_DE], ["position", sh.POSITION_DE], ["shoots", sh.SHOOTS_DE], ["selfEdit", sh.SELF_EDIT_DE], ["loan", sh.LOAN_DE],
    ["venueKind", sh.VENUE_KIND_DE], ["membershipKind", sh.MEMBERSHIP_KIND_DE], ["eventsScope", sh.EVENTS_SCOPE_DE], ["liveButton", sh.LIVE_BUTTON_DE],
    ["testPick", sh.TEST_PICK_DE], ["testGroup", sh.TEST_GROUP_DE], ["testValueType", sh.TEST_VALUE_TYPE_DE],
  ];
  for (const [ns, map] of pairs) it(ns, () => expect(L[ns]).toEqual(map));
  it("Wochentage", () => expect(Object.values(L.weekday)).toEqual([...sh.WEEKDAY_DE]));
  it("verhält sich wie ein Objekt", () => {
    expect(TYPE_L.game).toBe("Spiel");
    expect(Object.entries(POSITION_L)).toEqual(Object.entries(sh.POSITION_DE));
    expect(Object.keys(ROLE_L)).toEqual(Object.keys(sh.ROLE_DE));
    expect((POSITION_L as any).nope).toBeUndefined();
  });
});
