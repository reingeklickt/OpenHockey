import type { Response } from "express";
import type { FinanceFileType } from "@openhockey/shared";

/** Art einer Belegdatei am Inhalt erkannt. `null`: nicht erlaubt. XML mit DOCTYPE oder ENTITY ist es nie (Angriff über externe Entitäten). */
export function fileType(data: Buffer, name: string): FinanceFileType | null {
  if (data.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.includes(0)) return null;
  const text = data.toString("utf8");
  if (/^\uFEFF?\s*<\?xml\s/.test(text)) return /<!(DOCTYPE|ENTITY)/i.test(text) ? null : "application/xml";
  return /\.csv$/i.test(name) && !/^\uFEFF?\s*</.test(text) ? "text/csv" : null;
}

/** Immer als Download: Der Browser soll eine fremde Datei nie auf unserer Adresse öffnen. */
export function sendFinanceFile(res: Response, name: string, mime: string, data: Buffer | string) {
  res.setHeader("Content-Type", mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime);
  res.setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^\w.-]+/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(data);
}
