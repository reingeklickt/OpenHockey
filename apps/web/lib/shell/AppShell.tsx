"use client";
import { useEffect, useState, type ReactNode } from "react";
import { CircleUserRound, LogOut, Menu as MenuIcon, Search } from "lucide-react";
import { Button as AriaButton, Menu, MenuItem, MenuSection, MenuTrigger, Popover, Header, Separator } from "react-aria-components";
import { api, setClub, useMe, type Me } from "../api";
import { removeOnLogout } from "../push";
import { AREAS, isActive, SECTIONS, visibleNav, type NavItem } from "./nav";
import s from "./shell.module.css";

const HEX = /^#[0-9A-F]{6}$/i;

/** Vereinsfarbe als CSS-Variablen auf <html>. Nur geprüfte Hexwerte (berechnet von der API), nie freie Eingaben. */
export function applyTint(tint: NonNullable<Me["club"]>["tint"] | undefined) {
  const root = document.documentElement;
  const vars: [string, string | undefined][] = [["--tint", tint?.tint], ["--on-tint", tint?.onTint], ["--tint-text", tint?.tintText], ["--tint-text-dark", tint?.tintTextDark]];
  for (const [k, v] of vars) {
    if (v && HEX.test(v)) root.style.setProperty(k, v); else root.style.removeProperty(k);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && tint && HEX.test(tint.tint)) meta.setAttribute("content", tint.tint);
}

async function logout() {
  await removeOnLogout();
  await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {});
  window.location.href = "/";
}

function switchClub(id: string) { setClub(id); window.location.href = "/me"; }

/**
 * Arbeitsplatz-Rahmen (M9, DESIGN.md „Layout“): Seitenleiste ab 900 px, darunter Werkzeugleiste oben und Tab-Leiste unten.
 * Der Seitentitel bleibt die eine <h1> der Seite. `wide` für spätere Arbeitsplatz-Seiten (bis 1240 px).
 */
export function Shell({ title, wide, area, children }: { title: string; wide?: boolean; area?: keyof typeof AREAS; children: ReactNode }) {
  const me = useMe();
  const [path, setPath] = useState("");
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { setPath(window.location.pathname); }, []);
  useEffect(() => { if (me) applyTint(me.club?.tint); }, [me]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on(); window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const nav = visibleNav(me);
  const tabs = nav.filter((i) => i.tab && !i.soon).slice(0, 4);
  const more = nav.filter((i) => !i.soon && !i.search && !tabs.includes(i));
  const search = nav.find((i) => i.search);
  const account = nav.find((i) => i.account);
  const listed = nav.filter((i) => !i.search && !i.account);

  return (
    <div className={s.shell} data-shell style={{ ["--content-max" as string]: wide ? "1240px" : "760px" }}>
      <aside className={s.sidebar} aria-label="Hauptnavigation">
        <div className={s.club}>
          {me?.club ? <span className={s.clubName}>{me.club.name}</span> : <span className={s.clubName}>OpenHockey</span>}
          {me && me.clubs.length > 1 && (
            <select aria-label="Verein wechseln" value={me.activeClubId ?? ""} onChange={(e) => switchClub(e.target.value)}>
              {me.clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
        {search && !isActive(search, path) && (
          <form role="search" action={search.href} method="get" className={s.sideSearch}>
            <Search size={18} aria-hidden />
            <input type="search" name="q" placeholder="Suchen" aria-label="Im Verein suchen" enterKeyHint="search" />
          </form>
        )}
        <nav className={s.sideNav}>
          {SECTIONS.map((sec) => {
            const items = listed.filter((i) => i.section === sec);
            if (!items.length) return null;
            return (
              <div key={sec} className={s.sideSection}>
                <h2 className={s.sideTitle}>{sec}</h2>
                <ul>{items.map((i) => <li key={i.label}><SideLink item={i} active={isActive(i, path)} me={me} /></li>)}</ul>
              </div>
            );
          })}
        </nav>
        <div className={s.account}>
          {me && account ? (
            <a href={account.href} className={s.accountLink} aria-current={isActive(account, path) ? "page" : undefined}>
              <CircleUserRound size={18} aria-hidden />
              <span><span className={s.accountName}>{me.user.name}</span><span className={s.accountSub}>{account.label}</span></span>
            </a>
          ) : me && <span className={s.userName}>{me.user.name}</span>}
          <button type="button" className={s.logout} onClick={logout}><LogOut size={18} aria-hidden />Abmelden</button>
        </div>
      </aside>

      <header className={s.toolbar} data-scrolled={scrolled || undefined}>
        <span className={s.toolbarClub}>{me?.club?.name ?? "OpenHockey"}</span>
        {search && <a href={search.href} className={s.menuButton} aria-label="Suchen" aria-current={isActive(search, path) ? "page" : undefined}><Search size={22} aria-hidden /></a>}
        <MenuTrigger>
          <AriaButton className={s.menuButton} aria-label="Menü"><MenuIcon size={22} aria-hidden /></AriaButton>
          <Popover className={s.popover} placement="bottom end">
            <Menu className={s.menu} aria-label="Menü" onAction={(key) => {
              const k = String(key);
              if (k === "logout") void logout();
              else if (k.startsWith("club:")) switchClub(k.slice(5));
              else window.location.href = k;
            }}>
              {more.length > 0 && (
                <MenuSection>
                  {more.map((i) => <MenuItem key={i.href} id={i.href} className={s.menuItem} textValue={i.label}><i.icon size={18} aria-hidden />{i.label}<Badge item={i} me={me} /></MenuItem>)}
                </MenuSection>
              )}
              {me && me.clubs.length > 1 && (
                <MenuSection>
                  <Header className={s.menuHeader}>Verein wechseln</Header>
                  {me.clubs.filter((c) => c.id !== me.activeClubId).map((c) => <MenuItem key={c.id} id={`club:${c.id}`} className={s.menuItem}>{c.name}</MenuItem>)}
                </MenuSection>
              )}
              {(more.length > 0 || (me && me.clubs.length > 1)) && <Separator className={s.menuSeparator} />}
              <MenuItem id="logout" className={s.menuItem} textValue="Abmelden"><LogOut size={18} aria-hidden />Abmelden{me && <span className={s.menuSub}>{me.user.name}</span>}</MenuItem>
            </Menu>
          </Popover>
        </MenuTrigger>
      </header>

      <main className={s.content}>
        <h1>{title}</h1>
        {area && <AreaTabs area={area} me={me} path={path} />}
        {children}
      </main>

      {tabs.length > 1 && (
        <nav className={s.tabbar} data-tabbar aria-label="Bereiche">
          {tabs.map((i) => {
            const active = isActive(i, path);
            return (
              <a key={i.href} href={i.href} className={s.tab} aria-current={active ? "page" : undefined}>
                <span className={s.tabIcon}><i.icon size={22} aria-hidden /><Badge item={i} me={me} visualOnly /></span>
                <span>{i.label}<UnreadText item={i} me={me} /></span>
              </a>
            );
          })}
        </nav>
      )}
    </div>
  );
}

const badgeCount = (item: NavItem, me: Me | null) => (me && item.badge ? item.badge(me) ?? 0 : 0);

/** M12: Zahl am Eintrag (ungelesene Mitteilungen). Für Screenreader nach dem Namen mit Wort („Mitteilungen, 3 ungelesen“). */
function Badge({ item, me, visualOnly }: { item: NavItem; me: Me | null; visualOnly?: boolean }) {
  const n = badgeCount(item, me);
  if (!n) return null;
  return <span className={s.badge}><span aria-hidden>{n > 99 ? "99+" : n}</span>{!visualOnly && <UnreadText item={item} me={me} />}</span>;
}

/** Nur für Screenreader: die Zahl als Text hinter dem Namen (Tab-Leiste, dort steht die sichtbare Zahl am Symbol davor). */
function UnreadText({ item, me }: { item: NavItem; me: Me | null }) {
  const n = badgeCount(item, me);
  return n ? <span className={s.srOnly}>, {n} ungelesen</span> : null;
}

function SideLink({ item, active, me }: { item: NavItem; active: boolean; me: Me | null }) {
  const Icon = item.icon;
  if (item.soon) {
    return (
      <span className={`${s.sideLink} ${s.soon}`} aria-disabled="true">
        <Icon size={18} aria-hidden />{item.label}<span className={s.soonTag}>bald</span>
      </span>
    );
  }
  return (
    <a href={item.href} className={s.sideLink} aria-current={active ? "page" : undefined}>
      <Icon size={18} aria-hidden />{item.label}<Badge item={item} me={me} />
    </a>
  );
}

/**
 * Unterseiten eines Bereichs als Umschalter unter dem Titel (z. B. Team: Kader | Kontakte). Links, keine Knöpfe:
 * jede Unterseite hat ihre eigene Adresse. Das gewählte Team (?team=) wird mitgenommen.
 */
function AreaTabs({ area, me, path }: { area: keyof typeof AREAS; me: Me | null; path: string }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const team = new URLSearchParams(window.location.search).get("team");
    setQuery(team ? `?team=${encodeURIComponent(team)}` : "");
  }, []);
  if (!me) return null;
  const tabs = AREAS[area].filter((t) => t.show(me));
  if (tabs.length < 2) return null;
  return (
    <nav className={s.areaTabs} aria-label="Unterseiten">
      {tabs.map((t) => (
        <a key={t.href} href={`${t.href}${query}`} className={s.areaTab} aria-current={path === t.href || path.startsWith(`${t.href}/`) ? "page" : undefined}>{t.label}</a>
      ))}
    </nav>
  );
}
