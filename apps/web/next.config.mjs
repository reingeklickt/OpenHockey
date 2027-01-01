import createNextIntlPlugin from "next-intl/plugin";

// Mehrsprachigkeit: Sprache und Texte je Anfrage aus i18n/request.ts.
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const dev = process.env.NODE_ENV !== "production";
// Next braucht inline-Skripte für die Hydration; eval nur im Dev-Modus.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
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
// #484: Gerätefunktionen, die OpenHockey nie braucht. Ohne Eintrag bleiben Vollbild, Zwischenablage und Abspielen für die eigene Seite erlaubt.
const permissions = ["accelerometer", "bluetooth", "camera", "display-capture", "geolocation", "gyroscope", "hid", "magnetometer", "microphone", "midi", "payment", "serial", "usb"]
  .map((f) => `${f}=()`).join(", ");
const api = process.env.API_URL ?? "http://localhost:3001";

/** @type {import('next').NextConfig} */
export default withNextIntl({
  output: "standalone",
  // Lint läuft für das ganze Repo mit `pnpm lint` (eigener CI-Schritt); der Build kennt eslint-suppressions.json nicht.
  eslint: { ignoreDuringBuilds: true },
  transpilePackages: ["@openhockey/shared"],
  // Browser spricht nur mit dem Web-Server, Cookies bleiben same-origin.
  poweredByHeader: false,
  async headers() {
    return [{
      // Der Service Worker darf nie aus dem Cache kommen, sonst kommen Updates nicht an.
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Type", value: "text/javascript; charset=utf-8" },
      ],
    }, {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: permissions },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      ],
    }];
  },
  async redirects() {
    return [{ source: "/login", destination: "/", permanent: false }];
  },
  // v0.9.0 Teil K: Video-Upload in Teilen über den Proxy; ein Teil darf bei langsamer Leitung länger als 30 s dauern.
  experimental: { proxyTimeout: 300_000 },
  async rewrites() {
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` }, // Better Auth
      { source: "/api/:path*", destination: `${api}/:path*` },
    ];
  },
});
