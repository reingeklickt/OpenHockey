import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #279: Bausteine der CI sind auf einen Stand festgelegt, ein verschobener Tag ändert nichts unbemerkt (CONTRIBUTING.md).
const dir = new globalThis.URL("../../../.github/workflows/", import.meta.url);
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

describe("CI-Bausteine sind festgelegt", () => {
  it.each(files)("%s", (file) => {
    const lines = readFileSync(new globalThis.URL(file, dir), "utf8").split("\n");
    const uses = lines.filter((l) => /^\s*(-\s*)?uses:/.test(l) && !/uses:\s*\.\//.test(l));
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((l) => !/uses:\s*[\w./-]+@[0-9a-f]{40} # v\d+/.test(l))).toEqual([]);
    const runs = lines.filter((l) => /docker run /.test(l) && /(shellcheck|gitleaks)/.test(l));
    expect(runs.filter((l) => !/@sha256:[0-9a-f]{64}/.test(l))).toEqual([]);
  });
});
