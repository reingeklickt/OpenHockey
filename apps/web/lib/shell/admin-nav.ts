import { ArrowLeftRight, BellRing, Blocks, BookUser, Boxes, Building2, CalendarDays, CalendarSync, ClipboardList, Download, FlaskConical, Gauge, Handshake, HeartPulse, IdCard, KeyRound, LogIn, Network, Palette, Plug, ReceiptText, ScrollText, ShieldCheck, SlidersHorizontal, UsersRound, Watch, type LucideIcon } from "lucide-react";
import type { Me } from "../api";
import type { NavLabel } from "./nav";

/** Abschnitte der Verwaltung; Überschrift unter `verwaltungszentrale.abschnitt`. */
export const ADMIN_SECTIONS = ["start", "personen", "teams", "finanzen", "module", "verein", "system"] as const;

export interface AdminEntry {
  section: (typeof ADMIN_SECTIONS)[number];
  href: string;
  /** Schlüssel unter `nav.eintrag`; die Erklärung dazu steht unter `vereinsbereich.sub`. */
  label: NavLabel;
  /** Kürzerer Name in der Seitenleiste, wenn die Überschrift des Abschnitts ihn schon nennt („Überblick“ unter „Finanzen“). */
  short?: NavLabel;
  icon: LucideIcon;
  show: (me: Me) => boolean;
  /** Zahl der offenen Aufgaben, wie in der übrigen Navigation. */
  badge?: (me: Me) => number | null;
  badgeText?: "offen";
}

const admin = (m: Me) => m.isAdmin;
const withModule = (...ids: string[]) => (m: Me) => m.isAdmin && ids.some((id) => m.modules.includes(id));

/**
 * Die eine Liste der Verwaltung (docs/Verwaltung-Plan.md): Seitenleiste im Verwaltungsmodus, Übersicht, Sammelseite „Verein“ für
 * Kaderverantwortliche und Gruppen sowie die Suche lesen nur von hier. Einträge eines Moduls erscheinen nur, wenn es an ist.
 */
export const ADMIN_ENTRIES: AdminEntry[] = [
  { section: "start", href: "/verwaltung", label: "ueberblick", icon: Gauge, show: admin },
  { section: "personen", href: "/admin", label: "personen", icon: UsersRound, show: admin },
  { section: "personen", href: "/mitglieder", label: "mitglieder", icon: BookUser, show: (m) => !!m.canViewMembers, badge: (m) => m.memberTodo ?? null, badgeText: "offen" },
  { section: "personen", href: "/verwaltung/rollen", label: "rollen", icon: KeyRound, show: admin },
  { section: "personen", href: "/gruppen", label: "gruppen", icon: Network, show: (m) => m.canManageGroups },
  { section: "personen", href: "/verein", label: "werIstWer", icon: IdCard, show: (m) => m.canViewOrg },
  { section: "teams", href: "/stammdaten", label: "stammdaten", icon: ClipboardList, show: (m) => m.canManagePlayers },
  { section: "teams", href: "/transfers", label: "teamwechsel", icon: ArrowLeftRight, show: (m) => m.canTransfer },
  { section: "teams", href: "/saisonwechsel", label: "saisonwechsel", icon: CalendarSync, show: (m) => m.canManagePlayers },
  { section: "teams", href: "/import", label: "datenimport", icon: Download, show: admin },
  { section: "finanzen", href: "/finanzen", label: "finanzen", short: "ueberblick", icon: Gauge, show: (m) => !!m.canViewFinance || !!m.canBankFinance },
  { section: "finanzen", href: "/finanzen/rechnungen", label: "rechnungen", icon: ReceiptText, show: (m) => !!m.canViewFinance && m.modules.includes("invoices") },
  { section: "module", href: "/verwaltung/module", label: "module", icon: Boxes, show: admin },
  { section: "module", href: "/verwaltung/module/core", label: "erinnerungen", icon: BellRing, show: admin },
  { section: "module", href: "/verwaltung/module/venues", label: "hallen", icon: Building2, show: withModule("venues") },
  { section: "module", href: "/verwaltung/module/wellness", label: "wellness", icon: HeartPulse, show: withModule("wellness") },
  { section: "module", href: "/verwaltung/module/fitness", label: "fitnessdaten", icon: Watch, show: withModule("fitness") },
  { section: "module", href: "/verwaltung/module/connections", label: "anschluesse", icon: Plug, show: withModule("connections") },
  { section: "module", href: "/verwaltung/module/office", label: "vereinskonto", icon: LogIn, show: withModule("office") },
  { section: "module", href: "/verwaltung/module/office_calendar", label: "vereinskalender", icon: CalendarDays, show: withModule("office_calendar") },
  { section: "verein", href: "/verwaltung/auftritt", label: "auftritt", icon: Palette, show: admin },
  { section: "verein", href: "/verwaltung/regeln", label: "regeln", icon: SlidersHorizontal, show: admin },
  { section: "verein", href: "/partner", label: "partner", icon: Handshake, show: (m) => !!m.canViewPartners },
  { section: "system", href: "/verwaltung/datenschutz", label: "datenschutz", icon: ShieldCheck, show: admin },
  { section: "system", href: "/verwaltung/protokoll", label: "protokoll", icon: ScrollText, show: admin },
  { section: "system", href: "/verwaltung/erweiterungen", label: "erweiterungenVerwalten", icon: Blocks, show: admin },
  { section: "system", href: "/verwaltung/testverein", label: "testverein", icon: FlaskConical, show: admin },
];

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** Eintrag zur Adresse: Der längste passende gewinnt, sonst wäre auf jeder Modulseite auch „Überblick“ markiert. */
export function adminEntryAt(path: string): AdminEntry | null {
  return ADMIN_ENTRIES.filter((e) => under(path, e.href)).sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}
