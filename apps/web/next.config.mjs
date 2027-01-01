import createNextIntlPlugin from "next-intl/plugin";
import { csp } from "./csp.mjs";

// Mehrsprachigkeit: Sprache und Texte je Anfrage aus i18n/request.ts.
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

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
    },
    // Seiten bekommen ihre Regel mit Nonce aus middleware.ts. Antworten unter /api/ setzt die API selbst, Next ergänzt dort keine Kopfzeilen.
    ...["/_next/:path*", "/icons/:path*", "/sw.js"].map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: csp() }] })),
    {
      source: "/:path*",
      headers: [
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
