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
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const api = process.env.API_URL ?? "http://localhost:3001";

/** @type {import('next').NextConfig} */
export default withNextIntl({
  output: "standalone",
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
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      ],
    }];
  },
  async redirects() {
    return [{ source: "/login", destination: "/", permanent: false }];
  },
  async rewrites() {
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` }, // Better Auth
      { source: "/api/:path*", destination: `${api}/:path*` },
    ];
  },
});
