import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClubBrand, ClubStripe } from "../lib/club-brand";

const club = { id: "c1", name: "EHC Test", timezone: "Europe/Berlin", tint: { tint: "#AA0000", onTint: "#FFFFFF", tintText: "#AA0000", tintTextDark: "#FF8888" } };

describe("Vereinskopf", () => {
  it("ohne Logo und Akzente steht nur der Name", () => {
    const html = renderToStaticMarkup(<ClubBrand club={{ ...club, accents: [], logoVersion: null }} nameClass="n" />);
    expect(html).toContain("EHC Test");
    expect(html).not.toMatch(/<img|background/);
  });
  it("mit Logo und Akzenten: Adresse mit Verein und Version, Farben in Reihenfolge", () => {
    const html = renderToStaticMarkup(<ClubBrand club={{ ...club, accents: ["#FFFFFF", "#000000"], logoVersion: 7 }} nameClass="n" />);
    expect(html).toContain('src="/api/clubs/c1/logo?v=7"');
    expect([...html.matchAll(/background:(#\w+)/g)].map((m) => m[1])).toEqual(["#AA0000", "#FFFFFF", "#000000"]);
  });
  it("vor dem Laden steht der Name der App, eine Farbe allein gibt keinen Streifen", () => {
    expect(renderToStaticMarkup(<ClubBrand club={null} nameClass="n" />)).toContain("OpenHockey");
    expect(renderToStaticMarkup(<ClubStripe colors={["#AA0000", undefined]} />)).toBe("");
  });
});
