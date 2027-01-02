---
# gstack: design-md-format=spec
name: OpenHockey
description: Ruhige, klare Vereinsplattform mit Arbeitsplatz für Trainer und einfacher Handyansicht, die Hauptfarbe des Vereins ist die einzige kräftige Farbe der Bedienung.
colors:
  tint: "#0B5CAD"
  on-tint: "#FFFFFF"
  tint-soft: "rgba(11,92,173,0.12)"
  tint-text-dark: "#6AA8EC"
  tint-soft-dark: "#17283A"
  background: "#F2F4F6"
  background-dark: "#0E1012"
  group: "#FFFFFF"
  group-dark: "#1A1D21"
  fill: "#E9ECEF"
  fill-dark: "#2A2E33"
  sidebar: "#E9EDF0"
  sidebar-dark: "#14171A"
  text: "#111418"
  text-dark: "#F5F5F7"
  text-muted: "#5F6670"
  text-muted-dark: "#A1A1A8"
  separator: "rgba(17,20,24,0.12)"
  separator-dark: "rgba(255,255,255,0.14)"
  segment-selected-dark: "#4A5058"
  success: "#1F7A45"
  success-dark: "#4CD37E"
  success-bg: "#E6F4EB"
  success-bg-dark: "#16301F"
  error: "#C0281F"
  error-dark: "#FF6B61"
  error-bg: "#FCE9E7"
  error-bg-dark: "#3A1A17"
  warning: "#9A6100"
  warning-dark: "#FFC549"
  warning-bg: "#FBF1DC"
  warning-bg-dark: "#3A2D10"
  info: "#2A5D8F"
  info-dark: "#7DB6F0"
  info-bg: "#E6EFF8"
  info-bg-dark: "#15263A"
typography:
  large-title:
    fontFamily: Atkinson Hyperlegible Next
    fontWeight: 750
    fontSize: 32px
    lineHeight: 1.15
    letterSpacing: -0.01em
  title:
    fontFamily: Atkinson Hyperlegible Next
    fontWeight: 700
    fontSize: 22px
    lineHeight: 1.3
    letterSpacing: -0.005em
  body:
    fontFamily: Atkinson Hyperlegible Next
    fontWeight: 400
    fontSize: 16px
    lineHeight: 1.5
    fontFeature: tnum
  secondary:
    fontFamily: Atkinson Hyperlegible Next
    fontWeight: 400
    fontSize: 14px
    lineHeight: 1.45
  caption:
    fontFamily: Atkinson Hyperlegible Next
    fontWeight: 700
    fontSize: 13px
    lineHeight: 1.35
rounded:
  sm: 6px
  md: 9px
  lg: 14px
  phone-section: 12px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 40px
components:
  button-primary:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.on-tint}"
    rounded: "{rounded.md}"
    minHeight: 44px
  button-secondary:
    backgroundColor: "{colors.tint-soft}"
    textColor: "{colors.tint}"
    rounded: "{rounded.md}"
    minHeight: 44px
  rsvp-button:
    backgroundColor: "{colors.group}"
    rounded: "{rounded.lg}"
    minHeight: 54px
  segmented-control:
    backgroundColor: "{colors.fill}"
    rounded: "{rounded.md}"
  grouped-list:
    backgroundColor: "{colors.group}"
    rounded: "{rounded.lg}"
  status-pill:
    rounded: "{rounded.full}"
  sidebar-item-selected:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.on-tint}"
    rounded: "{rounded.sm}"
  toast:
    backgroundColor: "#1F2329"
    textColor: "#FFFFFF"
    rounded: "{rounded.lg}"
---

# OpenHockey

## Overview

**Creative North Star:** Ein ruhiger, klarer Arbeitsplatz für den ganzen Verein: der Inhalt steht im Mittelpunkt, der Verein gibt die Farbe vor.

**Leitlinie (Nico, 14.12.2026):** Gehört dem Verein, nicht einem Konzern. Offen und transparent. Einfach zu handhaben, wenig Verwaltungsaufwand für Trainer, Athleten, Betreuer und Teammanager. Positive User Experience und gute Usability sind Pflicht.

**Product context:** Freie Vereins- und Leistungsplattform (PWA) für Eishockey-Nachwuchs. Nutzer: Eltern und Athleten (meist am Handy, oft in der kalten Halle), Trainer und Teammanager (Handy und Rechner), Vereinsadmins und Kaderverantwortliche (meist am Rechner).

**Mode per surface:**
- Arbeitsplatz am Rechner (Trainer, Verein): Operate, datendichter, Seitenleiste, Kennzahlen, Listen, Profilseiten.
- Handy (Eltern, Athleten): Operate, so einfach wie möglich, ein Tipp pro Aufgabe.
- Mails und Kalender-Abo: Read, schlicht.

**Quelle der Werte:** Diese Datei. Maßgeblich sind die Token oben, nicht frühere Entwürfe.

**Key characteristics:**
- Ruhig und aufgeräumt: große Titel, viel Luft, gruppierte Listen statt Rahmen und Karten-Stapel.
- Die Vereinsfarbe ist die App-Farbe (Tint), OpenHockey selbst hat keine laute Marke.
- Transparenz sichtbar: an persönlichen Daten steht, wer sie sehen kann.
- Jede Aktion gibt sofort Rückmeldung, Fehler lassen sich rückgängig machen.

## Colors

**Strategy:** Restrained. Neutrale Flächen, eine Farbe für die Bedienung: die Hauptfarbe des Vereins (`tint`). `#0B5CAD` ist nur der Standard, solange ein Verein keine eigene Farbe eingetragen hat.

**Light or dark:** Beides gleichwertig, Standard folgt der Systemeinstellung (`prefers-color-scheme`). Unter „Mein Konto“ → Darstellung kann jede Person Hell oder Dunkel fest wählen (gilt für das Gerät, `localStorage`, `<html data-theme>`), weil das Licht in der Halle oft nicht zur Systemeinstellung passt. Die Statusleiste der App hat die Farbe der Grundfläche (`background` bzw. `background-dark`), nicht die Vereinsfarbe. Hell für Halle und Tag, dunkel für abends auf dem Sofa. Dunkel ist kein invertiertes Hell: Flächen werden heller, je weiter vorne sie liegen (`background-dark`, `group-dark`, `fill-dark`). Der Grund ist ein sehr dunkles Blaugrau, kein reines Schwarz.

**Vereinsfarbe:** Wird pro Verein unter „Verwaltung → Vereinsauftritt“ gesetzt. `on-tint` wird automatisch gewählt (Weiß oder `text`, je nachdem, was den höheren WCAG-Kontrast ergibt). Text und Links in Vereinsfarbe brauchen in beiden Modi mindestens 4.5:1 auf allen Flächen, auf denen sie stehen: `group`, `background`, `fill` und die Hinweis-, Warn-, Erfolgs- und Fehlerkästen (`*-bg`), jeweils hell bzw. dunkel. Hell: reicht der Kontrast nicht, wird die Farbe abgedunkelt (`color-mix` mit `text`). Dunkel: Text und Links nutzen immer eine aufgehellte Variante (`color-mix` mit `text-dark`, so weit wie nötig für 4.5:1); für die Standardfarbe ist das `tint-text-dark`. `tint-soft` wird im Dunkelmodus zu `tint-soft-dark` (18 % Vereinsfarbe auf `group-dark`), Text darauf in der aufgehellten Variante. Flächen wie Primärknöpfe und die Auswahl in der Seitenleiste behalten die echte Vereinsfarbe mit `on-tint`. Die Prüfung gehört als Test zu den Farbwerten.

**Akzentfarben des Vereins:** Neben der Hauptfarbe kann ein Verein bis zu zwei weitere Farben eintragen (`--accent-1`, `--accent-2`). Sie sind reiner Schmuck und stehen nur an drei Stellen: als Farbstreifen am Vereinskopf, als Ringe um die Trikotzahl im Athletenprofil und auf Ausdrucken. Nie auf Knöpfen, Links, Auswahl, Status oder Diagrammen, und nie mit Text darauf. Deshalb brauchen sie keine Kontrastrechnung. Der Streifen hat einen feinen Rand, damit Weiß als Farbe zu erkennen ist, und erscheint erst ab zwei Farben.

**Vereinslogo:** Steht links vom Vereinsnamen, 40 px in Seitenleiste, Werkzeugleiste und auf Ausdrucken. Immer auf heller Fläche (`group`), auch im Dunkelmodus, weil viele Logos dunkle Schrift auf durchsichtigem Grund haben. Ohne Logo steht nur der Name, kein Platzhalter.

**Hoher Kontrast:** Folgt „Kontrast erhöhen“ des Systems (`prefers-contrast: more`) oder der eigenen Wahl („Mein Konto“ → Darstellung, `<html data-contrast>`). Dann ist Nebentext zu 82 % aus Text gemischt (mind. 8.7:1), Trennlinien zu 55 % (mind. 3:1), und gruppierte Listen, Kennzahlen und Flächen bekommen einen Rand (`--c-edge`). Erzwungene Farben (Windows-Kontrastdesigns, `forced-colors: active`): Gewähltes zeigt sich über Systemfarbe `Highlight`, Fokus ebenso.

**Status:** `success` = Zusage/erledigt, `error` = Absage/Fehler/fällt aus, `warning` = offen/Achtung, `info` = Hinweis/Training im Kalender. Status nie nur über Farbe: immer mit Symbol oder Wort.

**Interaktion:** Nur `tint` signalisiert „hier kann man tippen“ (Links, Primärknöpfe, Auswahl in der Seitenleiste). Andere Farben sind nie klickbar gemeint.

## Typography

Eine einzige Schrift in mehreren Stärken: **Atkinson Hyperlegible Next** (Braille Institute, für Lesbarkeit entworfen, Il1 und O0 klar unterscheidbar). Lizenz SIL Open Font License 1.1, als npm-Paket `@fontsource-variable/atkinson-hyperlegible-next` (Version 5.3.x, variable Achse `wght` 200–800). Die Schrift wird **vom eigenen Server ausgeliefert**, nie über Google Fonts, damit keine Daten an Dritte gehen (DSGVO). Fallback: `system-ui, sans-serif`.

Zahlen immer mit gleich breiten Ziffern (`font-variant-numeric: tabular-nums`, Feature `tnum` ist in der Schrift vorhanden), damit Uhrzeiten und Quoten in Listen sauber untereinander stehen.

Stufen: großer Titel 32 (Seitentitel), Titel 22 (Abschnitte), Text 16 (Standard, auch in Formularen; ab 16 px zoomen Handy-Browser beim Antippen nicht), Nebentext 14, Klein 13 (Hinweise, „Wer sieht das?“). Nichts unter 13 px. Gewichte nur 400, 600, 700, 750 und für Zahlen 800.

**Nummernstufe:** Zahlen, die etwas über das Spiel oder das Team sagen (Spielstand, Rückennummer, Tag im Datum, Zähler wie „4 Antworten offen“, Uhrzeit des heutigen Termins), stehen in Gewicht 800 (`--weight-number`) mit gleich breiten Ziffern. Das ist der Charakter der Oberfläche, wie die Zahlen auf Trikot und Anzeigetafel. Für Wörter nie 800.

## Layout

- **Rechner (ab 900 px):** Fenster mit Seitenleiste (232 px) links und Inhalt rechts. Oben in der Seitenleiste das Suchfeld, darunter nur, was die Rolle braucht. Eltern und Athleten: Termine, Kalender, Mitteilungen, Team (Statistik, Tests, Video, Kontakte und Wer ist wer gesammelt auf einer Seite). Trainerstab: Heute, Kalender, Team, Training, Spiele, Leistung (Wellness, Belastung, Tests, Gesundheit und Video eines Teams auf einer Seite, nur eingeschaltete Module), Mitteilungen. Kaderverantwortliche und Gruppen mit Rechten bekommen dazu einen Eintrag „Verein“, eine Sammelseite mit je einer Zeile für Stammdaten, Teamwechsel, Saisonwechsel, Gruppen und Wer ist wer. Admins bekommen stattdessen „Verwaltung“: Dort wechselt die Seitenleiste auf ein eigenes Menü in festen Abschnitten (Personen, Teams und Saison, Module, Verein, System) mit „Verwaltung verlassen“ ganz oben; die Startseite zeigt zuerst, was zu erledigen ist, am Handy führt sie zu allen Bereichen. Jedes Modul hat dort eine Seite, Untermodule stehen eingerückt unter ihrem Hauptmodul. Nichts Ausgegrautes, keine „bald“-Einträge. Unten der eigene Name, der zu „Mein Konto“ führt, und „Abmelden“. Unterseiten eines Bereichs (Team: Kader und Kontakte, Spiele: Spiele und Statistik, Kalender: Kalender und Maßnahmen, Mitteilungen: Mitteilungen und Fragebögen, Leistung: Überblick, Tests, Gesundheit, Video) stehen als Umschalter unter dem Seitentitel. Inhalt max. ca. 1240 px.
- **Heute (Startseite für Trainerstab und Verein):** Titel „Heute“, eine Zeile Begrüßung, dann was heute ansteht (Uhrzeit groß in der Nummernstufe, „x von y dabei“), dann „Braucht dich“: je Aufgabe eine Zeile mit großer Zahl (offene Antworten je Termin, freie Dienste, wer nicht verfügbar ist), die ganze Zeile führt hin. Keine Kennzahl-Kacheln. Darunter zwei Spalten „Als Nächstes“ und „Teams“. Eltern und Athleten landen auf „Termine“.
- **Athletenprofil (Objektseite):** Kopf mit Trikotnummer, Name, Fakten und Aktionen, Bereiche per Segmentschalter (Überblick, Termine, Familie, später Tests und Gesundheit mit eigener Freigabe).
- **Handy (unter 900 px):** eine Spalte, großer Titel, Abschnittsüberschriften in Stufe Klein (13 px, fett), gruppierte Listen mit 12 px Ecken. Seitenleiste entfällt. Unten die Tab-Leiste mit höchstens vier Einträgen (Trainerstab: Heute, Kalender, Team, Mitteilungen; Eltern und Athleten: Termine, Kalender, Mitteilungen, Team), oben rechts Suche und Menü mit dem Rest.
- **Abstände:** Raster 4 px, im Alltag 8 / 12 / 16 / 24 / 40.
- **Tippflächen:** mindestens 44 px, Zusage-Knöpfe auf der Terminseite 54 px (Handschuhe in der Halle), in der Terminliste als Segmentschalter 48 px (Plan-Design-Review 21.12., D1). Hover-Zustände nur mit Maus (`@media (hover: hover)`), damit am Handy nach dem Tippen nichts hängen bleibt.

## Elevation & Depth

Tiefe entsteht über Flächenhelligkeit (Grund, Gruppe, Füllung), nicht über Rahmen. Schatten nur für schwebende Dinge (Fenster in Mockups, Meldungen, Menüs): weich und mit Versatz, z. B. `0 20px 50px -20px rgb(0 0 0 / .35)`. Die Werkzeugleiste oben bleibt beim Scrollen stehen, hat eine feste Fläche (`background` bzw. `background-dark`) und zeigt eine Trennlinie (`separator`), sobald Inhalt darunter liegt. Keine durchscheinenden Ebenen. Keine Leucht-Ränder, keine Verläufe.

## Shapes

`sm` 6 px für Einträge der Seitenleiste und kleine Flächen im Kalender, `md` 9 px für Knöpfe, Segmentschalter und Eingabefelder, `lg` 14 px für gruppierte Listen, Kennzahlen und Meldungen, `full` für Status-Pillen, Avatare und die Trikotnummer. Innen liegende Ecken = äußere Ecke minus Abstand (Segment: 9 außen, 7 innen bei 2 px Abstand).

## Components

- **Primärknopf:** Fläche `tint`, Text `on-tint`, Hover etwas heller, gedrückt `scale(.97)`, Fokus sichtbarer Ring in Vereinsfarbe, deaktiviert 45 % Deckkraft mit Erklärung daneben.
- **Sekundärknopf:** `tint-soft` als Fläche (12 % der Vereinsfarbe, im Code per `color-mix` aus der echten Vereinsfarbe berechnet), Text `tint`.
- **Zusage-Knöpfe:** drei große Knöpfe nebeneinander (Ja, Vielleicht, Nein), gewählt = volle Statusfarbe mit weißem Text. Als Fläche dienen in beiden Modi `success`, `warning` bzw. `error` aus dem hellen Satz (Weiß darauf mindestens 4.5:1); die hellen `*-dark`-Töne sind nur für Text und Symbole auf dunklem Grund. Ein Tipp speichert sofort, ohne Rückfrage.
- **Terminliste („Termine“):** oben „Für dich zu tun“ (Einwilligung, offene Fragebögen und Check-ins, neue Mitteilungen) als gruppierte Liste statt einzelner Hinweiskästen, darunter der nächste Termin groß (Uhrzeit in der Nummernstufe, Fläche `tint-soft`), dann die übrigen Termine nach Wochen („Diese Woche“, „Nächste Woche“, „Woche ab …“). Je Kind eine Zeile: Name, daneben Segmentschalter Ja, Vielleicht, Nein (gewählt: Ja `success`, Nein `error`, Vielleicht helle Fläche mit Symbol in `warning`; Symbol nur im gewählten Segment). Titel und Zeit führen zum Termin. Ab zwei Kindern Filter „Alle, Kind 1, Kind 2“. Wer selbst Athlet ist, liest „Du“ statt des eigenen Namens.
- **Meldung mit Rückgängig (Toast):** erscheint unten nach jeder Änderung, die man bereuen könnte („Absage gespeichert · Rückgängig“), verschwindet nach 8 s, bleibt stehen, solange Maus oder Tastaturfokus darauf liegt, und wird für Screenreader angesagt (`role="status"`). „Rückgängig“ ist per Tastatur erreichbar. Ersetzt Bestätigungsdialoge.
- **Gruppierte Liste:** Zeilen mit Trennlinie ab Textbeginn (nicht volle Breite), rechts Wert oder Pfeil ›. Termine mit Datumsblock (Wochentag klein und grau in `text-muted`, Tag groß).
- **Segmentschalter:** statt Reitern und Filterknöpfen, 2–5 Optionen.
- **Status-Pille:** Hintergrund `*-bg`, Text Statusfarbe, immer mit Symbol oder Wort.
- **Beteiligung:** Ring (Termin-Zusagen) oder Balken (Athleten), unter 60 % in `warning`.
- **„Wer sieht das?“:** kleine Zeile mit Info-Symbol unter jeder Liste oder jedem Feld mit persönlichen Daten. Längere Texte zeigen zwei Zeilen und „Mehr“.
- **Leerer Zustand:** Symbol, freundlicher Satz, nächster sinnvoller Schritt („Alles besetzt. Dienste im Januar ansehen“).
- **Formularfehler:** am Feld, in normaler Sprache, sagt was zu tun ist („Dieses Datum gibt es nicht. Bitte TT.MM.JJJJ prüfen.“).
- **Live-Erfassung an der Bande:** Anzeigetafel und Knöpfe bilden eine Einheit. Links steht immer das eigene Team, rechts der Gegner, von der Tafel über die Schüsse bis zu den Knöpfen; die Knöpfe heißen nur „Tor“, „Schuss“, „Bully gewonnen“, „Strafe“, die Spalte sagt, für wen. „Tor“ ist das größte Ziel (88 px), für uns als Primärknopf, für den Gegner als Sekundärknopf. Ein Schuss ist ein Tipp mit „Rückgängig“. In Ereignislisten steht links eine feste Spalte mit dem Zwischenstand nach jedem Tor, Schüsse sind leiser gesetzt.
- **Betrag (`Money`):** immer mit zwei Nachkommastellen und Währung, Ziffern gleich breit, bricht nie um, Minus als Zeichen und nie nur in Rot.
- **Betragsfeld (`MoneyField`):** rechtsbündig, nimmt Komma, Tausenderpunkte und „€“ an, schreibt den Betrag beim Verlassen aus; Unlesbares bleibt stehen und wird am Feld erklärt.
- **Summenfeld (`SumPanel`):** Beschriftung links, Betrag rechts, die Endsumme größer unter einer Linie. Am Rechner rechts neben dem Inhalt, am Handy darunter.
- **Endgültige Schritte:** Was sich nicht zurücknehmen lässt (Rechnung ausstellen), fragt mit Empfänger und Betrag nach, der Knopf nennt die Handlung, und der Fokus liegt auf „Zurück“ (`careful`).
- **Kalender:** heute als dunkler Kreis (`text`), Spiele in Vereinsfarbe, Training in `info`, abgesagt durchgestrichen in `error`.

Jede Komponente braucht Zustände für leer, lädt, Fehler und sehr langen Inhalt.

## Do's and Don'ts

- Do: Ein Tipp pro Aufgabe, danach Rückgängig anbieten statt vorher nachfragen.
- Do: An jede Liste mit Namen oder persönlichen Daten die Zeile „Sichtbar für …“ setzen.
- Do: Alle Texte in einfachem Deutsch, ohne Fachjargon und ohne englische Fehlermeldungen.
- Do: Kontrast der Vereinsfarbe automatisch prüfen, nie blind übernehmen.
- Do: Nur zeigen, was die Rolle braucht und der Verein eingeschaltet hat. Ausgeschaltete oder noch nicht gebaute Module erscheinen nicht im Menü.
- Do: Neue Termine über einen Knopf „Neuer Termin“; bei mehreren Teams fragt er nach dem Team.
- Don't: Keine zweite Farbe für die Bedienung neben der Hauptfarbe. Akzentfarben des Vereins nur an den drei Stellen aus „Akzentfarben des Vereins“. Keine Verläufe, keine Emojis als Symbole.
- Don't: Keine Karte in einer Karte, keine farbigen Seitenstreifen an Karten.
- Don't: Kein Bestätigungsdialog für umkehrbare Aktionen. Dialoge nur für Dinge, die nicht rückgängig zu machen sind (Konto löschen, Daten anonymisieren).
- Don't: Keine Schrift von Google Fonts oder anderen fremden Servern laden.
- Don't: Keine Marken, Logos, Schriften, Symbole, Texte oder unverwechselbaren Gestaltungen anderer Produkte übernehmen oder nachbauen. Keine fremden Produktnamen in Oberfläche, Code, Doku oder Marketing, außer wo es technisch nötig ist (z. B. „Kalender-Abo für Google, Apple, Outlook“, Push-Dienste in den Datenschutzunterlagen). OpenHockey entwickelt seine Gestaltung eigenständig.

## Motion

- **Approach:** intentional, aber zurückhaltend. Bewegung bestätigt, was passiert ist.
- **Easing:** ease-out `cubic-bezier(0.16, 1, 0.3, 1)` zum Erscheinen und Verschwinden, ease-in-out `cubic-bezier(0.65, 0, 0.35, 1)` für Verschiebungen, nie ease-in.
- **Duration:** Drücken und Hover 100–150 ms, Segmentschalter und Zusage-Knöpfe 200 ms, Meldungen und Seitenpanels 300 ms.
- **The one authored moment:** Die Zusage: Knopf füllt sich in der Statusfarbe, die Zahl der Zusagen ändert sich mit, unten erscheint „Zusage gespeichert · Rückgängig“.
- Unter `prefers-reduced-motion: reduce` keine Übergänge.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-14 | Erstes Designsystem angelegt | /design-consultation mit Nicos Leitlinie |
| 2026-12-14 | Arbeitsplatz am Rechner mit Seitenleiste nach Bereichen, Kennzahlen, Athletenprofil, Vereinskalender | Trainer und Verein brauchen Überblick über viele Daten, spätere Module (Training, Tests, Gesundheit) bekommen von Anfang an ihren Platz |
| 2026-12-14 | Ruhige Gestaltung mit gruppierten Listen, Segmentschaltern und großen Titeln, Fokus Usability | Nico: positive User Experience und gute Usability |
| 2026-12-14 | Vereinsfarbe als einzige Akzentfarbe | „Gehört dem Verein, nicht einem Konzern“ |
| 2026-12-14 | Eine Schrift: Atkinson Hyperlegible Next, selbst gehostet | Lesbarkeit für alle Altersgruppen, OFL-1.1, keine Google-Fonts-Verbindung (DSGVO) |
| 2026-12-14 | Keine Bezüge zu fremden Produkten oder Marken | Nico: es muss alles getan werden, um nicht abmahnfähig zu sein |
| 2026-12-14 | Rückgängig statt Rückfrage | Weniger Aufwand für Trainer und Eltern, Fehler bleiben folgenlos |
| 2026-12-14 | Eigene Werte für Dunkelmodus, Schriftstufen, Werkzeugleiste und Toast; Kontrastregel für beide Modi | /review PR 58: Kontrast im Dunkelmodus zu niedrig, Werte zu nah an einer fremden Vorlage |
| 2026-12-18 | Live-Erfassung als Bandenkonsole (Seite = Spalte), Zwischenstand in Ereignislisten | /frontend-design: an der Bande zählt der Platz, nicht das Lesen jedes Knopfs |
| 2026-12-18 | Konzept „Eisfläche und Rückennummer“: Nummernstufe 800, Navigation mit sechs Kerneinträgen, „Heute“ mit Aufgaben statt Kennzahlen, Suche oben, Konto beim Namen | /frontend-design, von Nico freigegeben: weniger Einträge, Zahlen als Charakter, zuerst sehen, was zu tun ist |
| 2026-12-18 | Zusagen als vier Zahlen (Ja, Vielleicht, Nein, Offen) mit Punkt und Wort, Namen nach Antwort gruppiert („Offen“ zuerst); Wochentag im Datum wie geschrieben und grau statt rot in Großbuchstaben; heute im Kalender dunkel statt rot; Angaben mit Komma statt Mittelpunkt | /frontend-design, Konzept Teil 2: Rot nur für Absagen und Fehler, Zahlen zuerst |
| 2026-12-18 | Kader als Athletenbogen (Rückennummer groß, Name, Position, Beteiligung als Balken, Ausfall; am Rechner eine Zeile mit Spaltenköpfen), Athletenprofil mit Trikotzahl im Kopf und Spielwerten als Zahlenfeldern | /frontend-design, Konzept Teil 3: der Kader liest sich wie ein Spielberichtsbogen |
| 2026-12-18 | „Mein Konto“ als Übersicht (wer du bist, Athletenprofile, je Bereich eine Zeile mit Stand) mit Unterseiten /konto/benachrichtigungen, /kontakt, /kalender, /eltern, /daten; Hinweise verlinken direkt dorthin | /frontend-design, Konzept Teil 4: eine lange Seite mit fünf Formularen wird zu einer kurzen Liste |
| 2026-12-18 | Lange Verwaltungsseiten (Einstellungen, Verwaltung) bekommen am breiten Bildschirm ein festes Seitenverzeichnis links (Sprung zu jedem Abschnitt); Aufzählungen überall mit Komma, bei Listen mit eigenen Kommas mit Semikolon, kein Mittelpunkt mehr | /frontend-design, Konzept Teil 5: wer etwas einstellen will, findet den Abschnitt ohne Scrollen |
| 2026-12-21 | Navigation je Rolle: Eltern und Athleten 4 Einträge (Termine, Kalender, Mitteilungen, Team), Trainerstab 7 plus „Verein“ als Sammelseite, „Leistung“ bündelt die Leistungsmodule, keine „bald“-Einträge; Trainerstab landet nach der Anmeldung auf „Heute“; ein Knopf „Neuer Termin“ | Nico nach dem Test von v0.9.0: „sehr unübersichtlich“; Vorschlag Vereinfachung 21.12. von Nico freigegeben |
| 2026-12-21 | Terminliste: „Für dich zu tun“, nächster Termin groß, Wochenüberschriften, Zusage je Kind als Segmentschalter 44 px, Kinderfilter, „Du“ für das eigene Athletenkonto | Vereinfachung Teil B nach der freigegebenen Vorschau; Höhe 44 px vorläufig, bis Nico über D1 entscheidet |
| 2026-12-21 | Seltene Formulare (Person einladen, Teamwechsel beantragen, Neuer Testtag) öffnet erst ein Knopf; Saisonwechsel zeigt Teams erst nach der Zielsaison; Hinweise in Masse als eine Zahl mit Filter statt einer Pille je Zeile | Vereinfachung Teil D (N4–N6) |
| 2026-12-21 | Terminformular: Training vorbelegt, Ende 75 Minuten nach Beginn (änderbar), Eiszeiten des Teams als Schnellauswahl, Ort direkt nach Halle; leere Bereiche (Dienste, Spalte „Beteiligung“, Hallenfilter für Eltern) ausgeblendet | Vereinfachung Teil E (U3, U10–U12, N8) |
| 2026-12-22 | Theme: Hell/Dunkel und hoher Kontrast selbst wählbar (je Gerät), Systemkontrast und Windows-Kontrastdesigns unterstützt, Statusleiste in Grundflächenfarbe, Bildlaufleisten in Textfarbe, Hover nur mit Maus, Zusage-Segment 48 px | Nico: UI und UX nach aktuellen Erkenntnissen; WCAG 2.2 bleibt Maßstab, weil WCAG 3 noch kein Kontrastverfahren festgelegt hat; Plan-Design-Review D1 |
| 2026-12-22 | Zusage in der Terminliste als Radiogruppe (Pfeiltasten, Name mit Termin), ohne Netz in der Warteschlange mit „wird gesendet“, nach „Nein“ Hinweis auf eigene Dienste; Suche findet alte Menünamen; „Mein Konto“ als Zeile unter Team; ab vier Kindern Auswahlliste | Plan-Design-Review D5–D7, D9, D11 (Empfehlungen als Arbeitsgrundlage, im Projekt abgestimmt) |
| 2026-12-31 | Vereinslogo und bis zu zwei Akzentfarben am Vereinskopf, an der Trikotzahl und auf Ausdrucken; Knöpfe und Links bleiben in der Hauptfarbe | Nico: viele Vereine haben bis zu drei Farben, das Logo fehlte. Ersetzt „Vereinsfarbe als einzige Akzentfarbe“ vom 14.12. nur insoweit |
| 2027-01-01 | Eigene Verwaltung für Admins mit eigenem Menü, Startseite „Zu erledigen“, Seite je Modul mit Untermodulen und Protokoll; ersetzt die lange Seite „Einstellungen“ samt Seitenverzeichnis (18.12.) | Nico: Es fehlt eine zentrale Verwaltung des Vereins, alles soll über Module und Untermodule laufen; Plan docs/Verwaltung-Plan.md |
| 2027-01-01 | Finanzen: eigener Abschnitt im Menü der Verwaltung, auch für Personen ohne Adminrolle; Überblick beginnt mit „Zu erledigen“; `Money`, `MoneyField`, `SumPanel`, Rückfrage vor endgültigen Schritten | M29 Teil A, docs/Finanzen-Plan.md, Abschnitt 18 |
