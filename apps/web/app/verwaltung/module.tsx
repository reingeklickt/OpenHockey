"use client";
import type { ReactNode } from "react";
import type { ModuleId } from "@openhockey/shared";
import type { Me } from "../../lib/api";
import type { NavLabel } from "../../lib/shell/nav";
import { ConnectionSettings } from "../../lib/ConnectionSettings";
import { FitnessProviders } from "../../lib/FitnessProviders";
import { OfficeCalendar } from "../../lib/OfficeCalendar";
import { OfficeSettings } from "../../lib/OfficeSettings";
import { ReminderSettings, VenueSettings, WellnessSettings } from "./einstellungen";
import { MemberModuleSettings } from "./mitglieder";
import { ApplicationSettings } from "./aufnahme";
import { ReportSettings } from "./bestandsmeldung";
import { MemberAreaSettings } from "./mitgliederbereich";

interface ModuleAdmin {
  /** Einstellungen des Moduls; nur sichtbar, solange es an ist. */
  settings?: (on: (id: ModuleId) => boolean) => ReactNode;
  /** Seiten, die das Modul mitbringt. */
  pages?: { href: string; label: NavLabel; show?: (me: Me) => boolean }[];
}

/**
 * Platz jedes Moduls in der Verwaltung. `Record` über alle Kennungen: Ein neues Modul ohne Zeile hier lässt sich nicht übersetzen.
 * Ein leerer Eintrag heißt bewusst „nichts einzustellen“.
 */
export const MODULE_ADMIN: Record<ModuleId, ModuleAdmin> = {
  people: { pages: [{ href: "/admin", label: "personen" }, { href: "/verwaltung/rollen", label: "rollen" }] },
  squads: { pages: [{ href: "/stammdaten", label: "stammdaten" }, { href: "/saisonwechsel", label: "saisonwechsel" }, { href: "/import", label: "datenimport" }] },
  core: { settings: () => <ReminderSettings />, pages: [{ href: "/kalender", label: "kalender" }] },
  duties: { pages: [{ href: "/verwaltung/module/core", label: "erinnerungen" }] },
  carpools: {},
  notify: { pages: [{ href: "/verwaltung/module/core", label: "erinnerungen" }, { href: "/konto", label: "meinKonto" }] },
  privacy: { pages: [{ href: "/verwaltung/datenschutz", label: "datenschutz" }, { href: "/verwaltung/protokoll", label: "protokoll" }] },
  values: {},
  transfers: { pages: [{ href: "/transfers", label: "teamwechsel", show: (m) => m.canTransfer }] },
  contacts: { pages: [{ href: "/kontakte", label: "kontakte" }] },
  venues: { settings: () => <VenueSettings /> },
  calendar_feed: { pages: [{ href: "/konto/kalender", label: "kalender" }] },
  groups: { pages: [{ href: "/gruppen", label: "gruppen", show: (m) => m.canManageGroups }, { href: "/verein", label: "werIstWer", show: (m) => m.canViewOrg }] },
  announcements: { pages: [{ href: "/mitteilungen", label: "mitteilungen" }] },
  training: { pages: [{ href: "/training", label: "training" }] },
  games: { pages: [{ href: "/spiele", label: "spiele" }, { href: "/statistik", label: "statistik" }] },
  tests: { pages: [{ href: "/tests", label: "tests" }] },
  vital: {},
  surveys: { pages: [{ href: "/umfragen", label: "umfragen" }] },
  wellness: { settings: () => <WellnessSettings />, pages: [{ href: "/umfragen/wellness", label: "wellness" }] },
  load: { settings: () => <WellnessSettings />, pages: [{ href: "/umfragen/belastung", label: "belastung" }] },
  fitness: { settings: () => <FitnessProviders /> },
  health: { pages: [{ href: "/gesundheit", label: "gesundheit", show: (m) => m.teams.some((t) => t.canViewHealthStatus) }] },
  video: { pages: [{ href: "/video", label: "video" }, { href: "/video/einstellungen", label: "einstellungen" }] },
  connections: { settings: () => <ConnectionSettings /> },
  measures: { pages: [{ href: "/massnahmen", label: "massnahmen" }] },
  partners: { pages: [{ href: "/partner", label: "partner", show: (m) => !!m.canViewPartners }] },
  assessments: { pages: [{ href: "/einschaetzungen", label: "einschaetzungen" }] },
  office: { settings: (on) => <OfficeSettings login={on("office_login")} calendar={on("office_calendar")} /> },
  office_calendar: { settings: () => <OfficeCalendar /> },
  office_login: { pages: [{ href: "/konto/sicherheit", label: "vereinskonto" }] },
  scouting: {},
  members: { settings: (on) => <MemberModuleSettings area={on("member_area")} />, pages: [{ href: "/mitglieder", label: "mitglieder", show: (m) => !!m.canViewMembers }] },
  member_area: { settings: () => <MemberAreaSettings />, pages: [{ href: "/mitglieder/antraege", label: "mitgliederAntraege", show: (m) => !!m.canViewMembers }, { href: "/konto/mitgliedschaft", label: "meinKonto", show: (m) => !!m.hasMembership }] },
  member_applications: { settings: () => <ApplicationSettings />, pages: [{ href: "/mitglieder/antraege", label: "mitgliederAntraege", show: (m) => !!m.canViewMembers }] },
  member_reports: { settings: () => <ReportSettings />, pages: [{ href: "/mitglieder/zahlen", label: "mitgliederZahlen", show: (m) => !!m.canViewMembers }] },
  finance: { pages: [{ href: "/finanzen", label: "finanzen", show: (m) => !!m.canViewFinance }, { href: "/finanzen/einstellungen", label: "einstellungen", show: (m) => !!m.canViewFinance }] },
  invoices: { pages: [{ href: "/finanzen/rechnungen", label: "rechnungen", show: (m) => !!m.canViewFinance }] },
  dues: {}, direct_debit: {}, bank_import: {}, accounting: {},
};
