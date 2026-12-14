import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "..");
const DESIGN = readFileSync(join(WEB, "../../DESIGN.md"), "utf8");
const TOKENS = readFileSync(join(WEB, "app/tokens.css"), "utf8");

/** Farbwerte aus dem Kopf von DESIGN.md (Abschnitt `colors:`). */
function designColors(): Record<string, string> {
  const head = DESIGN.split(/^---$/m)[1]!;
  const block = head.slice(head.indexOf("colors:"), head.indexOf("typography:"));
  return Object.fromEntries([...block.matchAll(/^\s{2}([a-z0-9-]+):\s*"([^"]+)"/gm)].map((m) => [m[1]!, m[2]!]));
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === "node_modules" || f === ".next") return [];
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("Design-Tokens", () => {
  it("jede Farbe aus DESIGN.md steht mit gleichem Wert in tokens.css", () => {
    const colors = designColors();
    expect(Object.keys(colors).length).toBeGreaterThan(30);
    for (const [name, value] of Object.entries(colors)) {
      const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(TOKENS);
      expect(m?.[1]?.trim(), `--${name}`).toBe(value);
    }
  });

  it("Schrift kommt vom eigenen Server, nie von fremden Schriftdiensten", () => {
    expect(TOKENS).toContain("Atkinson Hyperlegible Next");
    for (const f of files(join(WEB, "app")).concat(files(join(WEB, "lib")))) {
      expect(readFileSync(f, "utf8"), relative(WEB, f)).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    }
  });

  it("react-aria-components nur in lib/ui und lib/shell (Seiten nutzen die eigenen Bausteine)", () => {
    const offenders = files(join(WEB, "app")).concat(files(join(WEB, "lib")))
      .filter((f) => /\.(tsx?|jsx?)$/.test(f))
      .filter((f) => !/lib\/(ui|shell)\//.test(f) && !f.endsWith("lib/Providers.tsx"))
      .filter((f) => /from "react-aria-components"/.test(readFileSync(f, "utf8")))
      .map((f) => relative(WEB, f));
    expect(offenders).toEqual([]);
  });

  it("keine Browser-Rückfragen (confirm/alert/prompt), Rückfragen nur über den eigenen Dialog", () => {
    const offenders = files(join(WEB, "app")).concat(files(join(WEB, "lib")))
      .filter((f) => /\.(tsx?|jsx?)$/.test(f))
      .filter((f) => /(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/.test(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/await confirm\(/g, "")))
      .map((f) => relative(WEB, f));
    expect(offenders).toEqual([]);
  });
});
