/**
 * Theme 22.12.: Farbschema und Kontrast je Gerät (localStorage, nichts geht an den Server).
 * Gesetzt als <html data-theme="light|dark"> und <html data-contrast="more|normal">; ohne Attribut folgt die App dem System.
 * THEME_SCRIPT läuft im <head> vor dem ersten Zeichnen, damit nichts hell aufblitzt.
 */
export type Scheme = "system" | "light" | "dark";
export type Contrast = "system" | "more";

export const SCHEME_KEY = "oh-theme";
export const CONTRAST_KEY = "oh-contrast";

/** Farbe der Statusleiste je Schema = Grundfläche (DESIGN.md `background` bzw. `background-dark`), passt zur festen Werkzeugleiste. */
export const BAR_COLOR = { light: "#F2F4F6", dark: "#0E1012" } as const;

export function readScheme(): Scheme {
  try { const v = localStorage.getItem(SCHEME_KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
export function readContrast(): Contrast {
  try { return localStorage.getItem(CONTRAST_KEY) === "more" ? "more" : "system"; } catch { return "system"; }
}

export function applyTheme(scheme: Scheme, contrast: Contrast): void {
  const root = document.documentElement;
  if (scheme === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", scheme);
  if (contrast === "system") root.removeAttribute("data-contrast"); else root.setAttribute("data-contrast", contrast);
  // Statusleiste: bei eigener Wahl gilt eine Farbe, sonst wieder die Angaben je Systemschema (data-media merkt sich das Original).
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.dataset.media ??= meta.media;
    const own = meta.dataset.media;
    meta.media = scheme === "system" ? own : "";
    meta.content = BAR_COLOR[scheme === "system" ? (/dark/.test(own) ? "dark" : "light") : scheme];
  }
}

export function saveTheme(scheme: Scheme, contrast: Contrast): void {
  try {
    if (scheme === "system") localStorage.removeItem(SCHEME_KEY); else localStorage.setItem(SCHEME_KEY, scheme);
    if (contrast === "system") localStorage.removeItem(CONTRAST_KEY); else localStorage.setItem(CONTRAST_KEY, contrast);
  } catch { /* privater Modus: gilt dann nur bis zum Neuladen */ }
  applyTheme(scheme, contrast);
}

/**
 * Meldet jede Änderung der Farben: eigene Wahl und Vereinsfarben (Attribute an <html>), Schema und Kontrast des Systems, Ausdruck.
 * Nur für gezeichnete Flächen (canvas), CSS folgt von selbst.
 */
export function onThemeChange(run: () => void): () => void {
  const attributes = new MutationObserver(run);
  attributes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-contrast", "style"] });
  const queries = ["(prefers-color-scheme: dark)", "(prefers-contrast: more)", "print"].map((q) => window.matchMedia(q));
  for (const q of queries) q.addEventListener("change", run);
  return () => { attributes.disconnect(); for (const q of queries) q.removeEventListener("change", run); };
}

/** Kleines Skript für den <head>: nur Attribute setzen, keine Abhängigkeiten. */
export const THEME_SCRIPT = `(function(){try{var d=document.documentElement,s=localStorage.getItem("${SCHEME_KEY}"),c=localStorage.getItem("${CONTRAST_KEY}");if(s==="light"||s==="dark")d.setAttribute("data-theme",s);if(c==="more")d.setAttribute("data-contrast","more")}catch(e){}})();`;
