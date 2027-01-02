import { NextResponse, type NextRequest } from "next/server";
import { csp } from "./csp.mjs";

/**
 * #480: Jede Seite bekommt eine eigene Zufallszahl (Nonce). Der Browser führt eingebettete Skripte nur aus, wenn sie diese Zahl tragen;
 * eingeschleuster Text wird damit auch dann kein Skript, wenn er einmal ungeschützt in einer Seite landet. Next liest die Zahl aus der
 * Kopfzeile der Anfrage und setzt sie an seine Skripte, `app/layout.tsx` an das Skript für das Farbschema.
 */
export function middleware(req: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const policy = csp(nonce);
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", policy);
  return res;
}

// Nur Seiten. Schnittstelle (große Uploads) und feste Dateien laufen nicht hier durch, ihre Regel steht in next.config.mjs.
export const config = { matcher: ["/((?!api/|_next/|icons/|sw\\.js$|apple-touch-icon\\.png$).*)"] };
