import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Version aus der Datei `VERSION` im Wurzelverzeichnis (pflegt der Release-Ablauf), einmal beim Start gelesen. */
export const APP_VERSION = (() => {
  try { return readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim() || "unbekannt"; } catch { return "unbekannt"; }
})();

/** Kurzhash (7 Zeichen, klein), in der Entwicklung mit `-dirty`, wenn es ungesicherte Änderungen gibt. Alles andere: `null`. */
function normalize(v: string | undefined): string | null {
  const m = v?.trim().match(/^([0-9a-f]{7,40})(-dirty)?$/i);
  return m ? m[1]!.slice(0, 7).toLowerCase() + (m[2] ?? "") : null;
}

/**
 * Git-Commit als Entwicklungshilfe: `GIT_COMMIT` (beim Docker-Build gesetzt), sonst `git describe` im Repo, sonst `null`.
 * Einmal beim Start ermittelt: nach einem Commit ohne Neustart zeigt die Entwicklungsumgebung noch den alten Stand.
 */
export function gitCommit(env: string | undefined = process.env.GIT_COMMIT): string | null {
  if (env?.trim()) return normalize(env);
  try {
    // `--exclude=*`: keine Tags, nur der Hash; `--dirty`: ungesicherte Änderungen sichtbar machen.
    return normalize(execFileSync("git", ["describe", "--always", "--dirty", "--abbrev=7", "--exclude=*"],
      { cwd: new URL(".", import.meta.url), stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).toString());
  } catch { return null; }
}

export const APP_COMMIT = gitCommit();
