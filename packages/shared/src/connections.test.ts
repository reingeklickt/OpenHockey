import { describe, expect, it } from "vitest";
import { applyProposalsSchema, decideProposal, maybeSameGame, ownAsRemote, proposalChanges, remoteGameSchema, similarOpponent, type GameLinkState, type OwnGame, type RemoteGame } from "./connections";

const TZ = "Europe/Berlin";
const NOW = new Date("2026-09-01T10:00:00Z");
const remote = (x: Partial<RemoteGame> = {}): RemoteGame => ({
  id: "g1", startsAt: "2026-10-03T16:00:00.000Z", timeConfirmed: true, opponent: "EV Nordstadt", home: true, location: "Eishalle", competition: "Landesliga", status: "planned", score: null, ...x,
});
const own = (x: Partial<OwnGame> = {}): OwnGame => ({
  startsAt: "2026-10-03T16:00:00.000Z", opponent: "EV Nordstadt", home: true, location: "Eishalle", competition: "Landesliga", recorded: false, cancelled: false, tournament: false, ...x,
});
const link = (x: Partial<GameLinkState> = {}): GameLinkState => ({ own: own(), accepted: remote(), dismissedKind: null, dismissed: null, ...x });
const decide = (l: GameLinkState, r: RemoteGame | null, now = NOW) => decideProposal(l, r, TZ, now);

describe("Vergleich mit dem Anbieter (M23 Teil B)", () => {
  it("neu, unverändert, geändert, abgesagt, nicht mehr gelistet", () => {
    expect(decide(link({ own: null, accepted: null }), remote())).toEqual({ kind: "new" });
    expect(decide(link(), remote())).toEqual({ kind: null });
    expect(decide(link(), remote({ startsAt: "2026-10-03T17:00:00.000Z" }))).toEqual({ kind: "changed" });
    expect(decide(link(), remote({ status: "cancelled" }))).toEqual({ kind: "cancelled" });
    expect(decide(link(), null)).toEqual({ kind: "missing" });
    // Nie übernommen und beim Anbieter abgesagt: nichts vorschlagen.
    expect(decide(link({ own: null, accepted: null }), remote({ status: "cancelled" }))).toEqual({ kind: null });
    // Gespielt und aus der Liste gefallen: kein Fall für den Trainerstab.
    expect(decide(link(), null, new Date("2026-11-01T10:00:00Z"))).toEqual({ kind: null });
    // Hier schon abgesagt.
    expect(decide(link({ own: own({ cancelled: true }) }), remote({ status: "cancelled" }))).toEqual({ kind: null });
    expect(decide(link({ own: own({ cancelled: true }) }), remote({ location: "Halle 2" }))).toEqual({ kind: null });
  });
  it("Abgelehntes kommt erst bei einer neuen Änderung wieder", () => {
    const moved = remote({ startsAt: "2026-10-03T17:00:00.000Z" });
    expect(decide(link({ dismissedKind: "changed", dismissed: moved }), moved)).toEqual({ kind: null });
    expect(decide(link({ dismissedKind: "changed", dismissed: moved }), remote({ startsAt: "2026-10-03T18:00:00.000Z" }))).toEqual({ kind: "changed" });
    const refused = link({ own: null, accepted: null, dismissedKind: "new", dismissed: remote() });
    expect(decide(refused, remote())).toEqual({ kind: null });
    expect(decide(refused, remote({ status: "final", score: { goalsFor: 3, goalsAgainst: 1, overtime: null } }))).toEqual({ kind: null });
    expect(decide(refused, moved)).toEqual({ kind: "new" });
    // Hier gelöscht: Der zuletzt übernommene Stand gilt als abgelehnt.
    expect(decide(link({ own: null }), remote())).toEqual({ kind: null });
    expect(decide(link({ dismissedKind: "missing" }), null)).toEqual({ kind: null });
  });
  it("Uhrzeit offen: nur der Tag zählt, in der Zone des Vereins", () => {
    const open = (startsAt: string) => remote({ startsAt, timeConfirmed: false });
    expect(decide(link(), open("2026-10-02T22:00:00.000Z"))).toEqual({ kind: null }); // 3. Oktober, 0 Uhr in Berlin
    expect(decide(link(), open("2026-10-03T22:00:00.000Z"))).toEqual({ kind: "changed" }); // 4. Oktober
  });
  it("von Hand Geändertes ist markiert, schon Gleiches fällt weg", () => {
    const r = remote({ startsAt: "2026-10-03T17:00:00.000Z", location: "Halle 2", opponent: "EV Nordstadt 1b" });
    expect(proposalChanges(own({ location: "Außenplatz" }), remote(), r, TZ)).toEqual([{ field: "time", manual: false }, { field: "opponent", manual: false }, { field: "location", manual: true }]);
    expect(decide(link({ own: own({ location: "Halle 2" }) }), remote({ location: "Halle 2" }))).toEqual({ kind: null, settled: true });
    // Nennt der Anbieter keinen Ort mehr, bleibt der eigene.
    expect(proposalChanges(own(), remote(), remote({ location: null, competition: null }), TZ)).toEqual([]);
    expect(proposalChanges(own({ tournament: true }), remote(), remote({ location: "Halle 2" }), TZ)).toEqual([]);
  });
  it("Ergebnis nur, wenn hier noch nichts erfasst ist", () => {
    const final = remote({ status: "final", score: { goalsFor: 3, goalsAgainst: 1, overtime: null } });
    expect(proposalChanges(own(), remote(), final, TZ)).toEqual([{ field: "result", manual: false }]);
    expect(decide(link({ own: own({ recorded: true }) }), final)).toEqual({ kind: null, settled: true });
  });
  it("verknüpftes Spiel: eigener Stand ist der Ausgangspunkt", () => {
    const o = own({ opponent: "Nordstadt" });
    expect(proposalChanges(o, ownAsRemote(o, "g1"), remote(), TZ)).toEqual([{ field: "opponent", manual: false }]);
  });
  it("möglicherweise vorhanden: gleicher Tag oder ähnlicher Gegner in sieben Tagen", () => {
    expect(similarOpponent("EV Nordstadt 1b", "Nordstadt Ib")).toBe(true);
    expect(similarOpponent("Eishockey Club Süd", "Eishockey Club Nord")).toBe(false);
    expect(maybeSameGame(remote(), own({ opponent: "Ganz anders" }), TZ)).toBe(true);
    expect(maybeSameGame(remote(), own({ startsAt: "2026-10-08T16:00:00.000Z", opponent: "Nordstadt" }), TZ)).toBe(true);
    expect(maybeSameGame(remote(), own({ startsAt: "2026-10-08T16:00:00.000Z", opponent: "Südstadt" }), TZ)).toBe(false);
    expect(maybeSameGame(remote(), own({ startsAt: "2026-10-12T16:00:00.000Z" }), TZ)).toBe(false);
  });
  it("Format: Zeitpunkt vereinheitlicht, unmögliches Verlängerungsergebnis bereinigt, Rest abgelehnt", () => {
    const r = remoteGameSchema.parse({ ...remote({ location: " " }), startsAt: "2026-10-03T18:00:00+02:00", status: "final", score: { goalsFor: 5, goalsAgainst: 2, overtime: "ot" } });
    expect(r).toMatchObject({ startsAt: "2026-10-03T16:00:00.000Z", location: null, score: { goalsFor: 5, goalsAgainst: 2, overtime: null } });
    expect(remoteGameSchema.safeParse({ ...remote(), startsAt: "03.10.2026" }).success).toBe(false);
    expect(remoteGameSchema.safeParse({ ...remote(), opponent: "" }).success).toBe(false);
    expect(applyProposalsSchema.safeParse({ items: [{ id: "3f0c1f5e-8a55-4b8c-9d53-0f6c5b7f1a11", state: "x", action: "create", time: "25:00" }] }).success).toBe(false);
  });
});
