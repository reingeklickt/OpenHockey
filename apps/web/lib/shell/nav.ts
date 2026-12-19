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
  /** Steht in der Seitenleiste als Suchfeld oben statt als Eintrag. */
  search?: boolean;
  /** Steht in der Seitenleiste beim Namen unten statt in der Liste. */
  account?: boolean;
}

const always = () => true;
/** Konto gehört zu mindestens einem Verein; ohne Verein (z. B. archiviert nach Austritt) gibt es keinen Kalender (QA 16.12., ISSUE-001). */
const hasClub = (me: Me) => me.clubs.length > 0;
/** Trainerstab und Verein: sehen die späteren Leistungs-Bereiche als „bald“. */
const isStaff = (me: Me) => me.isAdmin || me.canManagePlayers || me.teams.some((t) => t.canCreateEvents);
/** Sieht den Kader mindestens eines aktiven Teams (Trainerstab, Admin, Kader); der Server prüft trotzdem selbst. */
const hasKader = (me: Me) => me.teams.some((t) => t.canViewNames && !t.archived);

/** Trainerstab und Verein mit Kaderzugriff bekommen „Heute“ und „Team“ statt „Termine“ und „Kontakte“ (Designkonzept 18.12.). */
const isCoachDesk = (me: Me) => isStaff(me) && hasKader(me);
const seesContacts = (me: Me) => me.modules.includes("contacts") && me.teams.some((t) => t.canViewContacts && !t.archived);
const seesGames = (me: Me) => me.modules.includes("games") && me.teams.some((t) => t.canManageGames || t.canRecordGames);

/**
 * Designkonzept „Eisfläche und Rückennummer“ (18.12.): sechs Kerneinträge (Heute, Kalender, Team, Spiele, Training, Mitteilungen),
 * darunter Leistung (nur Module) und Verein. Suche steht in der Seitenleiste oben bzw. in der Werkzeugleiste, „Mein Konto“ beim Namen.
 */
export const NAV: NavItem[] = [
  { section: "Bereiche", href: "/start", label: "Heute", icon: House, show: isCoachDesk, match: /^\/(start|me|events|teams)(\/|$)/, tab: true },
  { section: "Bereiche", href: "/me", label: "Termine", icon: CalendarDays, show: (m) => !isCoachDesk(m), match: /^\/(me|events|teams)(\/|$)/, tab: true },
  { section: "Bereiche", href: "/kalender", label: "Kalender", icon: CalendarRange, show: hasClub, tab: true },
  { section: "Bereiche", href: "/kader", label: "Team", icon: UsersRound, show: hasKader, match: /^\/(kader|spieler|kontakte)(\/|$)/, tab: true },
  // Ohne Kaderzugriff (z. B. Eltern mit freigegebener Kontaktliste) bleibt „Kontakte“ ein eigener Eintrag.
  { section: "Bereiche", href: "/kontakte", label: "Kontakte", icon: Contact, show: (m) => !hasKader(m) && seesContacts(m) },
  { section: "Bereiche", href: "/spiele", label: "Spiele", icon: Trophy, show: seesGames, match: /^\/(spiele|statistik)(\/|$)/ },
  // M15 Teil C: Statistik für alle im Team; wer „Spiele“ hat, erreicht sie dort über den Umschalter.
  { section: "Bereiche", href: "/statistik", label: "Statistik", icon: BarChart3, show: (m) => !seesGames(m) && m.modules.includes("games") && m.teams.length > 0 },
  { section: "Bereiche", href: "/training", label: "Training", icon: Dumbbell, show: (m) => m.modules.includes("training") && m.teams.some((t) => (t.canPlanTraining || t.canViewAttendance) && !t.archived) },
  // M12: bei Eltern der dritte Tab, beim Trainerstab der vierte.
  { section: "Bereiche", href: "/mitteilungen", label: "Mitteilungen", icon: Megaphone, show: (m) => hasClub(m) && m.modules.includes("announcements"), tab: true, badge: (m) => m.unreadAnnouncements },
  { section: "Bereiche", href: "/suche", label: "Suche", icon: Search, show: hasClub, search: true },
  // M16: Leistungstests, sobald das Modul an ist (Testkatalog; Testtage folgen); sonst wie bisher „bald“.
  { section: "Leistung", href: "/tests", label: "Tests", icon: ClipboardList, show: (m) => isStaff(m) && m.modules.includes("tests") },
  { section: "Leistung", href: "#", label: "Tests", icon: ClipboardList, show: (m) => isStaff(m) && !m.modules.includes("tests"), soon: true },
  { section: "Leistung", href: "#", label: "Gesundheit", icon: HeartPulse, show: isStaff, soon: true },
  { section: "Leistung", href: "#", label: "Scouting", icon: ScanSearch, show: isStaff, soon: true },
  { section: "Verein", href: "/verein", label: "Wer ist wer", icon: Network, show: (m) => m.canViewOrg },
  { section: "Verein", href: "/transfers", label: "Teamwechsel", icon: ArrowLeftRight, show: (m) => m.canTransfer },
  { section: "Verein", href: "/stammdaten", label: "Stammdaten", icon: Users, show: (m) => m.canManagePlayers, tab: true },
  { section: "Verein", href: "/saisonwechsel", label: "Saisonwechsel", icon: RefreshCw, show: (m) => m.canManagePlayers },
  { section: "Verein", href: "/admin", label: "Verwaltung", icon: UserCog, show: (m) => m.isAdmin, tab: true },
  { section: "Verein", href: "/gruppen", label: "Gruppen", icon: Landmark, show: (m) => m.canManageGroups },
  { section: "Verein", href: "/einstellungen", label: "Einstellungen", icon: SlidersHorizontal, show: (m) => m.isAdmin },
  // Am Rechner beim Namen unten in der Seitenleiste; am Handy Tab (Eltern) bzw. im Menü (Trainerstab).
  { section: "Bereiche", href: "/konto", label: "Mein Konto", icon: CircleUserRound, show: always, tab: true, account: true },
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

/** Unterseiten eines Navigationseintrags (Umschalter unter dem Seitentitel, nur wenn mindestens zwei sichtbar sind). */
export interface AreaTab { href: string; label: string; show: (me: Me) => boolean }
export const AREAS: Record<"team" | "spiele", AreaTab[]> = {
  team: [
    { href: "/kader", label: "Kader", show: hasKader },
    { href: "/kontakte", label: "Kontakte", show: seesContacts },
  ],
  spiele: [
    { href: "/spiele", label: "Spiele", show: seesGames },
    { href: "/statistik", label: "Statistik", show: (m) => m.modules.includes("games") && m.teams.length > 0 },
  ],
};
