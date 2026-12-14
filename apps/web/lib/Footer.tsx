"use client";
import { useEffect, useState } from "react";
import { textLink } from "./ui";

interface Instance { imprintUrl: string | null; privacyUrl: string | null; version?: string; commit?: string | null }

/**
 * M8: Impressum und Datenschutz des Betreibers auf jeder Seite, auch ohne Anmeldung. Ohne Einstellung keine leeren Links.
 * Dazu dezent die laufende Version (und, wenn bekannt, der Commit), damit man sofort sieht, welcher Stand läuft.
 */
export function Footer() {
  const [inst, setInst] = useState<Instance | null>(null);
  useEffect(() => {
    fetch("/api/instance").then((r) => (r.ok ? r.json() : null)).then(setInst, () => setInst(null));
  }, []);
  const links = [
    inst?.imprintUrl && { href: inst.imprintUrl, label: "Impressum" },
    inst?.privacyUrl && { href: inst.privacyUrl, label: "Datenschutz" },
  ].filter((l): l is { href: string; label: string } => !!l && /^https:\/\//.test(l.href));
  const version = inst?.version && inst.version !== "unbekannt" ? `OpenHockey v${inst.version}${inst.commit ? ` (${inst.commit})` : ""}` : null;
  if (links.length === 0 && !version) return null;
  return (
    <footer style={{ marginTop: 32, paddingTop: 8, borderTop: "1px solid #ddd", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 16, fontSize: 14 }}>
      {links.map((l) => <a key={l.label} href={l.href} style={textLink} rel="noopener noreferrer" target="_blank">{l.label}</a>)}
      {version && <span data-testid="app-version" style={{ marginLeft: "auto", color: "#666", fontSize: 12 }}>{version}</span>}
    </footer>
  );
}
