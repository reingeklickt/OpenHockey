import { useId, type ReactNode, type SelectHTMLAttributes } from "react";
import { CircleAlert, CircleCheck, Info, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import s from "./ui.module.css";
import { appLocale } from "../locale";
import { Button } from "./Button";

/**
 * Abschnitt einer Seite: Überschrift (h2) plus Inhalt. `label` setzt den Namen der Region, falls er vom Titel abweicht.
 * Am Handy klein und fett (13 px), am Rechner Stufe Titel (22 px), DESIGN.md „Typography“/„Layout“.
 */
/** Anker für einen Abschnitt aus dem Titel („Hallen und Eisflächen“ → „hallen-und-eisflaechen“), für die Seitenübersicht. */
export const sectionId = (title: string) => title.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** `anchor`: eigener Anker, wenn derselbe Titel mehrfach auf der Seite steht (sonst doppelte IDs). */
export function Section({ title, label, anchor, action, children }: { title: string; label?: string; anchor?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.section} aria-label={label ?? title} id={anchor ?? sectionId(title)}>
      <div className={s.sectionHead}><h2 className={s.sectionTitle}>{title}</h2>{action}</div>
      {children}
    </section>
  );
}

/** Fläche für Text und Formulare (gleiches Weiß und gleiche Ecken wie gruppierte Listen, kein Rahmen). */
export function Surface({ children, as: Tag = "div", className, ...rest }: { children: ReactNode; as?: "div" | "form"; className?: string } & Record<string, unknown>) {
  return <Tag className={[s.surface, className].filter(Boolean).join(" ")} {...rest}>{children}</Tag>;
}

/**
 * Meldung im Seitenfluss, immer mit Symbol, nie nur Farbe. Nur Ergebnisse einer Aktion werden angesagt:
 * Fehler als role=alert, Erfolg als role=status. Feste Hinweise (info, warning) sind keine Live-Regionen.
 */
export function Notice({ tone = "info", children }: { tone?: "error" | "success" | "info" | "warning"; children: ReactNode }) {
  const Icon = tone === "error" ? CircleAlert : tone === "success" ? CircleCheck : Info;
  return (
    <p role={tone === "error" ? "alert" : tone === "success" ? "status" : undefined} className={`${s.notice} ${s[`notice-${tone}`]}`}>
      <Icon size={18} aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** Schalter-Zeile: die ganze Zeile ist die Tippfläche (≥ 48 px), das Kästchen ist ein normales Checkbox-Element. */
export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <label className={s.toggle} htmlFor={id}>
      <span className={s.rowMain}>{label}{hint && <span className={s.rowSub}>{hint}</span>}</span>
      <input id={id} type="checkbox" className={s.switch} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Reihe von Knöpfen mit 8 px Abstand, bricht am Handy um. */
export function Actions({ children }: { children: ReactNode }) {
  return <div className={s.actions}>{children}</div>;
}

/** Auswahlfeld mit sichtbarem Label. */
export function SelectField({ label, hint, children, ...select }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.fieldLabel}>{label}</label>
      <select id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...select}>{children}</select>
      {hint && <span id={`${id}-hint`} className={s.fieldHint}>{hint}</span>}
    </div>
  );
}

const part = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(appLocale(), { ...o, timeZone: tz }).format(new Date(iso)).replace(".", "");

/** Datumsblock für Termine: Wochentag klein in error-Farbe, Tag groß, Monat klein (DESIGN.md „Gruppierte Liste“). Nur Schmuck, das Datum steht auch im Text. */
export function DateBlock({ iso, tz }: { iso: string; tz: string }) {
  return (
    <span className={s.dateBlock} aria-hidden>
      <span className={s.dateWd}>{part(iso, tz, { weekday: "short" })}</span>
      <span className={s.dateDay}>{part(iso, tz, { day: "numeric" })}</span>
      <span className={s.dateMon}>{part(iso, tz, { month: "short" })}</span>
    </span>
  );
}

/** Ladezustand: ruhige Platzhalterzeilen statt Spinner, für Screenreader „Lädt …“. */
export function Loading({ lines = 3 }: { lines?: number }) {
  const t = useTranslations("ui");
  return (
    <div className={s.loading} aria-busy="true">
      <span className={s.srOnly}>{t("laedt")}</span>
      {Array.from({ length: lines }, (_, i) => <span key={i} className={s.skeleton} aria-hidden />)}
    </div>
  );
}

/** Laden fehlgeschlagen: sagt es statt der Ladeanzeige und bietet einen neuen Versuch an (Fehlerzustand nach DESIGN.md „Components“). */
export function LoadError({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  const t = useTranslations("ui");
  return (
    <>
      <Notice tone="error">{children}</Notice>
      <Actions><Button onPress={onRetry}><RotateCcw size={18} aria-hidden />{t("erneutVersuchen")}</Button></Actions>
    </>
  );
}

/** Text nur für Screenreader (z. B. der Doppelpunkt in „Anna: Zugesagt“, wenn der Status als Pille erscheint). */
export function SrOnly({ children }: { children: ReactNode }) {
  return <span className={s.srOnly}>{children}</span>;
}

/** Kennzahlen-Reihe (Startseite): die erste Kennzahl ist breiter (DESIGN.md „Startseite“). */
export function Stats({ label, children }: { label: string; children: ReactNode }) {
  return <ul className={s.stats} aria-label={label}>{children}</ul>;
}

/** Eine Kennzahl: Zahl groß, Bedeutung darunter; mit `href` ist die ganze Fläche ein Link zur Liste dahinter. */
export function Stat({ value, label, sub, href }: { value: ReactNode; label: string; sub?: ReactNode; href?: string }) {
  const inner = <><span className={s.statValue}>{value}</span><span className={s.statLabel}>{label}</span>{sub && <span className={s.statSub}>{sub}</span>}</>;
  return <li className={s.statItem}>{href ? <a href={href} className={`${s.stat} ${s.statLink}`}>{inner}</a> : <span className={s.stat}>{inner}</span>}</li>;
}

/**
 * Verwaltungsseiten am Rechner (Designkonzept 18.12.): links eine feste Übersicht der Abschnitte zum Springen,
 * rechts der Inhalt. Am Handy und auf schmalen Fenstern nur der Inhalt.
 */
export function TwoPane({ index, children }: { index: string[]; children: ReactNode }) {
  const t = useTranslations("ui");
  return (
    <div className={s.twoPane}>
      <nav className={s.paneIndex} aria-label={t("aufDieserSeite")}>
        <ul>{index.map((t) => <li key={t}><a href={`#${sectionId(t)}`}>{t}</a></li>)}</ul>
      </nav>
      <div className={s.paneMain}>{children}</div>
    </div>
  );
}
