import type { Action } from "./permissions";

/**
 * Protokoll der Verwaltung: Nur diese Aktionen aus `audit_log` sieht ein Admin, nach Bereich geordnet. Bewusst eine Erlaubnisliste:
 * Zusagen, Anwesenheit, Einwilligungen, Gesundheit, Wellness, Belastung, Einschätzungen und Datenauskünfte von Familien
 * gehören nicht hinein, und eine neue Aktion bleibt unsichtbar, bis sie hier steht.
 */
export const ADMIN_AUDIT = {
  people: ["user:invite", "role:manage", "invitation:accept", "invitation:decline", "club:resend_admin_invite", "mfa:on", "mfa:off", "mfa:reset", "account:deactivate", "account:delete", "office:link", "office:unlink"],
  teams: ["season:manage", "team:manage", "player:manage", "squad:manage", "transfer:request", "transfer:decide"],
  club: ["club:create", "club:settings", "group:manage", "venue:manage", "partner:manage", "member:manage", "member:export"],
  privacy: ["privacy:request", "privacy:erase", "roster:export", "audit:export"],
} as const satisfies Record<string, readonly (Action | `invitation:${string}` | `mfa:${string}` | `account:${string}` | `club:${string}` | `roster:${string}` | `audit:${string}` | `office:${string}`)[]>;

export type AdminAuditCategory = keyof typeof ADMIN_AUDIT;
export type AdminAuditAction = (typeof ADMIN_AUDIT)[AdminAuditCategory][number];
export const ADMIN_AUDIT_CATEGORIES = Object.keys(ADMIN_AUDIT) as AdminAuditCategory[];

/** Ein Eintrag, wie ihn die Verwaltung zeigt: aufgelöste Namen, nie der gespeicherte Inhalt. */
export interface AdminAuditEntry {
  id: string;
  at: string;
  /** `null`: der Server selbst (z. B. Löschlauf) oder ein gelöschtes Konto. Bei einer abgelehnten Einladung der eingetragene Name. */
  actor: string | null;
  action: AdminAuditAction;
  op: string | null;
  /** `id` ist `null` bei Einladungen: Dort steht der eingetragene Name, nicht das Konto. */
  person: { id: string | null; name: string } | null;
  player: string | null;
  team: string | null;
  group: string | null;
  module: string | null;
  enabled: boolean | null;
  role: string | null;
  /** Zahl der Betroffenen bei Sammelaktionen. */
  count: number | null;
}
