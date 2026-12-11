"use client";
import type { ReactNode } from "react";
import { api, setClub, useMe } from "./api";
import { removeOnLogout } from "./push";

export const card = { border: "1px solid #ccc", borderRadius: 8, padding: "0.75rem", margin: "0.75rem 0" } as const;
export const btn = { padding: "0.6rem 0.9rem", minHeight: 44, borderRadius: 6, border: "1px solid #888", background: "#fff", cursor: "pointer", font: "inherit" } as const;
export const btnOn = { ...btn, background: "#1a5fb4", color: "#fff", borderColor: "#1a5fb4" } as const;
export const navLink = { display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 0.5rem" } as const;
export const textLink = { display: "inline-flex", alignItems: "center", minHeight: 44 } as const;
export const field = { padding: "0.6rem", minHeight: 44, fontSize: 16, width: "100%", boxSizing: "border-box" } as const;

export function Shell({ title, children }: { title: string; children: ReactNode }) {
  const me = useMe();
  return (
    <>
      <nav style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <a href="/me" style={navLink}>Termine</a>
        {me?.canTransfer && <a href="/transfers" style={navLink}>Teamwechsel</a>}
        {me?.canManagePlayers && <a href="/stammdaten" style={navLink}>Stammdaten</a>}
        {me?.canManagePlayers && <a href="/saisonwechsel" style={navLink}>Saisonwechsel</a>}
        {me?.isAdmin && <a href="/admin" style={navLink}>Verwaltung</a>}
        {me && me.clubs.length > 1 && (
          <label>Verein{" "}
            <select aria-label="Verein wechseln" value={me.activeClubId ?? ""} style={{ minHeight: 44, fontSize: 16 }}
              onChange={(e) => { setClub(e.target.value); window.location.href = "/me"; }}>
              {me.clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <span style={{ flex: 1 }} />
        <button style={btn} onClick={async () => { await removeOnLogout(); await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {}); window.location.href = "/"; }}>Abmelden</button>
      </nav>
      <h1 style={{ marginTop: 0 }}>{title}</h1>
      {children}
    </>
  );
}
