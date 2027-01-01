"use client";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronLeft, CircleUserRound, LogOut, Menu as MenuIcon, Search } from "lucide-react";
import { Button as AriaButton, Menu, MenuItem, MenuSection, MenuTrigger, Popover, Header, Separator } from "react-aria-components";
import { api, setClub, useMe, type Me } from "../api";
import { removeOnLogout } from "../push";
import { rsvpScope, showsRsvpQueue, syncRsvps } from "../rsvp-queue";
import { AREAS, clubTileBack, homePath, inAdminMode, isActive, SECTIONS, visibleNav, type NavItem, type NavLabel } from "./nav";
import { ADMIN_ENTRIES, ADMIN_SECTIONS, adminEntryAt } from "./admin-nav";
import { leaveRole, RoleSwitch } from "./RoleSwitch";
import { ClubBrand, useClubLook } from "../club-brand";
import { Notice } from "../ui/Blocks";
import s from "./shell.module.css";

/** Hier richtet man den zweiten Faktor ein, dort braucht es den Hinweis nicht. */
const MFA_PATH = "/konto/sicherheit";

const HEX = /^#[0-9A-F]{6}$/i;

/** Vereinsfarbe und Akzente als CSS-Variablen auf <html>. Nur geprüfte Hexwerte (berechnet von der API), nie freie Eingaben. */
function applyColors(tint: NonNullable<Me["club"]>["tint"], accents: string[] = []) {
  const root = document.documentElement;
  const vars: [string, string | undefined][] = [["--tint", tint?.tint], ["--on-tint", tint?.onTint], ["--tint-text", tint?.tintText], ["--tint-text-dark", tint?.tintTextDark], ["--accent-1", accents[0]], ["--accent-2", accents[1]]];
  for (const [k, v] of vars) {
    if (v && HEX.test(v)) root.style.setProperty(k, v); else root.style.removeProperty(k);
  }
}

async function logout(me: Me | null) {
  await removeOnLogout();
  if (me?.roleSwitch?.self) await leaveRole().catch(() => {}); // sonst bliebe die eigene Sitzung offen
  await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {});
  window.location.href = "/";
}

function switchClub(id: string) { setClub(id); window.location.href = "/me"; }

/**
 * Arbeitsplatz-Rahmen (M9, DESIGN.md „Layout“): Seitenleiste ab 900 px, darunter Werkzeugleiste oben und Tab-Leiste unten.
 * Der Seitentitel bleibt die eine <h1> der Seite. `wide` für spätere Arbeitsplatz-Seiten (bis 1240 px).
 */
export function Shell({ title, wide, area, back, children }: { title: string; wide?: boolean; area?: keyof typeof AREAS; back?: { href: string; label: string }; children: ReactNode }) {
  const me = useMe();
  const t = useTranslations("nav");
  const label = (i: NavItem) => t(`eintrag.${i.label}`);
  const [path, setPath] = useState("");
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { setPath(window.location.pathname); }, []);
  const look = useClubLook(me);
  useEffect(() => { if (me) applyColors(look?.tint, look?.accents); }, [me, look?.tint, look?.accents]);
  const scope = rsvpScope(me);
  useEffect(() => { if (scope && !showsRsvpQueue(window.location.pathname)) return syncRsvps(scope); }, [scope]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on(); window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const nav = visibleNav(me);
  // Seiten aus „Verein“ führen ohne eigenes Ziel dorthin zurück, damit keine von ihnen den Weg auslässt.
  const club = back ? null : clubTileBack(me, path);
  const up = back ?? (club ? { href: club.href, label: label(club) } : null);
  const tabs = nav.filter((i) => i.tab && !i.soon).slice(0, 4);
  const more = nav.filter((i) => !i.soon && !i.search && !tabs.includes(i));
  const search = nav.find((i) => i.search);
  const account = nav.find((i) => i.account);
  const listed = nav.filter((i) => !i.search && !i.account);

  return (
    <div className={s.shell} data-shell style={{ ["--content-max" as string]: wide ? "1240px" : "760px" }}>
      <aside className={s.sidebar} aria-label={t("hauptnavigation")}>
        <div className={s.club}>
          <ClubBrand club={look} nameClass={s.clubName!} />
          {me && me.clubs.length > 1 && (
            <select aria-label={t("vereinWechseln")} value={me.activeClubId ?? ""} onChange={(e) => switchClub(e.target.value)}>
              {me.clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
        {search && !isActive(search, path) && (
          <form role="search" action={search.href} method="get" className={s.sideSearch}>
            <Search size={18} aria-hidden />
            <input type="search" name="q" placeholder={t("suchen")} aria-label={t("imVereinSuchen")} enterKeyHint="search" />
          </form>
        )}
        <nav className={s.sideNav}>
          {inAdminMode(me, path) ? <AdminNav me={me!} path={path} /> : SECTIONS.map((sec) => {
            const items = listed.filter((i) => i.section === sec);
            if (!items.length) return null;
            return (
              <div key={sec} className={s.sideSection}>
                <h2 className={s.sideTitle}>{t(`abschnitt.${sec}`)}</h2>
                <ul>{items.map((i) => <li key={i.label}><SideLink item={i} active={isActive(i, path)} me={me} /></li>)}</ul>
              </div>
            );
          })}
        </nav>
        <div className={s.account}>
          {me && account ? (
            <a href={account.href} className={s.accountLink} aria-current={isActive(account, path) ? "page" : undefined}>
              <CircleUserRound size={18} aria-hidden />
              <span><span className={s.accountName}>{me.user.name}</span><span className={s.accountSub}>{label(account)}</span></span>
            </a>
          ) : me && <span className={s.userName}>{me.user.name}</span>}
          <button type="button" className={s.logout} onClick={() => logout(me)}><LogOut size={18} aria-hidden />{t("abmelden")}</button>
        </div>
      </aside>

      <header className={s.toolbar} data-scrolled={scrolled || undefined}>
        <div className={s.toolbarClub}><ClubBrand club={look} nameClass={s.toolbarName!} /></div>
        {search && <a href={search.href} className={s.menuButton} aria-label={t("suchen")} aria-current={isActive(search, path) ? "page" : undefined}><Search size={22} aria-hidden /></a>}
        <MenuTrigger>
          <AriaButton className={s.menuButton} aria-label={t("menue")}><MenuIcon size={22} aria-hidden /></AriaButton>
          <Popover className={s.popover} placement="bottom end">
            <Menu className={s.menu} aria-label={t("menue")} onAction={(key) => {
              const k = String(key);
              if (k === "logout") void logout(me);
              else if (k.startsWith("club:")) switchClub(k.slice(5));
              else window.location.href = k;
            }}>
              {more.length > 0 && (
                <MenuSection>
                  {more.map((i) => <MenuItem key={i.href} id={i.href} className={s.menuItem} textValue={label(i)}><i.icon size={18} aria-hidden />{label(i)}<Badge item={i} me={me} /></MenuItem>)}
                </MenuSection>
              )}
              {me && me.clubs.length > 1 && (
                <MenuSection>
                  <Header className={s.menuHeader}>{t("vereinWechseln")}</Header>
                  {me.clubs.filter((c) => c.id !== me.activeClubId).map((c) => <MenuItem key={c.id} id={`club:${c.id}`} className={s.menuItem}>{c.name}</MenuItem>)}
                </MenuSection>
              )}
              {(more.length > 0 || (me && me.clubs.length > 1)) && <Separator className={s.menuSeparator} />}
              <MenuItem id="logout" className={s.menuItem} textValue={t("abmelden")}><LogOut size={18} aria-hidden />{t("abmelden")}{me && <span className={s.menuSub}>{me.user.name}</span>}</MenuItem>
            </Menu>
          </Popover>
        </MenuTrigger>
      </header>

      <main className={s.content}>
        {/* Nur auf Papier: Dort fehlen Seitenleiste und Werkzeugleiste, also auch der Verein. */}
        {look && <div className={s.printHead}><ClubBrand club={look} nameClass={s.clubName!} /></div>}
        {me?.roleSwitch && <RoleSwitch me={me} self={me.roleSwitch.self} />}
        {/* Usability-Review U7: Detailseiten zeigen über dem Titel, wohin es zurückgeht. */}
        {up && <a href={up.href} className={s.back}><ChevronLeft size={18} aria-hidden />{up.label}</a>}
        <h1>{title}</h1>
        {/* #324: Ohne zweiten Faktor ruhen Rechte. Sagen, warum Bereiche fehlen, statt still leere Menüs zu zeigen. */}
        {me?.mfa.missing && path && path !== MFA_PATH && <Notice tone="warning">{t("zweiterFaktorFehlt")} <Link href={MFA_PATH}>{t("zweitenFaktorEinrichten")}</Link></Notice>}
        {area && <Suspense><AreaTabs area={area} me={me} path={path} /></Suspense>}
        {children}
      </main>

      {tabs.length > 1 && (
        <nav className={s.tabbar} data-tabbar aria-label={t("abschnitt.bereiche")}>
          {tabs.map((i) => {
            const active = isActive(i, path);
            return (
              <a key={i.href} href={i.href} className={s.tab} aria-current={active ? "page" : undefined}>
                <span className={s.tabIcon}><i.icon size={22} aria-hidden /><Badge item={i} me={me} visualOnly /></span>
                <span>{label(i)}<UnreadText item={i} me={me} /></span>
              </a>
            );
          })}
        </nav>
      )}
    </div>
  );
}

const badgeCount = (item: Pick<NavItem, "badge">, me: Me | null) => (me && item.badge ? item.badge(me) ?? 0 : 0);

/** M12: Zahl am Eintrag (ungelesene Mitteilungen). Für Screenreader nach dem Namen mit Wort („Mitteilungen, 3 ungelesen“). */
function Badge({ item, me, visualOnly }: { item: Pick<NavItem, "badge" | "badgeText">; me: Me | null; visualOnly?: boolean }) {
  const n = badgeCount(item, me);
  if (!n) return null;
  return <span className={s.badge}><span aria-hidden>{n > 99 ? "99+" : n}</span>{!visualOnly && <UnreadText item={item} me={me} />}</span>;
}

/** Nur für Screenreader: die Zahl als Text hinter dem Namen (Tab-Leiste, dort steht die sichtbare Zahl am Symbol davor). */
function UnreadText({ item, me }: { item: Pick<NavItem, "badge" | "badgeText">; me: Me | null }) {
  const t = useTranslations("nav");
  const n = badgeCount(item, me);
  return n ? <span className={s.srOnly}>{t(item.badgeText ?? "ungelesen", { count: n })}</span> : null;
}

/** Verwaltungsmodus: Abschnitte der Verwaltung statt des normalen Menüs, oben der Weg zurück. */
function AdminNav({ me, path }: { me: Me; path: string }) {
  const t = useTranslations("verwaltungszentrale");
  const current = adminEntryAt(path);
  const back = useRef<HTMLAnchorElement>(null);
  // Das Menü ist länger als ein kleiner Bildschirm: den markierten Eintrag in den sichtbaren Teil holen.
  useEffect(() => { back.current?.closest("nav")?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [path]);
  return (
    <>
      <a ref={back} href={homePath(me)} className={s.sideLink}><ChevronLeft size={18} aria-hidden />{t("verlassen")}</a>
      {ADMIN_SECTIONS.map((sec) => {
        const items = ADMIN_ENTRIES.filter((e) => e.section === sec && e.show(me));
        if (!items.length) return null;
        return (
          <div key={sec} className={s.sideSection}>
            <h2 className={s.sideTitle}>{t(`abschnitt.${sec}`)}</h2>
            <ul>{items.map((i) => <li key={i.href}><SideLink item={i} active={i === current} me={me} /></li>)}</ul>
          </div>
        );
      })}
    </>
  );
}

function SideLink({ item, active, me }: { item: Pick<NavItem, "href" | "icon" | "soon" | "badge" | "badgeText"> & { label: NavLabel }; active: boolean; me: Me | null }) {
  const t = useTranslations("nav");
  const Icon = item.icon;
  if (item.soon) {
    return (
      <span className={`${s.sideLink} ${s.soon}`} aria-disabled="true">
        <Icon size={18} aria-hidden />{t(`eintrag.${item.label}`)}<span className={s.soonTag}>{t("bald")}</span>
      </span>
    );
  }
  return (
    <a href={item.href} className={s.sideLink} aria-current={active ? "page" : undefined}>
      <Icon size={18} aria-hidden />{t(`eintrag.${item.label}`)}<Badge item={item} me={me} />
    </a>
  );
}

/**
 * Unterseiten eines Bereichs als Umschalter unter dem Titel (z. B. Team: Kader | Kontakte). Links, keine Knöpfe:
 * jede Unterseite hat ihre eigene Adresse. Das gewählte Team (?team=) wird mitgenommen.
 */
function AreaTabs({ area, me, path }: { area: keyof typeof AREAS; me: Me | null; path: string }) {
  const t = useTranslations("nav");
  // Folgt auch `setParams` (history.replaceState): Wer oben ein anderes Team wählt, behält es im nächsten Reiter (QA 25.12.).
  const team = useSearchParams().get("team");
  const query = team ? `?team=${encodeURIComponent(team)}` : "";
  if (!me) return null;
  const tabs = AREAS[area].filter((x) => x.show(me));
  if (tabs.length < 2) return null;
  return (
    <nav className={s.areaTabs} aria-label={t("unterseiten")}>
      {tabs.map((x) => (
        <a key={x.href} href={`${x.href}${query}`} className={s.areaTab} aria-current={path === x.href || path.startsWith(`${x.href}/`) ? "page" : undefined}>{t(`eintrag.${x.label}`)}</a>
      ))}
    </nav>
  );
}
