import { PARTNER_KINDS, type PartnerKind } from "@openhockey/shared";
import de from "@openhockey/shared/messages/de.json";
import en from "@openhockey/shared/messages/en.json";

/**
 * Vorgeschlagene Arten, deren angezeigter Name (de oder en) ein Wort enthält, das so beginnt. Die Datenbank kennt nur den Schlüssel
 * („supplier“), gesucht wird aber, was auf der Seite steht („Ausrüster“). Eigene Arten stehen wörtlich in der Datenbank.
 */
export function partnerKindsNamed(q: string): PartnerKind[] {
  const needle = ` ${q.trim().toLowerCase()}`;
  return PARTNER_KINDS.filter((k) => [de, en].some((m) => ` ${m.partner.partnerArt[k].toLowerCase()}`.includes(needle)));
}
