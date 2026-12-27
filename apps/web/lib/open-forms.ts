import { useState } from "react";

/**
 * Welche Formulare einer Liste offen sind (Schlüssel frei, z. B. Id oder „new“). Mehrere dürfen zugleich offen sein: So geht ein
 * Entwurf nicht verloren, wenn jemand vor dem Speichern einen anderen Eintrag öffnet (#286).
 */
export function useOpenForms() {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  return {
    has: (key: string) => keys.has(key),
    open: (key: string) => setKeys((k) => new Set(k).add(key)),
    close: (key: string) => setKeys((k) => new Set([...k].filter((x) => x !== key))),
  };
}
