import { describe, expect, it } from "vitest";
import { groupAccessLog } from "../lib/health/log";

const day = (iso: string) => iso.slice(0, 10);

describe("groupAccessLog", () => {
  it("fasst gleiche Zugriffe derselben Person am selben Tag zusammen", () => {
    const g = groupAccessLog([
      { at: "2026-12-21T12:00:00Z", action: "view_record", by: "Physio" },
      { at: "2026-12-21T11:00:00Z", action: "view_record", by: "Physio" },
      { at: "2026-12-21T10:00:00Z", action: "view_record", by: "Physio" },
      { at: "2026-12-21T09:00:00Z", action: "view_list", by: "Physio" },
      { at: "2026-12-20T09:00:00Z", action: "view_list", by: "Physio" },
    ], day);
    expect(g).toEqual([
      { first: "2026-12-21T10:00:00Z", last: "2026-12-21T12:00:00Z", action: "view_record", by: "Physio", count: 3 },
      { first: "2026-12-21T09:00:00Z", last: "2026-12-21T09:00:00Z", action: "view_list", by: "Physio", count: 1 },
      { first: "2026-12-20T09:00:00Z", last: "2026-12-20T09:00:00Z", action: "view_list", by: "Physio", count: 1 },
    ]);
  });
  it("trennt verschiedene Personen", () => {
    const g = groupAccessLog([
      { at: "2026-12-21T12:00:00Z", action: "view_record", by: "A" },
      { at: "2026-12-21T11:00:00Z", action: "view_record", by: "B" },
      { at: "2026-12-21T10:00:00Z", action: "view_record", by: "A" },
    ], day);
    expect(g.map((x) => x.count)).toEqual([1, 1, 1]);
  });
});
