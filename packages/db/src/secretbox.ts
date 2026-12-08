import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error("APP_SECRET fehlt oder ist zu kurz (mind. 16 Zeichen).");
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM. Format: v1:<iv>:<tag>:<ciphertext>, alles base64. */
export function encryptSecret(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(boxed: string, secret: string): string {
  const [v, iv, tag, enc] = boxed.split(":");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Unbekanntes Format.");
  const d = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

export function maskSecret(plain: string): string {
  return plain.length <= 4 ? "****" : `****${plain.slice(-4)}`;
}
