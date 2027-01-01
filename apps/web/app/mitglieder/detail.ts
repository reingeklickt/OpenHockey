import type { Gender } from "@openhockey/shared";
import type { Extra } from "./parts";

export interface Related { id: string; name: string }
export interface Period { id: string; validFrom: string; validTo: string | null }
/** Ein Eintrag mit allem, was seine Seite zeigt. Was änderbar ist, sagt der Server. */
export interface Detail {
  id: string; kind: "person" | "organization"; name: string; firstName: string | null; lastName: string | null; orgName: string | null; birthDate: string | null; minor: boolean; gender: Gender | null;
  street: string | null; postalCode: string | null; city: string | null; country: string; email: string | null; phone: string | null; memberNumber: string | null; hideAddress: boolean; extra: Extra;
  playerLinked: boolean;
  memberships: (Period & { typeId: string; type: string })[]; areas: (Period & { areaId: string; area: string })[]; labels: { labelId: string; name: string; until: string | null }[];
  guardians: Related[]; guardianOf: Related[]; family: { name: string; members: Related[] } | null;
  /** Nachweis aus Aufnahmeanträgen: wer wann zugestimmt hat. */ applications: { appliedAt: string; textVersion: number; confirmations: { name: string; guardian: boolean; at: string }[] }[];
  hasPurpose: boolean; deletesOn: string | null; today: string;
  canManage: boolean; canErase: boolean; canEditPerson: boolean; canLinkPlayer: boolean;
}
