import { Activity, BarChart3, Trophy, Landmark, Settings, Megaphone, CalendarDays, CalendarRange, House, UsersRound, CircleUserRound, ClipboardCheck, Dumbbell, Blocks, Search, type LucideIcon } from "lucide-react";
import type { Messages } from "next-intl";
import type { Me } from "../api";
import { ADMIN_ENTRIES } from "./admin-nav";

/** Abschnitte der Seitenleiste; Überschrift unter `nav.abschnitt` in den Sprachdateien. */
export const SECTIONS = ["bereiche", "leistung", "verein"] as const;
export type NavLabel = keyof Messages["nav"]["eintrag"];

/**
 * Die eine Liste der Navigation (M9). Seitenleiste, Tab-Leiste und Menü lesen nur von hier.
 * `show` blendet nur aus; ob jemand eine Seite wirklich sehen darf, prüft immer der Server.
 * `soon`: Bereich kommt später (seit der Vereinfachung 21.12. nicht mehr benutzt; ausgeschaltete Module erscheinen nicht).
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
  /** Wort zur Zahl für Screenreader, sonst „ungelesen“. */
  badgeText?: "offen";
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

/**
 * Trainerstab und Verein mit Kaderzugriff bekommen „Heute“ und „Team“ statt „Termine“ und „Kontakte“ (Designkonzept 18.12.).
 * Wer den Verein verwaltet, braucht dafür kein Team: In einem neuen Verein fehlte sonst „Verein“ und damit der Weg zu Stammdaten.
 */
const isCoachDesk = (me: Me) => me.isAdmin || me.canManagePlayers || (isStaff(me) && hasKader(me));
const seesContacts = (me: Me) => me.modules.includes("contacts") && me.teams.some((t) => t.canViewContacts && !t.archived);
const seesGames = (me: Me) => me.modules.includes("games") && me.teams.some((t) => t.canManageGames || t.canRecordGames);

/** Leistungsbereiche (Wellness, Belastung, Tests, Gesundheit, Video, Fitnessdaten, Einschätzungen), die der Verein eingeschaltet hat. */
const PERFORMANCE = ["wellness", "load", "tests", "health", "video", "fitness", "assessments"] as const;
const hasPerformance = (me: Me) => PERFORMANCE.some((m) => me.modules.includes(m));
/** Sieht „Leistung“: Trainerstab mit einem Leistungsbereich, oder wer über eine Gruppe Gesundheit sieht (Physio) oder Einschätzungen schreibt. */
const seesPerformance = (me: Me) => (isCoachDesk(me) && hasPerformance(me)) || (me.modules.includes("health") && me.teams.some((t) => t.canViewHealthStatus))
  || (me.modules.includes("assessments") && me.teams.some((t) => t.canManageAssessments && !t.archived));
const seesMeasures = (m: Me) => m.modules.includes("measures") && (!!m.canManageMeasures || isCoachDesk(m) || (m.upcomingMeasures ?? 0) > 0);
const seesSurveys = (m: Me) => m.modules.includes("surveys") && m.teams.length > 0;
const seesFinance = (m: Me) => !!m.canViewFinance || !!m.canBankFinance;
/** Verwaltet etwas im Verein, sieht das Organigramm oder (über eine Gruppe, auch ohne Trainerrolle) die Partner das Adressbuch oder die Finanzen; dann gibt es die Sammelseite „Verein“. */
const seesClubArea = (m: Me) => !!m.canViewPartners || !!m.canViewMembers || seesFinance(m) || (isCoachDesk(m) && (m.isAdmin || m.canManagePlayers || m.canManageGroups || m.canTransfer || m.canViewOrg));

const CLUB_PATHS = /^\/(verwaltung|vereinsbereich|verein|transfers|stammdaten|import|saisonwechsel|admin|gruppen|partner|mitglieder|finanzen|einstellungen)(\/|$)/;
/** Seite der Verwaltung: Dort zeigt die Seitenleiste eines Admins deren Abschnitte statt des normalen Menüs. Auf den Finanzseiten gilt das für
 * alle, die sie sehen: Wer die Kasse führt, ist oft kein Admin und wechselt ständig zwischen ihnen. */
export const inAdminMode = (me: Me | null, path: string): boolean => !!me && (me.isAdmin ? CLUB_PATHS.test(path) : seesFinance(me) && /^\/finanzen(\/|$)/.test(path));

/** Startseite nach der Anmeldung: „Heute“ für Trainerstab und Verein mit Kaderzugriff, sonst „Termine“ (Usability-Review 21.12., U1). */
export function homePath(me: Me | null): string { return me && isCoachDesk(me) ? "/start" : "/me"; }
/** Zurück vom Teamvergleich: „Tests“ (Testtage, Katalog) gibt es nur im Menü des Trainerstabs; Eltern und Spieler kommen von „Team“. */
export function homeOfTests(me: Me | null): "/tests" | "/team" { return me && isCoachDesk(me) ? "/tests" : "/team"; }

/**
 * Vereinfachung 21.12.2026 (Vorschlag openhockey/ux-vereinfachung-21-12): jede Rolle sieht nur, was sie braucht.
 * - Eltern und Spieler: Termine, Kalender, Mitteilungen, Team (Kontakte, Statistik, Tests, Video, Wer ist wer auf /team).
 * - Trainerstab: Heute, Kalender, Team, Training, Spiele, Leistung, Mitteilungen; dazu „Verein“ als eine Sammelseite (/vereinsbereich), für Admins die Verwaltung (/verwaltung).
 * Fragebögen stehen als Umschalter bei Mitteilungen, Maßnahmen beim Kalender. Keine „bald“-Einträge mehr.
 * Suche steht in der Seitenleiste oben bzw. in der Werkzeugleiste, „Mein Konto“ beim Namen.
 */
export const NAV: NavItem[] = [
  { section: "bereiche", href: "/start", label: "heute", icon: House, show: isCoachDesk, match: /^\/(start|me|events|teams)(\/|$)/, tab: true },
  { section: "bereiche", href: "/me", label: "termine", icon: CalendarDays, show: (m) => !isCoachDesk(m), match: /^\/(me|events|teams)(\/|$)/, tab: true },
  { section: "bereiche", href: "/kalender", label: "kalender", icon: CalendarRange, show: hasClub, match: /^\/(kalender|massnahmen)(\/|$)/, tab: true },
  { section: "bereiche", href: "/kader", label: "team", icon: UsersRound, show: isCoachDesk, match: /^\/(kader|spieler|kontakte)(\/|$)/, tab: true },
  { section: "bereiche", href: "/training", label: "training", icon: Dumbbell, show: (m) => m.modules.includes("training") && m.teams.some((t) => (t.canPlanTraining || t.canViewAttendance) && !t.archived) },
  { section: "bereiche", href: "/spiele", label: "spiele", icon: Trophy, show: seesGames, match: /^\/(spiele|statistik)(\/|$)/ },
  // Trainerstab ohne Spiel-Erfassung (z. B. Kader, Jugendleitung): Statistik direkt; Eltern und Spieler finden sie unter „Team“.
  { section: "bereiche", href: "/statistik", label: "statistik", icon: BarChart3, show: (m) => isCoachDesk(m) && !seesGames(m) && m.modules.includes("games") },
  { section: "bereiche", href: "/leistung", label: "leistung", icon: Activity, show: seesPerformance, match: /^\/(leistung|einschaetzungen|tests(?!\/vergleich)|gesundheit|umfragen\/(wellness|belastung))(\/|$)|^\/video(\/|$)/ },
  // M12: bei Eltern der dritte Tab, beim Trainerstab der vierte. Fragebögen sind ein Umschalter auf dieser Seite.
  { section: "bereiche", href: "/mitteilungen", label: "mitteilungen", icon: Megaphone, show: (m) => hasClub(m) && m.modules.includes("announcements"), match: /^\/(mitteilungen|umfragen(?!\/(wellness|belastung)))(\/|$)/, tab: true, badge: (m) => m.unreadAnnouncements },
  // Ohne Mitteilungen-Modul bleiben Fragebögen ein eigener Eintrag.
  { section: "bereiche", href: "/umfragen", label: "umfragen", icon: ClipboardCheck, show: (m) => seesSurveys(m) && !m.modules.includes("announcements"), match: /^\/umfragen(?!\/(wellness|belastung))(\/|$)/ },
  // Eltern und Spieler: alles rund ums eigene Team auf einer Seite.
  { section: "bereiche", href: "/team", label: "team", icon: UsersRound, show: (m) => !isCoachDesk(m) && hasClub(m), match: /^\/(team|kader|spieler|kontakte|statistik|einschaetzungen|tests\/vergleich|verein)(\/|$)|^\/video(\/|$)/, tab: true },
  // #56: Seiten von Erweiterungen, die der Verein eingeschaltet hat.
  { section: "bereiche", href: "/erweiterungen", label: "erweiterungen", icon: Blocks, show: (m) => !!m.hasExtensions },
  { section: "bereiche", href: "/suche", label: "suche", icon: Search, show: hasClub, search: true },
  // Admins verwalten in der Verwaltung (/verwaltung); wer nur einen Teil pflegt, behält die Sammelseite „Verein“.
  { section: "verein", href: "/verwaltung", label: "verwaltung", icon: Settings, show: (m) => m.isAdmin, match: CLUB_PATHS },
  { section: "verein", href: "/vereinsbereich", label: "verein", icon: Landmark, show: (m) => seesClubArea(m) && !m.isAdmin, match: CLUB_PATHS },
  // Am Rechner beim Namen unten in der Seitenleiste; am Handy im Menü.
  { section: "bereiche", href: "/konto", label: "meinKonto", icon: CircleUserRound, show: always, account: true },
];

/** „Verwaltung“ bzw. „Verein“ als Rückweg, wenn `path` eine Seite daraus ist und die Person sie sieht. */
export function clubTileBack(me: Me | null, path: string): NavItem | null {
  if (!me || path === "/verwaltung" || !ADMIN_ENTRIES.some((x) => x.href === path)) return null;
  return visibleNav(me).find((i) => i.href === "/verwaltung" || i.href === "/vereinsbereich") ?? null;
}

/** Bereiche auf „Leistung“ und „Team“ (Eltern/Spieler); `href` kann vom Team abhängen. */
export { PERFORMANCE, hasKader, seesContacts, seesGames, seesMeasures, seesSurveys, isCoachDesk };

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
export const AREAS: Record<"team" | "spiele" | "kalender" | "mitteilungen" | "leistung", AreaTab[]> = {
  team: [
    { href: "/kader", label: "kader", show: isCoachDesk },
    { href: "/kontakte", label: "kontakte", show: seesContacts },
  ],
  spiele: [
    { href: "/spiele", label: "spiele", show: seesGames },
    { href: "/statistik", label: "statistik", show: (m) => m.modules.includes("games") && m.teams.length > 0 },
  ],
  kalender: [
    { href: "/kalender", label: "kalender", show: hasClub },
    { href: "/massnahmen", label: "massnahmen", show: seesMeasures },
  ],
  mitteilungen: [
    { href: "/mitteilungen", label: "mitteilungen", show: (m) => m.modules.includes("announcements") },
    { href: "/umfragen", label: "umfragen", show: seesSurveys },
  ],
  leistung: [
    { href: "/leistung", label: "ueberblick", show: seesPerformance },
    { href: "/tests", label: "tests", show: (m) => isCoachDesk(m) && m.modules.includes("tests") },
    { href: "/einschaetzungen", label: "einschaetzungen", show: (m) => m.modules.includes("assessments") && (m.isAdmin || m.teams.some((t) => t.canManageAssessments && !t.archived)) },
    { href: "/gesundheit", label: "gesundheit", show: (m) => m.modules.includes("health") && m.teams.some((t) => t.canViewHealthStatus) },
    { href: "/video", label: "video", show: (m) => isCoachDesk(m) && m.modules.includes("video") },
  ],
};

/**
 * Plan-Design-Review D7: Die Suche findet auch Seiten über ihren (alten) Menünamen, z. B. „Stammdaten“ oder „Fragebögen“,
 * und führt zur neuen Stelle. Nur Seiten, die die Navigation dieser Person zeigen würde; der Server prüft trotzdem selbst.
 */
const ALIASES: AreaTab[] = [
  { href: "/leistung", label: "wellness", show: (m) => seesPerformance(m) && m.modules.includes("wellness") },
  { href: "/leistung", label: "belastung", show: (m) => seesPerformance(m) && m.modules.includes("load") },
  // Eltern und Spieler: hatten bis zur Vereinfachung eigene Menüpunkte, heute Zeilen auf „Team“.
  { href: "/tests/vergleich", label: "tests", show: (m) => !isCoachDesk(m) && m.modules.includes("tests") && m.teams.some((t) => !t.archived) },
  { href: "/video", label: "video", show: (m) => !isCoachDesk(m) && m.modules.includes("video") && m.teams.some((t) => !t.archived) },
];
export function findPages(me: Me, term: string, label: (l: NavLabel) => string): { href: string; label: NavLabel }[] {
  const q = term.trim().toLocaleLowerCase();
  if (q.length < 2) return [];
  const all = [
    ...visibleNav(me).filter((i) => !i.search),
    ...ADMIN_ENTRIES.filter((x) => x.href !== "/verwaltung" && x.show(me)),
    ...Object.values(AREAS).flat().filter((x) => x.show(me)),
    ...ALIASES.filter((x) => x.show(me)),
  ];
  const seen = new Set<string>();
  return all.filter((x) => {
    const key = `${x.href}|${x.label}`;
    if (seen.has(key) || !label(x.label).toLocaleLowerCase().includes(q)) return false;
    seen.add(key);
    return true;
  }).map(({ href, label: l }) => ({ href, label: l }));
}
