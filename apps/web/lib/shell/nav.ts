import { ArrowLeftRight, BarChart3, Trophy, Landmark, Megaphone, ScanSearch, Network, Contact, CalendarDays, CalendarRange, House, UsersRound, CircleUserRound, ClipboardList, ClipboardCheck, Dumbbell, Film, HeartPulse, Tent, RefreshCw, Search, SlidersHorizontal, UserCog, Users, type LucideIcon } from "lucide-react";
import type { Messages } from "next-intl";
import type { Me } from "../api";

/** Abschnitte der Seitenleiste; Überschrift unter `nav.abschnitt` in den Sprachdateien. */
export const SECTIONS = ["bereiche", "leistung", "verein"] as const;
export type NavLabel = keyof Messages["nav"]["eintrag"];

/**
 * Die eine Liste der Navigation (M9). Seitenleiste, Tab-Leiste und Menü lesen nur von hier.
 * `show` blendet nur aus; ob jemand eine Seite wirklich sehen darf, prüft immer der Server.
 * `soon`: Bereich kommt später, bleibt aber sichtbar (ausgegraut), damit sich der Aufbau nicht ändert.
 */
export interface NavItem {
  section: (typeof SECTIONS)[number];
  href: string;
  /** Schlüssel unter `nav.eintrag` in den Sprachdateien. */
  label: NavLabel;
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
  { section: "bereiche", href: "/start", label: "heute", icon: House, show: isCoachDesk, match: /^\/(start|me|events|teams)(\/|$)/, tab: true },
  { section: "bereiche", href: "/me", label: "termine", icon: CalendarDays, show: (m) => !isCoachDesk(m), match: /^\/(me|events|teams)(\/|$)/, tab: true },
  { section: "bereiche", href: "/kalender", label: "kalender", icon: CalendarRange, show: hasClub, tab: true },
  { section: "bereiche", href: "/kader", label: "team", icon: UsersRound, show: hasKader, match: /^\/(kader|spieler|kontakte)(\/|$)/, tab: true },
  // Ohne Kaderzugriff (z. B. Eltern mit freigegebener Kontaktliste) bleibt „Kontakte“ ein eigener Eintrag.
  { section: "bereiche", href: "/kontakte", label: "kontakte", icon: Contact, show: (m) => !hasKader(m) && seesContacts(m) },
  { section: "bereiche", href: "/spiele", label: "spiele", icon: Trophy, show: seesGames, match: /^\/(spiele|statistik)(\/|$)/ },
  // M15 Teil C: Statistik für alle im Team; wer „Spiele“ hat, erreicht sie dort über den Umschalter.
  { section: "bereiche", href: "/statistik", label: "statistik", icon: BarChart3, show: (m) => !seesGames(m) && m.modules.includes("games") && m.teams.length > 0 },
  { section: "bereiche", href: "/training", label: "training", icon: Dumbbell, show: (m) => m.modules.includes("training") && m.teams.some((t) => (t.canPlanTraining || t.canViewAttendance) && !t.archived) },
  // M12: bei Eltern der dritte Tab, beim Trainerstab der vierte.
  { section: "bereiche", href: "/mitteilungen", label: "mitteilungen", icon: Megaphone, show: (m) => hasClub(m) && m.modules.includes("announcements"), tab: true, badge: (m) => m.unreadAnnouncements },
  // v0.9.0 Teil D: Fragebögen für alle im Team (Antworten) und den Trainerstab (Auswertung).
  { section: "bereiche", href: "/umfragen", label: "umfragen", icon: ClipboardCheck, show: (m) => m.modules.includes("surveys") && m.teams.length > 0 },
  // #93: Maßnahmen über mehrere Teams für Verantwortliche und Trainerstab, für Spieler und Eltern nur mit eigener Teilnahme.
  { section: "bereiche", href: "/massnahmen", label: "massnahmen", icon: Tent, show: (m) => m.modules.includes("measures") && (!!m.canManageMeasures || (isStaff(m) && hasKader(m)) || (m.upcomingMeasures ?? 0) > 0) },
  { section: "bereiche", href: "/suche", label: "suche", icon: Search, show: hasClub, search: true },
  // M16: Leistungstests, sobald das Modul an ist (Testkatalog; Testtage folgen); sonst wie bisher „bald“.
  { section: "leistung", href: "/tests", label: "tests", icon: ClipboardList, show: (m) => isStaff(m) && m.modules.includes("tests") },
  // M16 Teil C: Spieler und Eltern sehen den Teamvergleich (eigene Werte; das ganze Team nur mit Freigabe des Trainerstabs).
  { section: "bereiche", href: "/tests/vergleich", label: "tests", icon: ClipboardList, show: (m) => !isStaff(m) && m.modules.includes("tests") && m.teams.length > 0 },
  { section: "leistung", href: "#", label: "tests", icon: ClipboardList, show: (m) => isStaff(m) && !m.modules.includes("tests"), soon: true },
  // v0.9.0 Teil J: Gesundheit für alle mit Spielfähigkeit oder Details in einem Team; Betroffene finden ihre Daten unter Mein Konto.
  { section: "leistung", href: "/gesundheit", label: "gesundheit", icon: HeartPulse, show: (m) => m.modules.includes("health") && m.teams.some((t) => t.canViewHealthStatus) },
  { section: "leistung", href: "#", label: "gesundheit", icon: HeartPulse, show: (m) => isStaff(m) && !m.modules.includes("health"), soon: true },
  // v0.9.0 Teil K–M: Video für alle im Team (Trainerstab: Videos des Teams, Spieler und Eltern: was mit ihnen geteilt ist).
  { section: "leistung", href: "/video", label: "video", icon: Film, show: (m) => m.modules.includes("video") && m.teams.length > 0 },
  { section: "leistung", href: "#", label: "video", icon: Film, show: (m) => isStaff(m) && !m.modules.includes("video"), soon: true },
  { section: "leistung", href: "#", label: "scouting", icon: ScanSearch, show: isStaff, soon: true },
  { section: "verein", href: "/verein", label: "werIstWer", icon: Network, show: (m) => m.canViewOrg },
  { section: "verein", href: "/transfers", label: "teamwechsel", icon: ArrowLeftRight, show: (m) => m.canTransfer },
  { section: "verein", href: "/stammdaten", label: "stammdaten", icon: Users, show: (m) => m.canManagePlayers, tab: true },
  { section: "verein", href: "/saisonwechsel", label: "saisonwechsel", icon: RefreshCw, show: (m) => m.canManagePlayers },
  { section: "verein", href: "/admin", label: "verwaltung", icon: UserCog, show: (m) => m.isAdmin, tab: true },
  { section: "verein", href: "/gruppen", label: "gruppen", icon: Landmark, show: (m) => m.canManageGroups },
  { section: "verein", href: "/einstellungen", label: "einstellungen", icon: SlidersHorizontal, show: (m) => m.isAdmin },
  // Am Rechner beim Namen unten in der Seitenleiste; am Handy Tab (Eltern) bzw. im Menü (Trainerstab).
  { section: "bereiche", href: "/konto", label: "meinKonto", icon: CircleUserRound, show: always, tab: true, account: true },
];


export function isActive(item: NavItem, path: string): boolean {
  if (item.soon) return false;
  return item.match ? item.match.test(path) : path === item.href || path.startsWith(`${item.href}/`);
}

export function visibleNav(me: Me | null): NavItem[] {
  // Vor dem Laden nur „Termine“, damit die Leiste nicht springt und nichts Unerlaubtes kurz aufblitzt.
  return me ? NAV.filter((i) => i.show(me)) : NAV.filter((i) => i.href === "/me");
}

/** Unterseiten eines Navigationseintrags (Umschalter unter dem Seitentitel, nur wenn mindestens zwei sichtbar sind). */
export interface AreaTab { href: string; label: NavLabel; show: (me: Me) => boolean }
export const AREAS: Record<"team" | "spiele", AreaTab[]> = {
  team: [
    { href: "/kader", label: "kader", show: hasKader },
    { href: "/kontakte", label: "kontakte", show: seesContacts },
  ],
  spiele: [
    { href: "/spiele", label: "spiele", show: seesGames },
    { href: "/statistik", label: "statistik", show: (m) => m.modules.includes("games") && m.teams.length > 0 },
  ],
};
