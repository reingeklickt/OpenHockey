import { LinkifyIt } from "linkify-it";

/**
 * M12: Links in reinem Text erkennen (Mitteilungen). Nur http(s) und mailto; kein HTML, kein Markdown.
 * Erkennung über linkify-it (MIT), die Ausgabe sind Textstücke, die React als Text bzw. <a> rendert.
 */
const linkify = new LinkifyIt({ fuzzyLink: true }).add("ftp:", null).add("//", null);
const SAFE = /^(https?|mailto):/i;

export interface TextPart { text: string; href?: string }

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of linkify.match(text) ?? []) {
    if (!SAFE.test(m.url)) continue;
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ text: m.raw, href: m.url });
    at = m.lastIndex;
  }
  if (at < text.length || parts.length === 0) parts.push({ text: text.slice(at) });
  return parts;
}
