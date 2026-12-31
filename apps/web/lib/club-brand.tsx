"use client";
import { useSyncExternalStore } from "react";
import type { Me } from "./api";
import s from "./club-brand.module.css";

type Club = NonNullable<Me["club"]>;
type Look = Pick<Club, "tint" | "accents" | "logoVersion">;

/** Änderungen aus den Einstellungen seit dem Laden von /me, damit der Vereinskopf sofort folgt. Ein Vereinswechsel lädt die Seite neu. */
let changed: Look = {};
const NONE: Look = {};
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function changeClubLook(look: Look) { changed = { ...changed, ...look }; listeners.forEach((l) => l()); }

/** Verein samt Aussehen: Stand aus /me, überlagert von eben gespeicherten Änderungen. */
export function useClubLook(me: Me | null): Club | null {
  const now = useSyncExternalStore(subscribe, () => changed, () => NONE);
  return me?.club ? { ...me.club, ...now } : null;
}

/** Vereinslogo. Der Verein steht in der Adresse, `v` wechselt mit jedem neuen Logo. Ohne Logo: nichts. */
export function ClubLogo({ club, alt = "", large }: { club: Club | null; alt?: string; large?: boolean }) {
  if (!club?.logoVersion) return null;
  // eslint-disable-next-line @next/next/no-img-element -- schon verkleinert und nur mit Anmeldung lesbar, der Bild-Dienst von Next käme nicht heran
  return <img src={`/api/clubs/${club.id}/logo?v=${club.logoVersion}`} alt={alt} className={s.logo} data-large={large || undefined} />;
}

/** Streifen in den Vereinsfarben, reiner Schmuck. Erst ab zwei Farben, die Hauptfarbe allein zeigt schon die Oberfläche. */
export function ClubStripe({ colors }: { colors: (string | undefined)[] }) {
  const list = colors.filter((c): c is string => !!c);
  if (list.length < 2) return null;
  return <span className={s.stripe} aria-hidden>{list.map((c, i) => <span key={i} style={{ background: c }} />)}</span>;
}

/** Vereinskopf: Logo, Name und Farbstreifen. In Seitenleiste, Werkzeugleiste am Handy und auf Ausdrucken. */
export function ClubBrand({ club, nameClass }: { club: Club | null; nameClass: string }) {
  return (
    <span className={s.brand}>
      <ClubLogo club={club} />
      <span className={s.text}>
        <span className={nameClass}>{club?.name ?? "OpenHockey"}</span>
        <ClubStripe colors={[club?.tint?.tint, ...(club?.accents ?? [])]} />
      </span>
    </span>
  );
}
