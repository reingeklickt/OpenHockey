import type { Action } from "./permissions";

/**
 * Protokoll der Verwaltung: Nur diese Aktionen aus `audit_log` sieht ein Admin, nach Bereich geordnet. Bewusst eine Erlaubnisliste:
 * Zusagen, Anwesenheit, Einwilligungen, Gesundheit, Wellness, Belastung, Einschätzungen und Datenauskünfte von Familien
 * gehören nicht hinein, und eine neue Aktion bleibt unsichtbar, bis sie hier steht.
 */
export const ADMIN_AUDIT = {
  people: ["user:invite", "role:manage", "invitation:accept", "invitation:decline", "club:resend_admin_invite", "mfa:on", "mfa:off", "mfa:reset", "account:deactivate", "account:delete", "office:link", "office:unlink"],
  teams: ["season:manage", "team:manage", "player:manage", "squad:manage", "transfer:request", "transfer:decide"],
  club: ["club:create", "club:settings", "group:manage", "venue:manage", "partner:manage", "member:manage", "member:export", "finance:manage", "finance:bank"],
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
  /** Was sonst geändert wurde: Saison, Abteilung, neues Team, Halle, Partner, beide Teams eines Wechsels, Anschluss, Eintrag im Adressbuch, Art eines Imports. */
  object: string | null;
  module: string | null;
  enabled: boolean | null;
  role: string | null;
  /** Zahl der Betroffenen bei Sammelaktionen. */
  count: number | null;
}

/** Vorgänge, deren Satz schon alles sagt (z. B. „Vereinslogo geändert“), die nur eine Zahl nennen oder die jemand selbst ausgelöst hat. */
const SELF_EXPLANATORY: Partial<Record<AdminAuditAction, true | readonly string[]>> = {
  "invitation:accept": true, "invitation:decline": true, "audit:export": true, "member:export": true, "privacy:erase": ["address"],
  "club:settings": ["age-limit", "appearance", "logo", "logo_delete", "reminders", "consent-text", "former-review", "profile-settings", "wellness-settings", "video-settings", "test_club_import", "member-settings"],
  "player:manage": ["import"], "member:manage": ["adopt", "application:accept", "application:decline", "application:delete"],
  // Zahler stehen hier bewusst ohne Namen; wer was gezahlt hat, steht in den Finanzen selbst.
  "finance:manage": ["settings", "tax-status:add", "tax-status:delete", "fiscal-year:add", "fiscal-year:update", "fiscal-year:delete", "hold:confirm", "party:add", "party:update", "file:add", "payment:add", "payment:payout", "payment:allocate", "payment:release", "payment:reverse", "draft:add", "draft:update", "draft:delete"],
};

/** Ein Eintrag müsste ein Objekt nennen, tut es aber nicht: älter als die Angabe, die Person bzw. der Spieler ist anonymisiert, oder der Eintrag im Adressbuch ist gelöscht bzw. für den Betrachter nicht sichtbar. */
export function auditObjectMissing(e: AdminAuditEntry): boolean {
  const plain = SELF_EXPLANATORY[e.action];
  if (plain === true || plain?.includes(e.op ?? "") || (e.op?.startsWith("bulk") && e.count !== null)) return false;
  return !(e.person ?? e.player ?? e.team ?? e.group ?? e.module ?? e.object);
}
