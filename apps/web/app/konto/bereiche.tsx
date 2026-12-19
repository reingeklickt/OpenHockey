"use client";
import type { ReactNode } from "react";
import type { useTranslations } from "next-intl";
import { Bell, CalendarSync, Contact, Database, Languages, ShieldCheck, type LucideIcon } from "lucide-react";
import { LOCALE_NAMES, toLocale } from "@openhockey/shared";
import type { Me } from "../../lib/api";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";
import { ContactSettings } from "../../lib/ContactSettings";
import { LanguageSettings } from "../../lib/LanguageSettings";

type T = ReturnType<typeof useTranslations<"konto">>;
type Slug = "benachrichtigungen" | "kontakt" | "kalender" | "eltern" | "sprache" | "daten";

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

export const BEREICHE: Bereich[] = [
  {
    slug: "benachrichtigungen", icon: Bell, show: () => true,
    summary: (me, t) => t("bereich.benachrichtigungen.stand", { email: onOff(me.user.notifyEmail, t), reminders: onOff(me.user.notifyReminders, t) }),
    render: (me) => <NotificationSettings me={me} />,
  },
  {
    slug: "kontakt", icon: Contact, show: (me) => !!me.club,
    summary: (_, t) => t("bereich.kontakt.stand"),
    render: (me) => <ContactSettings email={me.user.email} />,
  },
  {
    slug: "kalender", icon: CalendarSync, show: (me) => !!me.club,
    summary: (me, t) => (me.modules.includes("calendar_feed") ? t("bereich.kalender.stand") : t("bereich.kalender.aus")),
    render: (me) => <CalendarFeed tz={me.club?.timezone ?? "Europe/Berlin"} />,
  },
  {
    slug: "eltern", icon: ShieldCheck, show: (me, x) => !!me.club && x.parentAccess,
    summary: (_, t) => t("bereich.eltern.stand"),
    render: () => <ParentAccess />,
  },
  {
    slug: "sprache", icon: Languages, show: () => true,
    summary: (me) => LOCALE_NAMES[toLocale(me.user.locale)],
    render: () => <LanguageSettings />,
  },
  {
    slug: "daten", icon: Database, show: () => true,
    summary: (_, t) => t("bereich.daten.stand"),
    render: (me) => <PrivacySettings me={me} />,
  },
];
