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

  it("sechs Ziffern kommen aus der App, alles andere ist ein Wiederherstellungscode", () => {
    expect(secondFactorCode("123 456").fromApp).toBe(true);
    expect(secondFactorCode("12345").fromApp).toBe(false);
    expect(secondFactorCode("1234567890").fromApp).toBe(false);
  });
});
