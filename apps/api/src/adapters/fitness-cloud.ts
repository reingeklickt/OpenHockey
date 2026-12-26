import type { FitnessCloudId } from "@openhockey/shared";

/**
 * #171: austauschbare Schnittstelle zu einem Fitness-Anbieter mit Kontozugang (OAuth 2.0). Ein neuer Anbieter braucht: Eintrag in
 * `FITNESS_ADAPTERS`, `FITNESS_CLOUDS` und `FITNESS_PURPOSES`, einen Einwilligungstext, eine Umsetzung dieser Schnittstelle und die
 * Anmeldung in `app.module.ts`. Zugangsdaten hinterlegt jeder Verein selbst. Einwilligung, Bereiche und Speichern prüft der Aufrufer.
 */
export interface CloudClient { id: string; secret: string }
/** Werte eines Tages zu Schlüsseln des Wertekatalogs; `externalId` bleibt bei jedem Abruf gleich. */
export interface CloudValues { day: string; externalId: string; values: Record<string, number> }
export interface FitnessCloud {
  readonly id: FitnessCloudId;
  authorizeUrl(client: CloudClient, redirectUri: string, state: string): string;
  /** Tauscht den Code gegen einen Zugang. `memberId` ist eine zufällige Kennung ohne Bezug zur Person. */
  exchange(client: CloudClient, redirectUri: string, code: string, state: string, memberId: string): Promise<{ accessToken: string; remoteUserId: string }>;
  /** Alle Werte, die der Anbieter gerade bereithält (meist die letzten vier Wochen). */
  fetch(accessToken: string): Promise<CloudValues[]>;
  /** Löscht die Freigabe beim Anbieter. Kein Fehler, wenn es sie dort nicht mehr gibt. */
  disconnect(accessToken: string, remoteUserId: string): Promise<void>;
}

/** Freigabe abgelehnt oder erloschen: Die Person muss neu verbinden. */
export class CloudAuthError extends Error {}
/** Anbieter nicht erreichbar oder Antwort unbrauchbar: später erneut. */
export class CloudUnavailableError extends Error {}
