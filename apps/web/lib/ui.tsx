"use client";
import type { ReactNode } from "react";
import { api, useMe } from "./api";

export const card = { border: "1px solid #ccc", borderRadius: 8, padding: "0.75rem", margin: "0.75rem 0" } as const;
export const btn = { padding: "0.6rem 0.9rem", minHeight: 44, borderRadius: 6, border: "1px solid #888", background: "#fff", cursor: "pointer" } as const;
export const btnOn = { ...btn, background: "#1a5fb4", color: "#fff", borderColor: "#1a5fb4" } as const;
export const field = { padding: "0.6rem", minHeight: 44, fontSize: 16, width: "100%", boxSizing: "border-box" } as const;

export function Shell({ title, children }: { title: string; children: ReactNode }) {
  const me = useMe();
  return (
    <>
      <nav style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <a href="/me">Termine</a>
        {me?.isAdmin && <a href="/admin">Verwaltung</a>}
        <span style={{ flex: 1 }} />
        <button style={btn} onClick={async () => { await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {}); window.location.href = "/"; }}>Abmelden</button>
      </nav>
      <h1 style={{ marginTop: 0 }}>{title}</h1>
      {children}
    </>
  );
}
