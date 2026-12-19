import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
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

/** Sprache aus Cookie bzw. Browser (i18n/request.ts); `lang` liest auch `appLocale()` für Datums- und Zahlenformate. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider>
          <Providers>
            {children}
            <Footer />
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
