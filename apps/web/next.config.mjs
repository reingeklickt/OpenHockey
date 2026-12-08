const api = process.env.API_URL ?? "http://localhost:3001";

/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  transpilePackages: ["@openhockey/shared"],
  // Browser spricht nur mit dem Web-Server, Cookies bleiben same-origin.
  async rewrites() {
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` }, // Better Auth
      { source: "/api/:path*", destination: `${api}/:path*` },
    ];
  },
};
