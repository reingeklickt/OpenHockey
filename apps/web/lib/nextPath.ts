/**
 * Ziel aus `?next=` als volle Adresse auf dieser Seite, sonst null. Erst auflösen, dann die Herkunft vergleichen: Der Browser entfernt
 * Tabs und Zeilenumbrüche still, „/<Tab>/fremd.example“ wäre sonst eine fremde Seite (/review PR 242).
 */
export function safeNext(next: string | null, origin: string): string | null {
  if (!next?.startsWith("/")) return null;
  try {
    const u = new URL(next, origin);
    return u.origin === origin ? u.href : null;
  } catch { return null; }
}

/** Merker für die Anmeldeseite (sessionStorage): Das Passwort wurde gerade neu gesetzt, sie bestätigt es einmal. */
export const PASSWORD_SET = "oh-password-set";
