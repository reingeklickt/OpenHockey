const api = process.env.API_URL ?? "http://localhost:3001";

/** @type {import('next').NextConfig} */
export default {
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
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      ],
    }];
  },
  async rewrites() {
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` }, // Better Auth
      { source: "/api/:path*", destination: `${api}/:path*` },
    ];
  },
};
