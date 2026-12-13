"use client";
import { useEffect, useState } from "react";
import { textLink } from "./ui";

interface Instance { imprintUrl: string | null; privacyUrl: string | null }

/** M8: Impressum und Datenschutz des Betreibers auf jeder Seite, auch ohne Anmeldung. Ohne Einstellung keine leeren Links. */
export function Footer() {
  const [inst, setInst] = useState<Instance | null>(null);
  useEffect(() => {
    fetch("/api/instance").then((r) => (r.ok ? r.json() : null)).then(setInst, () => setInst(null));
  }, []);
  const links = [
    inst?.imprintUrl && { href: inst.imprintUrl, label: "Impressum" },
    inst?.privacyUrl && { href: inst.privacyUrl, label: "Datenschutz" },
  ].filter((l): l is { href: string; label: string } => !!l && /^https:\/\//.test(l.href));
  if (links.length === 0) return null;
  return (
    <footer style={{ marginTop: 32, paddingTop: 8, borderTop: "1px solid #ddd", display: "flex", gap: 16, fontSize: 14 }}>
      {links.map((l) => <a key={l.label} href={l.href} style={textLink} rel="noopener noreferrer" target="_blank">{l.label}</a>)}
    </footer>
  );
}
