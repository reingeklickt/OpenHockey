import { describe, expect, it } from "vitest";
import { splitLinks } from "../lib/links";

describe("splitLinks (M12 QA ISSUE-002: Links im Mitteilungstext)", () => {
  it("erkennt http(s)-Adressen und Domains, der Rest bleibt Text", () => {
    expect(splitLinks("Infos: https://example.org/fest und www.verein.de.")).toEqual([
      { text: "Infos: " },
      { text: "https://example.org/fest", href: "https://example.org/fest" },
      { text: " und " },
      { text: "www.verein.de", href: "http://www.verein.de" },
      { text: "." },
    ]);
  });
  it("E-Mail-Adressen werden mailto-Links", () => {
    expect(splitLinks("Fragen an kasse@verein.de")).toEqual([{ text: "Fragen an " }, { text: "kasse@verein.de", href: "mailto:kasse@verein.de" }]);
  });
  it("keine gefährlichen oder ungewöhnlichen Schemata", () => {
    for (const t of ["javascript:alert(1)", "data:text/html,x", "ftp://x.de/a", "//evil.example/x"]) {
      expect(splitLinks(t).every((p) => !p.href || /^(https?|mailto):/.test(p.href))).toBe(true);
    }
    expect(splitLinks("ftp://x.de/a").some((p) => p.href?.startsWith("ftp:"))).toBe(false);
  });
  it("Text ohne Link bleibt ein Stück", () => {
    expect(splitLinks("Hallo\nzusammen")).toEqual([{ text: "Hallo\nzusammen" }]);
  });
});
