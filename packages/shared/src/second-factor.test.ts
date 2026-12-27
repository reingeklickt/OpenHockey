import { describe, expect, it } from "vitest";
import { secondFactorCode } from "./second-factor";

describe("Eingabe im zweiten Schritt", () => {
  it.each([
    ["123 456", "123456"],
    [" 123456 ", "123456"],
    ["FqkkJ-x2mRx", "FqkkJ-x2mRx"],
    ["FqkkJx2mRx", "FqkkJ-x2mRx"],
    ["FqkkJ x2mRx", "FqkkJ-x2mRx"],
    ["FqkkJ–x2mRx", "FqkkJ-x2mRx"], // Handys machen aus dem Bindestrich gern einen Gedankenstrich
    ["123", "123"],
    ["", ""],
  ])("%j → %j", (input, code) => expect(secondFactorCode(input).code).toBe(code));

  it("Ziffern sind ein Code aus der App, auch vertippt mit einer zu wenig oder zu viel; ein Wiederherstellungscode hat zehn Zeichen", () => {
    expect(secondFactorCode("123 456").fromApp).toBe(true);
    expect(secondFactorCode("12345").fromApp).toBe(true);
    expect(secondFactorCode("1234567").fromApp).toBe(true);
    expect(secondFactorCode("").fromApp).toBe(false);
    expect(secondFactorCode("FqkkJ").fromApp).toBe(false);
    expect(secondFactorCode("1234567890").fromApp).toBe(false);
  });
});
