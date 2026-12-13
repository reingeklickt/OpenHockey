import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Footer } from "../lib/Footer";

export const metadata: Metadata = {
  title: "OpenHockey",
  icons: { icon: "/icons/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "OpenHockey", statusBarStyle: "default" },
};
export const viewport: Viewport = { themeColor: "#1a5fb4", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "1rem auto", padding: "0 1rem", lineHeight: 1.4 }}>
        {children}
        <Footer />
      </body>
    </html>
  );
}
