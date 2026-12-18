import { ArrowLeftRight, BarChart3, Trophy, Landmark, Megaphone, ScanSearch, Network, Contact, CalendarDays, CalendarRange, House, UsersRound, CircleUserRound, ClipboardList, Dumbbell, HeartPulse, RefreshCw, Search, SlidersHorizontal, UserCog, Users, type LucideIcon } from "lucide-react";
import type { Me } from "../api";

/**
 * Die eine Liste der Navigation (M9). Seitenleiste, Tab-Leiste und Menü lesen nur von hier.
 * `show` blendet nur aus; ob jemand eine Seite wirklich sehen darf, prüft immer der Server.
 * `soon`: Bereich kommt später, bleibt aber sichtbar (ausgegraut), damit sich der Aufbau nicht ändert.
 */
export interface NavItem {
  section: "Bereiche" | "Leistung" | "Verein";
  href: string;
  label: string;
  icon: LucideIcon;
  show: (me: Me) => boolean;
  /** Gehört zu diesem Eintrag (für die Markierung „Du bist hier“). */
  match?: RegExp;
  /** In der Tab-Leiste am Handy (höchstens 4), sonst im Menü. */
  tab?: boolean;
  soon?: boolean;
  /** M12: kleine Zahl am Eintrag (z. B. ungelesene Mitteilungen); 0 oder null = keine. */
  badge?: (me: Me) => number | null;
}

const always = () => true;
/** Konto gehört zu mindestens einem Verein; ohne Verein (z. B. archiviert nach Austritt) gibt es keinen Kalender (QA 16.12., ISSUE-001). */
const hasClub = (me: Me) => me.clubs.length > 0;
/** Trainerstab und Verein: sehen die späteren Leistungs-Bereiche als „bald“. */
const isStaff = (me: Me) => me.isAdmin || me.canManagePlayers || me.teams.some((t) => t.canCreateEvents);
/** Sieht den Kader mindestens eines aktiven Teams (Trainerstab, Admin, Kader); der Server prüft trotzdem selbst. */
const hasKader = (me: Me) => me.teams.some((t) => t.canViewNames && !t.archived);

export const NAV: NavItem[] = [
  { section: "Bereiche", href: "/start", label: "Start", icon: House, show: (m) => isStaff(m) && hasKader(m), tab: true },
  { section: "Bereiche", href: "/me", label: "Termine", icon: CalendarDays, show: always, match: /^\/(me|events|teams)(\/|$)/, tab: true },
  { section: "Bereiche", href: "/kalender", label: "Kalender", icon: CalendarRange, show: hasClub, tab: true },
  { section: "Bereiche", href: "/kader", label: "Kader", icon: UsersRound, show: hasKader, match: /^\/(kader|spieler)(\/|$)/, tab: true },
  // M12: nach Kader, damit der Trainerstab seine vier Tabs behält; bei Eltern ist es der dritte Tab.
  { section: "Bereiche", href: "/mitteilungen", label: "Mitteilungen", icon: Megaphone, show: (m) => hasClub(m) && m.modules.includes("announcements"), tab: true, badge: (m) => m.unreadAnnouncements },
  { section: "Bereiche", href: "/suche", label: "Suche", icon: Search, show: hasClub },
  { section: "Bereiche", href: "/kontakte", label: "Kontakte", icon: Contact, show: (m) => m.modules.includes("contacts") && m.teams.some((t) => t.canViewContacts && !t.archived) },
  { section: "Verein", href: "/verein", label: "Wer ist wer", icon: Network, show: (m) => m.canViewOrg },
  { section: "Bereiche", href: "/transfers", label: "Teamwechsel", icon: ArrowLeftRight, show: (m) => m.canTransfer },
  // M13: Trainingsplanung und Berichte für alle, die in einem Team Training planen oder Anwesenheit sehen.
  { section: "Leistung", href: "/training", label: "Training", icon: Dumbbell, show: (m) => m.modules.includes("training") && m.teams.some((t) => (t.canPlanTraining || t.canViewAttendance) && !t.archived) },
  // M15 Teil C: Statistik aus den beendeten Spielen für alle im Team (Namen je nach Team-Schalter, prüft der Server).
  { section: "Leistung", href: "/spiele", label: "Spiele", icon: Trophy, show: (m) => m.modules.includes("games") && m.teams.some((t) => t.canManageGames || t.canRecordGames), match: /^\/spiele(\/|$)/ },
  { section: "Leistung", href: "/statistik", label: "Statistik", icon: BarChart3, show: (m) => m.modules.includes("games") && m.teams.length > 0 },
  { section: "Leistung", href: "#", label: "Tests", icon: ClipboardList, show: isStaff, soon: true },
  { section: "Leistung", href: "#", label: "Gesundheit", icon: HeartPulse, show: isStaff, soon: true },
  { section: "Leistung", href: "#", label: "Scouting", icon: ScanSearch, show: isStaff, soon: true },
  { section: "Verein", href: "/stammdaten", label: "Stammdaten", icon: Users, show: (m) => m.canManagePlayers, tab: true },
  { section: "Verein", href: "/saisonwechsel", label: "Saisonwechsel", icon: RefreshCw, show: (m) => m.canManagePlayers },
  { section: "Verein", href: "/admin", label: "Verwaltung", icon: UserCog, show: (m) => m.isAdmin, tab: true },
  { section: "Verein", href: "/gruppen", label: "Gruppen", icon: Landmark, show: (m) => m.canManageGroups },
  { section: "Verein", href: "/einstellungen", label: "Einstellungen", icon: SlidersHorizontal, show: (m) => m.isAdmin },
  // Zuletzt, damit es beim Trainerstab (4 Tabs) ins Menü rutscht, bei Eltern aber als Tab erscheint.
  { section: "Bereiche", href: "/konto", label: "Mein Konto", icon: CircleUserRound, show: always, tab: true },
];

export const SECTIONS = ["Bereiche", "Leistung", "Verein"] as const;

export function isActive(item: NavItem, path: string): boolean {
  if (item.soon) return false;
  return item.match ? item.match.test(path) : path === item.href || path.startsWith(`${item.href}/`);
}

export function visibleNav(me: Me | null): NavItem[] {
  // Vor dem Laden nur „Termine“, damit die Leiste nicht springt und nichts Unerlaubtes kurz aufblitzt.
  return me ? NAV.filter((i) => i.show(me)) : NAV.filter((i) => i.href === "/me");
}
