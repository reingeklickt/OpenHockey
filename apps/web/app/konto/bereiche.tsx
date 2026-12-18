"use client";
import type { ReactNode } from "react";
import { Bell, CalendarSync, Contact, Database, ShieldCheck, type LucideIcon } from "lucide-react";
import type { Me } from "../../lib/api";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";
import { ContactSettings } from "../../lib/ContactSettings";

/**
 * Unterseiten von „Mein Konto“ (Designkonzept 18.12.): die Übersicht zeigt je Bereich eine Zeile mit dem aktuellen Stand,
 * jede Unterseite hat eine eigene Adresse (/konto/<slug>), damit Links aus Hinweisen direkt dorthin führen.
 */
export interface Bereich {
  slug: string;
  title: string;
  icon: LucideIcon;
  /** Nur zeigen, wenn es für dieses Konto etwas zu tun gibt. */
  show: (me: Me, extra: { parentAccess: boolean }) => boolean;
  /** Kurzer Stand für die Übersicht. */
  summary: (me: Me) => string;
  render: (me: Me) => ReactNode;
}

const onOff = (on: boolean) => (on ? "an" : "aus");

export const BEREICHE: Bereich[] = [
  {
    slug: "benachrichtigungen", title: "Benachrichtigungen", icon: Bell, show: () => true,
    summary: (me) => `E-Mail ${onOff(me.user.notifyEmail)}, Erinnerungen ${onOff(me.user.notifyReminders)}`,
    render: (me) => <NotificationSettings me={me} />,
  },
  {
    slug: "kontakt", title: "Kontaktdaten", icon: Contact, show: (me) => !!me.club,
    summary: () => "Telefon und E-Mail für die Kontaktliste freigeben",
    render: (me) => <ContactSettings email={me.user.email} />,
  },
  {
    slug: "kalender", title: "Kalender-Abo", icon: CalendarSync, show: (me) => !!me.club,
    summary: (me) => (me.modules.includes("calendar_feed") ? "Termine im eigenen Kalender" : "Vom Verein nicht freigegeben"),
    render: (me) => <CalendarFeed tz={me.club?.timezone ?? "Europe/Berlin"} />,
  },
  {
    slug: "eltern", title: "Eltern-Zugriff", icon: ShieldCheck, show: (me, x) => !!me.club && x.parentAccess,
    summary: () => "Wer für dich zusagen darf",
    render: () => <ParentAccess />,
  },
  {
    slug: "daten", title: "Meine Daten", icon: Database, show: () => true,
    summary: () => "Einwilligung, Daten herunterladen, Konto löschen",
    render: (me) => <PrivacySettings me={me} />,
  },
];
