import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
// M9: Schrift vom eigenen Server (OFL-1.1, keine Verbindung zu fremden Schriftdiensten), Tokens aus DESIGN.md.
import "@fontsource-variable/atkinson-hyperlegible-next";
import "./tokens.css";
import { Footer } from "../lib/Footer";
import { Providers } from "../lib/Providers";
import { BAR_COLOR, THEME_SCRIPT } from "../lib/theme";

export const metadata: Metadata = {
  title: "OpenHockey",
  icons: { icon: "/icons/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "OpenHockey", statusBarStyle: "default" },
};
// Theme 22.12.: Statusleiste in der Farbe der Grundfläche je Schema (ruhig, passt zur festen Werkzeugleiste); eigene Wahl setzt lib/theme.ts.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: BAR_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: BAR_COLOR.dark },
  ],
  colorScheme: "light dark", width: "device-width", initialScale: 1, viewportFit: "cover",
};

/** Sprache aus Cookie bzw. Browser (i18n/request.ts); `lang` liest auch `appLocale()` für Datums- und Zahlenformate. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    // suppressHydrationWarning: THEME_SCRIPT setzt data-theme/data-contrast vor React (Wahl unter „Mein Konto“ → Darstellung).
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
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
