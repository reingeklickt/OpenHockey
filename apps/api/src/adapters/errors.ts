/** Zugang abgelehnt oder erloschen: Zugangsdaten bzw. Freigabe beim Anbieter erneuern. */
export class CloudAuthError extends Error {}
/** Anbieter nicht erreichbar oder Antwort unbrauchbar: später erneut. `retryAfterMs`: So lange bittet der Anbieter zu warten. */
export class CloudUnavailableError extends Error {
  constructor(message: string, readonly retryAfterMs: number | null = null) { super(message); }
}
