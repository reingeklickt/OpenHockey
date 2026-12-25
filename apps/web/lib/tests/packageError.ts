import { TEST_PACKAGE_FORMAT } from "@openhockey/shared";
import { ApiError, detailText, joinDetails } from "../api";

type Entry = { key?: unknown; name?: unknown; test?: unknown; ageFrom?: unknown; ageTo?: unknown };
const list = (content: unknown, k: string): Entry[] => {
  const v = (content as Record<string, unknown>)[k];
  return Array.isArray(v) ? v : [];
};

/** Ist die gelesene Datei überhaupt ein Testpaket (und nicht z. B. ein Testverein)? */
export const isTestPackage = (content: unknown): boolean =>
  !!content && typeof content === "object" && (content as { format?: unknown }).format === TEST_PACKAGE_FORMAT;

/**
 * Fehler zu einem Testpaket mit der Stelle in der Datei: `package.targets.4.value: …` wird zu „Standweitsprung 9–10: …“. Ohne das
 * sagt die Meldung bei über hundert Werten nicht, welcher Eintrag gemeint ist.
 */
export function packageErrorText(e: unknown, content: unknown): string {
  const details = e instanceof ApiError && e.status === 400 ? e.body?.details : null;
  const fallback = e instanceof Error ? e.message : "";
  if (!Array.isArray(details) || !details.length) return fallback;
  const nameOf = (key: unknown) => {
    const t = list(content, "tests").find((x) => x?.key === key);
    return typeof t?.name === "string" && t.name ? t.name : String(key ?? "");
  };
  const texts = details.filter((d): d is string => typeof d === "string").map((d) => {
    const at = /^package\.(tests|programs|targets)\.(\d+)(?:\.\S+)?: /.exec(d);
    const entry = at ? list(content, at[1]!)[Number(at[2])] : undefined;
    if (entry) {
      const label = at![1] === "targets" ? `${nameOf(entry.test)} ${entry.ageFrom ?? "?"}–${entry.ageTo ?? "?"}`
        : at![1] === "tests" ? nameOf(entry.key) : String(entry.name ?? entry.key ?? "");
      return `${label}: ${detailText([d])}`;
    }
    // Der Server nennt bei fachlichen Fehlern den Schlüssel des Tests.
    const key = /^([a-z0-9_]+): (.+)$/.exec(d);
    if (key && list(content, "targets").some((x) => x?.test === key[1])) return `${nameOf(key[1])}: ${key[2]}`;
    return detailText([d]);
  });
  const own = detailText(details);
  return own && fallback.endsWith(own) ? fallback.slice(0, -own.length) + joinDetails(texts) : joinDetails(texts);
}
