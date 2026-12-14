import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
// M9: Schrift vom eigenen Server (OFL-1.1, keine Verbindung zu fremden Schriftdiensten), Tokens aus DESIGN.md.
import "@fontsource-variable/atkinson-hyperlegible-next";
import "./tokens.css";
import { Footer } from "../lib/Footer";
import { Providers } from "../lib/Providers";

export const metadata: Metadata = {
  title: "OpenHockey",
  icons: { icon: "/icons/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "OpenHockey", statusBarStyle: "default" },
};
// Standard-Vereinsfarbe; die Shell setzt nach dem Laden die Farbe des Vereins.
export const viewport: Viewport = { themeColor: "#0B5CAD", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body>
        <Providers>
          {children}
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
