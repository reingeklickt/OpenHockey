import { expect, it } from "vitest";
import { safeNext } from "../lib/nextPath";

const origin = "https://verein.example";

it("führt nach der Anmeldung nur auf Seiten der eigenen Adresse", () => {
  expect(safeNext("/kalender?club=1#heute", origin)).toBe(`${origin}/kalender?club=1#heute`);
  // Bleibt auf der eigenen Adresse, auch wenn der Pfad danach mit „//“ beginnt.
  expect(new URL(safeNext("/.//fremd.example", origin)!, origin).origin).toBe(origin);
});

it("verwirft fremde Ziele, auch mit Zeichen, die der Browser still entfernt (/review PR 242)", () => {
  for (const x of [null, "", "kalender", "https://fremd.example", "//fremd.example", "/\\fremd.example", "/\t/fremd.example", "/\n/fremd.example", "/\r\\fremd.example"]) {
    expect(safeNext(x, origin), JSON.stringify(x)).toBeNull();
  }
});
