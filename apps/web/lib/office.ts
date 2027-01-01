/** M26: Was die Rückkehrseite nach der Anmeldung beim Anbieter noch wissen muss (je Tab, verlässt den Browser nie). */
const PENDING = "oh-office";
export interface PendingOffice { clubId: string; next: string | null }

export const rememberOffice = (p: PendingOffice) => sessionStorage.setItem(PENDING, JSON.stringify(p));
export function takeOffice(): PendingOffice | null {
  const raw = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  try { return raw ? (JSON.parse(raw) as PendingOffice) : null; } catch { return null; }
}

/** Fehlercodes der Anmeldung mit dem Vereinskonto; Texte unter `vereinskonto.fehler`. */
export const OFFICE_ERRORS = ["OFFICE_STATE", "OFFICE_OFF", "OFFICE_NOT_LINKED", "OFFICE_FOREIGN", "OFFICE_REFUSED", "OFFICE_DOWN"] as const;
export type OfficeError = (typeof OFFICE_ERRORS)[number];
export const officeError = (code: unknown): OfficeError | null => OFFICE_ERRORS.find((c) => c === code) ?? null;

/** Anfrage an die Anmeldung, ohne `api()`: Das leitet bei 401 selbst zur Anmeldeseite, hier ist 401 eine Antwort mit Grund. */
export const postAuth = (path: string, body: object) => fetch(`/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
