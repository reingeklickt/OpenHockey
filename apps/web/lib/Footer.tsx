"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

interface Instance { imprintUrl: string | null; privacyUrl: string | null; sourceUrl?: string; version?: string; commit?: string | null }

/**
 * M8: Impressum und Datenschutz des Betreibers auf jeder Seite, auch ohne Anmeldung. Ohne Einstellung keine leeren Links.
 * Dazu dezent die laufende Version (und, wenn bekannt, der Commit), damit man sofort sieht, welcher Stand läuft,
 * und der Link zum Quellcode (AGPL-3.0), damit auch geänderte Fassungen ihren Quellcode leicht anbieten.
 */
export function Footer() {
  const t = useTranslations("fusszeile");
  const [inst, setInst] = useState<Instance | null>(null);
  useEffect(() => {
    fetch("/api/instance").then((r) => (r.ok ? r.json() : null)).then(setInst, () => setInst(null));
  }, []);
  const links = [
    inst?.imprintUrl && { href: inst.imprintUrl, label: t("impressum") },
    inst?.privacyUrl && { href: inst.privacyUrl, label: t("datenschutz") },
    inst?.sourceUrl && { href: inst.sourceUrl, label: t("quellcode") },
  ].filter((l): l is { href: string; label: string } => !!l && /^https:\/\//.test(l.href));
  const version = inst?.version && inst.version !== "unbekannt" ? `OpenHockey v${inst.version}${inst.commit ? ` (${inst.commit})` : ""}` : null;
  if (links.length === 0 && !version) return null;
  return (
    <footer className="site-footer">
      {links.map((l) => <a key={l.label} href={l.href} rel="noopener noreferrer" target="_blank">{l.label}</a>)}
      {version && <span data-testid="app-version">{version}</span>}
    </footer>
  );
}
