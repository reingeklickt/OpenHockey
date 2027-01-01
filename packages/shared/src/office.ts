/** M26: Büro-Pakete, die ein Verein als Vereinskonto anbinden kann. Die Namen bezeichnen nur das angebundene System. */
export const OFFICE_PROVIDERS = ["google", "microsoft"] as const;
export type OfficeProviderId = (typeof OFFICE_PROVIDERS)[number];
export const OFFICE_NAMES: Record<OfficeProviderId, string> = { google: "Google Workspace", microsoft: "Microsoft 365" };
export const isOfficeProvider = (v: string): v is OfficeProviderId => (OFFICE_PROVIDERS as readonly string[]).includes(v);

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DIRECTORY_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Domain (Google Workspace) bzw. Verzeichnis-ID (Microsoft 365) in der Form, in der sie verglichen wird; `null`, wenn sie nicht passt. */
export function officeDirectory(provider: OfficeProviderId, raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return (provider === "google" ? DOMAIN : DIRECTORY_ID).test(v) ? v : null;
}

/** So viele Tage vor dem Ablauf des Geheimnisses erfahren es die Admins. */
export const OFFICE_SECRET_WARN_DAYS = 30;
/** So lange gilt eine Anmeldung mit dem Vereinskonto, auch bei ständiger Nutzung. Steht auch im Löschkonzept. */
export const OFFICE_SESSION_HOURS = 24;
