import type { ReactNode } from "react";

export const metadata = { title: "OpenHockey" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "1rem auto", padding: "0 1rem", lineHeight: 1.4 }}>
        {children}
      </body>
    </html>
  );
}
