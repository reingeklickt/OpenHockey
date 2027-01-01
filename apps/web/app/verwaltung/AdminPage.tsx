"use client";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useMe, type Me } from "../../lib/api";
import { Loading, Notice, Shell } from "../../lib/ui";

/** Rahmen der Verwaltungsseiten: nur für Admins (der Server prüft trotzdem selbst). */
export function AdminPage({ title, back, wide, children }: { title: string; back?: { href: string; label: string }; wide?: boolean; children: (me: Me) => ReactNode }) {
  const t = useTranslations("verwaltung");
  const me = useMe();
  return (
    <Shell title={title} wide={wide} back={back}>
      {!me ? <Loading lines={5} /> : !me.isAdmin ? <Notice tone="error">{t("nurFuerAdmins")}</Notice> : children(me)}
    </Shell>
  );
}
