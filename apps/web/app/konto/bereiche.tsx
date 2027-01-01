"use client";
import type { ReactNode } from "react";
import type { useTranslations } from "next-intl";
import { Bell, IdCard, CalendarSync, Contact, Database, Eye, Film, HeartPulse, Stethoscope, KeyRound, Languages, Palette, ShieldCheck, type LucideIcon } from "lucide-react";
import { LOCALE_NAMES, SENSITIVE_MODULES, toLocale } from "@openhockey/shared";
import type { Me } from "../../lib/api";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";
import { ContactSettings } from "../../lib/ContactSettings";
import { LanguageSettings } from "../../lib/LanguageSettings";
import { TwoFactorSettings } from "../../lib/TwoFactorSettings";
import { OfficeLink, PasswordOnly } from "../../lib/OfficeLink";
import { ThemeSettings } from "../../lib/ThemeSettings";
import { readContrast, readScheme } from "../../lib/theme";
import { WellnessConsent } from "../../lib/WellnessConsent";
import { HealthConsent } from "../../lib/health/HealthConsent";
import { AccessLog } from "../../lib/AccessLog";
import { Mitgliedschaft } from "./mitgliedschaft";
import { VideoConsent } from "../../lib/video/VideoConsent";

type T = ReturnType<typeof useTranslations<"konto">>;
type Slug = "benachrichtigungen" | "kontakt" | "mitgliedschaft" | "kalender" | "eltern" | "wellness" | "gesundheit" | "video" | "zugriffe" | "sicherheit" | "sprache" | "darstellung" | "daten";

/**
 * Unterseiten von „Mein Konto“ (Designkonzept 18.12.): die Übersicht zeigt je Bereich eine Zeile mit dem aktuellen Stand,
 * jede Unterseite hat eine eigene Adresse (/konto/<slug>), damit Links aus Hinweisen direkt dorthin führen.
 * Titel und Stand stehen unter `konto.bereich.<slug>` in den Sprachdateien.
 */
export interface Bereich {
  slug: Slug;
  icon: LucideIcon;
  /** Nur zeigen, wenn es für dieses Konto etwas zu tun gibt. */
  show: (me: Me, extra: { parentAccess: boolean }) => boolean;
  /** Kurzer Stand für die Übersicht. */
  summary: (me: Me, t: T) => string;
  render: (me: Me) => ReactNode;
}

const onOff = (on: boolean, t: T) => (on ? t("an") : t("aus"));

/** Eltern ab der Altersgrenze: Bereich zeigen, solange eine eigene Einwilligung läuft, damit sie widerrufbar bleibt. */
const mayRevoke = (me: Me, ...purposes: string[]) => !!me.revokeOnly?.some((c) => c.purposes.some((p) => purposes.includes(p)));

export const BEREICHE: Bereich[] = [
  {
    slug: "benachrichtigungen", icon: Bell, show: () => true,
    summary: (me, t) => t("bereich.benachrichtigungen.stand", { email: onOff(me.user.notifyEmail, t), reminders: onOff(me.user.notifyReminders, t) }),
    render: (me) => (me.office ? <PasswordOnly me={me} /> : <NotificationSettings me={me} />),
  },
  {
    slug: "kontakt", icon: Contact, show: (me) => !!me.club,
    summary: (_, t) => t("bereich.kontakt.stand"),
    render: (me) => <ContactSettings email={me.user.email} />,
  },
  {
    // M27 Teil C: eigene Angaben, Anträge und Einwilligungen, auch für die Kinder.
    slug: "mitgliedschaft", icon: IdCard, show: (me) => !!me.club && !!me.hasMembership,
    summary: (_, t) => t("bereich.mitgliedschaft.stand"),
    render: () => <Mitgliedschaft />,
  },
  {
    slug: "kalender", icon: CalendarSync, show: (me) => !!me.club,
    summary: (me, t) => (me.modules.includes("calendar_feed") ? t("bereich.kalender.stand") : t("bereich.kalender.aus")),
    render: (me) => <CalendarFeed me={me} tz={me.club?.timezone ?? "Europe/Berlin"} />,
  },
  {
    slug: "eltern", icon: ShieldCheck, show: (me, x) => !!me.club && x.parentAccess,
    summary: (_, t) => t("bereich.eltern.stand"),
    render: () => <ParentAccess />,
  },
  {
    // v0.9.0 Teil E: Einwilligung in Wellness-Werte für mich und meine Kinder (nur wenn das Modul an ist).
    slug: "wellness", icon: HeartPulse, show: (me) => !!me.club && ["wellness", "load", "fitness", "vital"].some((m) => me.modules.includes(m)) && (me.kids.length > 0 || me.children.length > 0 || mayRevoke(me, "wellness", "load", "fitness:csv", "fitness:polar", "vital")),
    summary: (_, t) => t("bereich.wellness.stand"),
    render: () => <WellnessConsent />,
  },
  {
    // v0.9.0 Teil J: Einwilligung Gesundheit, eigene Einträge und Protokoll der Lesezugriffe.
    slug: "gesundheit", icon: Stethoscope, show: (me) => !!me.club && me.modules.includes("health") && (me.kids.length > 0 || me.children.length > 0 || mayRevoke(me, "health")),
    summary: (_, t) => t("bereich.gesundheit.stand"),
    render: () => <HealthConsent />,
  },
  {
    // v0.9.0 Teil K–M: Einwilligung Video (Markierungen und persönliche Freigaben).
    slug: "video", icon: Film, show: (me) => !!me.club && me.modules.includes("video") && (me.kids.length > 0 || me.children.length > 0 || mayRevoke(me, "video")),
    summary: (_, t) => t("bereich.video.stand"),
    render: () => <VideoConsent />,
  },
  {
    // #325: Lesezugriffe auf Wellness, Belastung, Fitnessdaten, Vitalwerte und Gesundheit.
    slug: "zugriffe", icon: Eye, show: (me) => !!me.club && (!!me.hasAccessLog || SENSITIVE_MODULES.some((m) => me.modules.includes(m))) && (me.kids.length > 0 || me.children.length > 0),
    summary: (_, t) => t("bereich.zugriffe.stand"),
    render: () => <AccessLog />,
  },
  {
    // #324: zweiter Faktor (Code aus einer App).
    slug: "sicherheit", icon: KeyRound, show: () => true,
    summary: (me, t) => t(me.mfa.missing ? "bereich.sicherheit.fehlt" : "bereich.sicherheit.stand", { state: onOff(me.mfa.enabled, t) }),
    render: (me) => (me.office ? <PasswordOnly me={me} /> : <><TwoFactorSettings me={me} />{me.club && me.modules.includes("office_login") && <OfficeLink />}</>),
  },
  {
    slug: "sprache", icon: Languages, show: () => true,
    summary: (me) => LOCALE_NAMES[toLocale(me.user.locale)],
    render: () => <LanguageSettings />,
  },
  {
    // Theme 22.12.: Farbschema und Kontrast je Gerät (nichts wird im Konto gespeichert).
    slug: "darstellung", icon: Palette, show: () => true,
    summary: (_, t) => t("bereich.darstellung.stand", { schema: readScheme(), kontrast: readContrast() }),
    render: () => <ThemeSettings />,
  },
  {
    slug: "daten", icon: Database, show: () => true,
    summary: (_, t) => t("bereich.daten.stand"),
    render: (me) => <PrivacySettings me={me} />,
  },
];
