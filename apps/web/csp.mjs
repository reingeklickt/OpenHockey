const dev = process.env.NODE_ENV !== "production";

/**
 * Content-Security-Policy. Mit Nonce für Seiten (middleware.ts), ohne für Schnittstelle und feste Dateien (next.config.mjs), dort laufen
 * keine eingebetteten Skripte. `eval` braucht nur der Dev-Modus.
 */
export const csp = (nonce) => [
  "default-src 'self'",
  `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", // blob: für Übungsbilder (M13, mit Vereins-Header geladen)
  "connect-src 'self'",
  "media-src 'self' blob:", // v0.9.0 Teil L: Videos (hls.js spielt über Media Source mit blob:-Adressen)
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
