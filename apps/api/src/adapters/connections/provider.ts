import type { z } from "zod";
import type { ConnectionCredentialKey, ConnectionCredentials, RemoteGame, RemoteTeam } from "@openhockey/shared";
import { CloudAuthError, CloudUnavailableError } from "../errors";

/**
 * M23 Teil B: austauschbare Schnittstelle zu einem fremden System (docs/M23-Plan.md). Ein neuer Anbieter ist eine Datei in diesem Ordner,
 * die in das neutrale Format übersetzt, und eine Zeile in `connectionProviders`. Regeln für jeden Anbieter:
 * - Adressen stehen fest im Code, Anfragen laufen über `getJson`.
 * - Nur lesen. Nach außen gehen Zugangsdaten, Wettbewerb und Team, nie Personendaten.
 * - Gegner bleiben Teamnamen; Personen anderer Vereine verwirft der Anbieter schon beim Übersetzen.
 * - Zeiten ohne Zone gelten in der Zone des Vereins (`localToUtc`).
 */
export interface ConnectionProvider {
  readonly id: string;
  /** Name des Systems, wie ihn Admins kennen. */
  readonly name: string;
  readonly credentials: readonly ConnectionCredentialKey[];
  /** Der Betreiber verlangt eine schriftliche Bestätigung (z. B. der Liga), bevor Daten abgerufen werden dürfen. */
  readonly needsApproval: boolean;
  /** Teams eines Wettbewerbs, zum Zuordnen. */
  listTeams(c: ConnectionCredentials, competitionId: string): Promise<RemoteTeam[]>;
  /** Fehlt eine Datenart, kann der Anbieter sie nicht liefern. */
  readonly read: {
    games?(c: ConnectionCredentials, team: RemoteTeamRef, tz: string): Promise<RemoteGame[]>;
  };
}
export interface RemoteTeamRef { competitionId: string; teamId: string }
export type ConnectionProviders = ReadonlyMap<string, ConnectionProvider>;

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;

/** Wartezeit aus `Retry-After` (Sekunden oder Datum), sonst null. */
export function retryAfter(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  const ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** Holt JSON und prüft es. Weiterleitungen, Antworten über 5 MB und unerwarteter Aufbau sind Störungen. Inhalte kommen nie in die Meldung. */
export async function getJson<T extends z.ZodType>(url: URL, headers: Record<string, string>, schema: T): Promise<z.output<T>> {
  let res: Response, text: string;
  try {
    res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...headers } });
    text = res.ok ? await readLimited(res) : "";
    if (!res.ok) await res.body?.cancel();
  } catch (e) {
    if (e instanceof CloudUnavailableError) throw e;
    // Nur die Art des Fehlers: Die Meldung könnte die Adresse samt Schlüssel enthalten.
    throw new CloudUnavailableError(`${url.pathname}: ${e instanceof Error ? e.name : "Fehler"}`);
  }
  if (res.status === 401 || res.status === 403) throw new CloudAuthError(`${url.pathname}: ${res.status}`);
  if (!res.ok) throw new CloudUnavailableError(`${url.pathname}: ${res.status}`, retryAfter(res.headers.get("retry-after")));
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new CloudUnavailableError(`${url.pathname}: kein JSON`); }
  const r = schema.safeParse(body);
  if (!r.success) throw new CloudUnavailableError(`${url.pathname}: unerwartete Antwort (${r.error.issues[0]?.path.join(".")})`);
  return r.data;
}

export async function readLimited(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new CloudUnavailableError(`${new URL(res.url).pathname}: Antwort zu groß`);
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString("utf8");
}
