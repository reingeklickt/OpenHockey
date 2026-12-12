import { createHash, randomBytes } from "node:crypto";

/** SHA-256 als Hex. Geheime Links (Einladungen, Kalender-Abo) liegen nur so in der Datenbank. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 32 Byte Zufall als base64url (43 Zeichen). */
export const newToken = () => randomBytes(32).toString("base64url");

/** Format eines Tokens aus `newToken`; alles andere wird ohne Datenbankabfrage abgewiesen. */
export const isTokenFormat = (v: string) => /^[A-Za-z0-9_-]{43}$/.test(v);
