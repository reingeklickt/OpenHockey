import { VIDEO_TOKEN_TTL_MS } from "@openhockey/shared";

/** #483: Ab diesem Alter holt sich der Player einen neuen Abspiel-Link, bevor der alte abläuft. */
export const RENEW_AFTER_MS = VIDEO_TOKEN_TTL_MS * 0.75;
const TOKEN = /\/video-files\/[^/]+\//;

/** Adresse einer Videodatei mit dem Schlüssel aus `src`: gleiche Datei, neuer Abspiel-Link. */
export function withTokenOf(url: string, src: string): string {
  const fresh = TOKEN.exec(src)?.[0];
  return fresh ? url.replace(TOKEN, () => fresh) : url;
}
