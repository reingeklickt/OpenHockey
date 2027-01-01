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

// #485: dasselbe für die Images, aus denen der Betrieb besteht. `FROM <Stufe>` meint eine Stufe derselben Datei.
describe("Basis-Images sind festgelegt", () => {
  it.each(["docker/api.Dockerfile", "docker/web.Dockerfile", "docker/backup.Dockerfile", "services/video-analysis/Dockerfile", "docker-compose.yml"])("%s", (file) => {
    const text = readFileSync(new globalThis.URL(`../../../${file}`, import.meta.url), "utf8");
    const stages = [...text.matchAll(/^FROM \S+ AS (\S+)/gm)].map((m) => m[1]);
    const images = [...text.matchAll(/^(?:FROM|\s+image:) (\S+)/gm)].map((m) => m[1]!).filter((i) => !stages.includes(i));
    expect(images.length).toBeGreaterThan(0);
    expect(images.filter((i) => !/:[\w.-]+@sha256:[0-9a-f]{64}$/.test(i))).toEqual([]);
  });
});
