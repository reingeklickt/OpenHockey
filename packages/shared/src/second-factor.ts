/**
 * Eingabe im zweiten Schritt der Anmeldung: Code aus der App (6 Ziffern) oder ein Wiederherstellungscode (xxxxx-xxxxx).
 * Abgetippt fehlt der Bindestrich gern oder wird zum Gedankenstrich. Groß- und Kleinschreibung zählt, daran ändert sich nichts.
 * Nur Ziffern in anderer Länge sind ein vertippter App-Code (`fromApp`): Sonst spräche die Fehlermeldung von einem Wiederherstellungscode.
 */
export function secondFactorCode(input: string): { code: string; fromApp: boolean } {
  const raw = input.replace(/[\s\-‐-―]+/g, "");
  return { code: raw.length === 10 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw, fromApp: raw.length !== 10 && /^\d+$/.test(raw) };
}
