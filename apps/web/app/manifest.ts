import type { MetadataRoute } from "next";

// Ein Manifest je Instanz, kein Vereinsbranding in V1.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OpenHockey",
    short_name: "OpenHockey",
    description: "Termine, Zusagen und Helferdienste für Eishockey-Teams",
    lang: "de",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1a5fb4",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
