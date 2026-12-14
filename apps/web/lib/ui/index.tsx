/**
 * Oberflächen-Bausteine (M9, DESIGN.md). Seiten importieren nur von hier und aus lib/shell;
 * react-aria-components wird nur in lib/ui und lib/shell benutzt (Test in test/design.test.ts).
 */
export { Button } from "./Button";
export { GroupedList, Row } from "./GroupedList";
export { Segmented } from "./Segmented";
export { StatusPill } from "./StatusPill";
export { ToastProvider, useToast } from "./Toast";
export { EmptyState } from "./EmptyState";
export { WhoSees } from "./WhoSees";
export { Field } from "./Field";
export { Shell } from "../shell/AppShell";

/*
 * Übergang bis PR B/C: Die alten Inline-Stil-Objekte bleiben, zeigen aber schon die Tokens aus DESIGN.md
 * (Vereinsfarbe, gruppierte Fläche statt Rahmen, Dunkelmodus). Sie werden am Ende von PR C gelöscht.
 */
export const card = { background: "var(--c-group)", borderRadius: "var(--radius-lg)", padding: "var(--space-lg)", margin: "var(--space-md) 0" } as const;
export const btn = {
  padding: "0 var(--space-lg)", minHeight: 44, borderRadius: "var(--radius-md)", border: "none",
  background: "var(--c-soft)", color: "var(--c-soft-text)", fontWeight: 600, cursor: "pointer", font: "inherit",
} as const;
export const btnOn = { ...btn, background: "var(--tint)", color: "var(--on-tint)" } as const;
export const navLink = { display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 0.5rem" } as const;
export const textLink = { display: "inline-flex", alignItems: "center", minHeight: 44 } as const;
export const field = { minHeight: 44, fontSize: 16, width: "100%" } as const;
