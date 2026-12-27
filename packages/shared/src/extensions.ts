import { z } from "zod";
import type { ActorContext } from "./permissions";

/**
 * #56 Erweiterungen von außen (docs/Erweiterungen.md). Eine Erweiterung ist ein eigener Dienst neben OpenHockey, kein Code im
 * selben Prozess: Nur so bleiben Rechte, Trennung der Vereine und Datenbank unter Kontrolle des Kerns. Der Betreiber legt die Beschreibung
 * (`extension.json`) ab, jeder Verein schaltet selbst ein und bestätigt genau die Daten, die sie lesen darf.
 */
export const EXTENSION_API_VERSION = 1;

/** Was eine Erweiterung lesen darf. Sensible Bereiche (Gesundheit, Wellness, Video, Kontakte, Geburtsdaten) gibt es bewusst nicht. */
export const EXTENSION_SCOPES = ["teams:read", "events:read", "players:read"] as const;
export type ExtensionScope = (typeof EXTENSION_SCOPES)[number];

/** Wer die Seite der Erweiterung öffnen darf. */
export const EXTENSION_AUDIENCES = ["admins", "staff", "members"] as const;
export type ExtensionAudience = (typeof EXTENSION_AUDIENCES)[number];

/** Mit AGPL-3.0 vereinbare freie Lizenzen (SPDX-Kennungen). Quelloffen mit Einschränkungen (BUSL, SSPL, Commons Clause) gehört nicht dazu. */
export const EXTENSION_LICENSES = [
  "0BSD", "AGPL-3.0-only", "AGPL-3.0-or-later", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "GPL-3.0-only", "GPL-3.0-or-later", "ISC",
  "LGPL-2.1-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later", "MIT", "MPL-2.0",
] as const;

const text = (max: number) => z.object({ de: z.string().trim().min(1).max(max), en: z.string().trim().min(1).max(max) }).strict();
const loopback = (h: string) => h === "localhost" || h === "127.0.0.1";
const url = (ok: (u: URL) => boolean) => z.string().max(500).refine((v) => { try { const u = new URL(v); return !u.username && !u.password && !u.hash && ok(u); } catch { return false; } });

export const extensionManifestSchema = z.object({
  openhockey: z.literal(EXTENSION_API_VERSION),
  key: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  version: z.string().trim().min(1).max(40),
  name: text(60),
  description: text(400),
  license: z.enum(EXTENSION_LICENSES),
  /** Adresse des Quellcodes. */
  source: url((u) => u.protocol === "https:"),
  /** Adresse des Dienstes für Meldungen von OpenHockey: https, oder http im eigenen Rechner bzw. Compose-Netz (Name ohne Punkt). */
  service: url((u) => !u.search && (u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "127.0.0.1" || /^[a-z][a-z0-9_-]*$/i.test(u.hostname))))),
  /** Seite für Menschen, geöffnet aus OpenHockey. Fehlt sie, arbeitet die Erweiterung nur im Hintergrund. */
  page: z.object({ url: url((u) => u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname))), audience: z.enum(EXTENSION_AUDIENCES) }).strict().optional(),
  scopes: z.array(z.enum(EXTENSION_SCOPES)).max(EXTENSION_SCOPES.length).refine((v) => new Set(v).size === v.length),
  /** Angaben fürs Löschkonzept des Vereins: was die Erweiterung selbst speichert und wie lange höchstens (0 = nichts). */
  privacy: z.object({ stores: text(600), retentionDays: z.number().int().min(0).max(3650) }).strict(),
}).strict();
export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;

/** Darf die Person die Seite einer Erweiterung mit dieser Zielgruppe öffnen? */
export function mayOpenExtension(a: Pick<ActorContext, "clubRoles" | "staff" | "mfaMissing">, audience: ExtensionAudience): boolean {
  if (audience === "members") return true;
  const roles = a.clubRoles.filter((r) => r !== "admin" || !a.mfaMissing); // #324: ohne zweiten Faktor ruht die Admin-Rolle
  if (roles.includes("admin")) return true;
  return audience === "staff" && (a.staff.length > 0 || roles.length > 0);
}
