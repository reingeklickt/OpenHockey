import { createHmac, timingSafeEqual } from "node:crypto";
import { VIDEO_TOKEN_TTL_MS } from "@openhockey/shared";

/**
 * v0.9.0 Teil L: Abspiel-Link. Kurzlebig (4 Stunden), signiert mit einem aus APP_SECRET abgeleiteten Schlüssel, gilt für genau
 * ein Video und eine Person, bei Clips nur für deren Zeitfenster (`s`/`t` in ms). Nicht in der Datenbank: Widerruf wirkt mit
 * dem Ablauf; die Rechte prüft die API beim Ausstellen. Ausnahme ist die Sperre nach einem Widerruf (#49): Sie gilt sofort, außer für
 * Links mit `m` (Person mit `video:manage`, die darüber entscheidet).
 */
export interface VideoTokenPayload { v: string; u: string; e: number; s?: number; t?: number; m?: true }

const key = (secret: string) => createHmac("sha256", secret).update("openhockey-video-v1").digest();

export function signVideoToken(secret: string, p: Omit<VideoTokenPayload, "e">, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...p, e: now + VIDEO_TOKEN_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", key(secret)).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyVideoToken(secret: string, token: string, now = Date.now()): VideoTokenPayload | null {
  if (token.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [body, sig] = token.split(".") as [string, string];
  const want = createHmac("sha256", key(secret)).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as VideoTokenPayload;
    if (typeof p.v !== "string" || typeof p.u !== "string" || typeof p.e !== "number" || p.e < now) return null;
    return p;
  } catch { return null; }
}
