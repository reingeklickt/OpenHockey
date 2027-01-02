/** Antwort von `GET /admin/status`. */
export interface AdminStatus {
  todo: Record<"failedMails" | "erasureRequests" | "transfers" | "memberRequests" | "expiredInvitations" | "teamsWithoutStaff" | "reviewDue" | "adminsWithoutTwoFactor" | "singleAdmin", number>;
  people: { total: number; invited: number };
  teams: number;
  players: number;
  modules: { on: number; all: number };
  privacy: { consentText: boolean; formerReviewMonths: number | null; auditDays: number; auditProofYears: number; sensitiveModules: string[]; twoFactorRequired: boolean; admins: number; adminsWithoutTwoFactor: number };
}
