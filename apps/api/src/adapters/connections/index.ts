import type { ConnectionProvider, ConnectionProviders } from "./provider";
import { testProvider } from "./test-provider";

/**
 * Eingebaute Anbieter. Noch leer: Das erste Verbandssystem (Teil C, docs/M23-Plan.md) braucht einen Schlüssel, die Zustimmung der Liga
 * und echte Beispielantworten. Solange keiner eingebaut ist, steht der Bereich „Anschlüsse“ in den Einstellungen unter „kommt später“.
 */
const PROVIDERS: readonly ConnectionProvider[] = [];

export function connectionProviders(testUrl?: string): ConnectionProviders {
  return new Map([...PROVIDERS, ...(testUrl ? [testProvider(testUrl)] : [])].map((p) => [p.id, p]));
}
