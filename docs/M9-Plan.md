# M9 Arbeitsplatz: Umbau der Oberfläche nach DESIGN.md

Stand: 14.12.2026, GStack `/plan-eng-review` gegen `main` d961077 (Version 0.2.1).
Status: **freigegeben**, D1 und D2 von Nico am 14.12. entschieden (beide A).

Ziel: Die Web-Oberfläche wird nach `DESIGN.md` umgebaut. Alle heutigen Funktionen bleiben, sie bekommen nur einen festen Platz in einem ruhigen, einheitlichen Arbeitsplatz (Rechner) und einer einfachen Handyansicht (Eltern, Spieler). Es kommen **keine neuen Fachfunktionen** dazu. Neue Ansichten zeigen nur Daten, die es schon gibt.

## 0. Wichtigste Befunde vorab

1. **Die heutige Oberfläche ist klein (ca. 1 500 Zeilen in 20 Dateien) und besteht nur aus Inline-Styles** (`apps/web/lib/ui.tsx:5-10`, 230 `style=`-Stellen). Ein Umbau Seite für Seite ist darum günstig. Es gibt keine CSS-Datei, keine Komponenten, keine Web-Unit-Tests (`apps/web/package.json:10`: `"test": "echo 'keine Web-Tests in M0'"`).
2. **Die Vereinsfarbe gibt es im Datenmodell noch nicht** (`packages/db/src/schema.ts:75-79`, `clubs` hat nur `name`, `timezone`). DESIGN.md baut aber alles auf ihr auf. M9 braucht eine Spalte, ein Feld in der Verwaltung und die Kontrastregel als Test.
3. **„Rückgängig statt Rückfrage“ geht nur, wo die Aktion wirklich umkehrbar ist.** Heute stehen 11 `confirm()`-Dialoge in der Oberfläche. Absagen und Teamwechsel verschicken sofort Mails (`apps/web/app/events/[id]/page.tsx:58`, `apps/web/app/transfers/page.tsx:54`), Dienst und Fahrt löschen verlieren Eintragungen. Diese bleiben Dialoge (DESIGN.md erlaubt Dialoge für nicht umkehrbare Dinge). Rückgängig-Meldungen bekommen Zusage, Ausfallmeldung, Dienst ein-/austragen und Mitfahrt, denn dort stellt der vorige Zustand per vorhandenem Endpunkt alles wieder her.
4. **Links aus Mails und Push müssen gleich bleiben**: `/me`, `/events/:id`, `/reset`, `/invite` (`apps/api/src/push.ts:74,87`, `apps/api/src/event-access.ts:32`). Neue Seiten bekommen neue Pfade, alte Pfade werden nicht umbenannt.
5. **Trainer sehen heute keine Spielerliste.** `GET /players` braucht `player:manage` (nur Admin und Kaderverantwortliche, `packages/shared/src/permissions.ts:301-303`). Trainer sehen nur Vornamen und Zusagen je Termin (`rsvp:view_names`, `permissions.ts:291-293`) und die Ausfallliste ihres Teams. Ein Spielerprofil für Trainer ist eine Rechteänderung → **D2** (entschieden: A, nur wenige Felder, nur eigenes Team).
6. **Die E2E-Tests hängen am heutigen Aufbau** (222 `getBy…`-Aufrufe, viele `locator("section", { hasText })`). Jede umgebaute Seite muss ihre Tests im selben PR mitziehen, die Abläufe selbst dürfen sich nicht ändern.

## 1. Scope-Check

**Was es schon gibt und wiederverwendet wird**
- Alle Fachdaten und Rechte: `can()` in `packages/shared/src/permissions.ts`, `eventsForActor()` in `apps/api/src/event-access.ts:35` (kann bereits Zeitraum `endsFrom`/`startsTo`).
- Zeitformat `fmt()`, `STATUS_DE`, `TYPE_DE` in `apps/web/lib/api.ts`, `useMe()` für Rollen.
- Fußzeile mit Version, Impressum, Datenschutz (`apps/web/lib/Footer.tsx`), bleibt inhaltlich gleich.
- Die Oberflächen-Prüfung für Tippflächen ≥ 44 px (`apps/e2e/tests/oberflaeche.spec.ts`).

**Kleinster Umfang, der das Ziel erreicht (Vorschlag D1 = A)**

| Teil | Inhalt | Neu im Backend |
|---|---|---|
| F Fundament | Tokens als CSS-Variablen (hell/dunkel), Schrift selbst gehostet, Grundkomponenten, Seitenleiste (Rechner) und Tab-Leiste (Handy), Rückgängig-Meldung | nein |
| V Vereinsfarbe | Spalte `club_settings.color`, Feld in `/admin`, automatische Kontrastberechnung | 1 Spalte, Feld im bestehenden Settings-Endpunkt |
| S Seiten | alle 14 heutigen Seiten auf die Komponenten umstellen, Handyansicht zuerst | nein |
| N Neue Ansichten | Startseite mit „Heute/Als Nächstes“ und Kennzahlen, Vereinskalender (Monat/Liste mit Teamfilter), Kader- und Spielerprofilseite | 3 reine Lese-Endpunkte |

Aufschiebbar ohne das Ziel zu gefährden: neue Ansichten (N) könnten nach M10 wandern (D1 = B). Bewusst nicht in M9: globale Suche, Profilfelder (Position, Rückennummer), Ankündigungen.

**Komplexität**: geschätzt 20 geänderte Dateien, ca. 15 neue Dateien (Komponenten, 3 Seiten, CSS, Tests), 1 Migration, 3 Lese-Endpunkte. Das liegt über der GStack-Schwelle (8 Dateien). Darum Aufteilung in **4 PRs** (Abschnitt 7), jeder einzeln lauffähig und mergebar.

**Suche nach Bausteinen (Projektregel: gepflegte Open-Source-Bibliotheken, AGPL-kompatibel)**

| Zweck | Wahl | Lizenz | Version | Warum |
|---|---|---|---|---|
| Barrierefreie Grundbausteine (Segmentschalter als `ToggleButtonGroup`, Dialog, Meldung/Toast, Menü, Tabs, Kalender-Raster) | `react-aria-components` | Apache-2.0 | 1.23.x | ungestylt, sehr gute Tastatur- und Screenreader-Unterstützung, deutsche Übersetzungen eingebaut, eigenes Aussehen bleibt frei |
| Symbole | `lucide-react` | ISC | 1.x | neutral, einzeln importierbar, keine fremde Markengestaltung |
| Schrift | `@fontsource-variable/atkinson-hyperlegible-next` | OFL-1.1 | 5.3.x | wie in DESIGN.md festgelegt, vom eigenen Server |
| Farbrechnung (Kontrast, Mischen) | `culori` | MIT | 4.x | WCAG-Kontrast und Farbmischung fertig, keine eigene Farbmathematik |
| Styling | CSS-Module + CSS-Variablen (in Next.js eingebaut) | – | – | keine weitere Abhängigkeit, passt zur CSP (`style-src 'self' 'unsafe-inline'`) |

Geprüfte Alternative: `@radix-ui/*` (MIT). Gleichwertig, aber Meldungen, Kalender und Segmentschalter sind bei React Aria in einem Paket und besser für Tastatur getestet. Ein fertiges Komponenten-Set mit eigenem Aussehen kommt nicht in Frage, weil DESIGN.md ein eigenständiges Aussehen verlangt.

## 2. Architektur

### Aufbau

```
apps/web
├─ app/layout.tsx           Schrift, tokens.css, <AppShell> (statt maxWidth 640 im body)
├─ app/globals/tokens.css   CSS-Variablen hell + dunkel (aus DESIGN.md, per Test abgeglichen)
├─ lib/theme.ts             Vereinsfarbe → --tint, --on-tint, --tint-text, --tint-soft (culori)
├─ lib/ui/                  Button, GroupedList/Row, Segmented, StatusPill, Toast(+useUndo),
│                           EmptyState, WhoSees, Field, DateBlock, Stat (je eine Datei + .module.css)
├─ lib/shell/               Sidebar (≥ 900 px), TabBar (< 900 px), Toolbar, nav.ts (eine Liste)
├─ app/start/               neue Startseite (Arbeitsplatz)   ← N
├─ app/kalender/            Vereinskalender                  ← N
├─ app/kader/, app/spieler/[id]/  Kader + Spielerprofil      ← N
└─ bestehende Seiten        gleiche Pfade, neue Komponenten  ← S
```

Navigation in **einer** Liste `lib/shell/nav.ts` (Bereich, Pfad, Symbol, Recht, `bald`). Seitenleiste und Tab-Leiste lesen beide daraus, damit keine zweite handgepflegte Liste entsteht.

Zuordnung der heutigen Seiten:

| Bereich in der Seitenleiste | Seiten |
|---|---|
| Start | `/me` (Eltern, Spieler: bleibt Startseite), `/start` (Trainer, Verein) |
| Kalender | `/kalender`, `/events/:id`, `/teams/:id/new`, Kalender-Abo |
| Kader | `/kader`, `/spieler/:id`, `/transfers`, `/stammdaten`, `/saisonwechsel` |
| Dienste & Fahrten | bleibt in `/events/:id` (Abschnitte), eigener Bereich erst mit eigener Übersicht |
| Leistung | Training, Tests, Gesundheit, Scouting als „bald“ ausgegraut |
| Verein | `/admin` (Verwaltung, Vereinsfarbe), Datenschutz („Meine Daten“) |
| Konto (unten) | Benachrichtigungen, Eltern-Zugriff, Abmelden, Vereinswechsel |

### Vereinsfarbe (Datenfluss)

```
Admin: /admin  ──PUT /club/appearance {color:"#RRGGBB"}──▶ club_settings.color (NULL = Standard #0B5CAD)
                                                         │
GET /me ──▶ me.club.color ──▶ lib/theme.ts (culori) ──▶ <html style="--tint:…;--on-tint:…;--tint-text:…;--tint-text-dark:…">
                                                         │
                         tokens.css: color-mix() für --tint-soft, Dunkelmodus per prefers-color-scheme
```

- Berechnung in `packages/shared/src/color.ts` (rein, testbar, auch fürs Backend nutzbar: Mails könnten später die Farbe nutzen).
- Validierung `^#[0-9A-Fa-f]{6}$` mit zod im Shared-Schema; Server speichert nur gültige Werte.
- Vor dem Laden von `/me` gilt die Standardfarbe. Kein Flackern, weil nur der Akzent wechselt.

### Lese-Endpunkte für die neuen Ansichten (nur bei D1 = A)

| Endpunkt | Inhalt | Recht | Wiederverwendung |
|---|---|---|---|
| `GET /events?from&to&team` | Termine im Zeitraum, alle sichtbaren Teams | `event:view` je Team | `eventsForActor()` mit `endsFrom`/`startsTo`, Limit 500 |
| `GET /teams/:id/overview` | Kader des Teams (Vorname, Name), Beteiligung der Saison je Spieler, offene Zusagen, offene Dienste der nächsten 14 Tage | `rsvp:view_names` (Trainerstab, Admin, Kader) | Zählung in einer SQL-Abfrage über `rsvps` |
| `GET /players/:id/profile` | Stammdaten nach Recht, Teams, letzte/nächste Termine mit Zusage, Ausfallmeldung, Eltern/Konto nur für `player:manage` | siehe D2 | vorhandene Abfragen aus `clubdata.controller.ts` und `availability.controller.ts` |

Alle drei sind reine Lesezugriffe innerhalb des eigenen Vereins (Mandantentrennung über `actor.clubId`, wie überall). Geburtsdatum, Elternkontakte und Kontostatus bleiben bei `player:manage`.

### Zwei Formen (Design-twice) für die neue Komponentenschicht

- **Form A (gewählt):** eigene, kleine Komponenten in `lib/ui/` auf React-Aria-Bausteinen, Aussehen nur über Tokens. Seiten importieren nur aus `lib/ui` und `lib/shell`.
- **Form B:** Seiten nutzen React Aria direkt und stylen jeweils selbst. Weniger Dateien, aber jede Seite entscheidet Aussehen und Zustände neu.
- Wahl A, weil die Komponente Zustände (leer, lädt, Fehler, langer Inhalt), Tippflächen und Kontrast einmal regelt und hinter einer kleinen Schnittstelle versteckt. Gegen Rote Fahne 7 (importierbare Interna): ESLint-Regel bzw. Test, der `react-aria-components` außerhalb `lib/ui` und `lib/shell` verbietet. Gegen Rote Fahne 8 (handgepflegte Liste): Test vergleicht die Farbwerte in `tokens.css` mit dem Kopf von `DESIGN.md`; Navigation nur in `nav.ts`. Gegen Rote Fahne 6 (zwei Wege): `card`, `btn`, `btnOn` aus `lib/ui.tsx` werden am Ende von PR 3 gelöscht.

### Sicherheit

- Keine neuen Schreibrechte außer der Vereinsfarbe (`club:settings`, nur Admin).
- `--tint` wird nur aus geprüftem Hex gesetzt, keine freie CSS-Eingabe (sonst CSS-Injektion über `style`).
- Schrift und Symbole kommen vom eigenen Server, CSP bleibt unverändert (`default-src 'self'` deckt Schriften).
- Spielerprofil: Prüfung je Feld serverseitig, nicht im Browser ausblenden.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehler | Abfangen |
|---|---|---|
| Vereinsfarbe | Admin wählt Hellgelb, weiße Schrift unlesbar | `on-tint` automatisch dunkel, Text-Variante abgedunkelt, Vorschau mit Kontrastwert im Formular |
| Rückgängig | Nutzer tippt „Rückgängig“ nach Seitenwechsel | Meldung lebt in der Shell, nicht in der Seite; Rückgängig setzt den gemerkten Vorzustand per gleichem Endpunkt; schlägt das fehl, Fehlermeldung statt stiller Fehler |
| Kalender | Verein mit vielen Teams, Monat > 500 Termine | Limit + Hinweis „Bitte Team wählen“, Teamfilter per Segmentschalter |
| Dunkelmodus | Vereinsfarbe sehr dunkel auf `group-dark` | `--tint-text-dark` hellt bis 4.5:1 auf (Test) |

## 3. Codequalität

- Gemeinsamer Code mit Beleg: `btn`/`btnOn`/`card`/`field` werden heute in 14 Dateien importiert (z. B. `app/me/page.tsx:4`, `app/stammdaten/page.tsx`, `lib/PushSettings.tsx`). Ersatz durch `Button`, `GroupedList`, `Field`. Geschätzt −230 `style=`-Stellen, +ca. 600 Zeilen Komponenten und CSS. Die Ersparnis liegt in Einheitlichkeit und Barrierefreiheit, nicht in Zeilen.
- Ladezustand, leere Liste und Fehler werden heute je Seite verschieden gelöst (`app/me/page.tsx:33-35`: „Lade ...“, `<p role="alert" style={{ color: "#a00" }}>`). Neu: `EmptyState`, `ErrorNote`, `Loading` aus `lib/ui`.
- Fehlertexte bleiben `errorText()` aus `lib/api.ts`, keine zweite Übersetzung.
- `layout.tsx:10` setzt `themeColor: "#1a5fb4"` und `body maxWidth 640`. Beides fällt weg bzw. wird zur Vereinsfarbe und zum Shell-Layout.

## 4. Tests

Neu:
- **Unit (vitest, `packages/shared`)**: `color.test.ts` – Kontrast ≥ 4.5:1 für `tint-text` auf `group` und `tint-text-dark` auf `group-dark` für Standardfarbe und 12 Grenzfarben (Weiß, Schwarz, Gelb, Hellgrün, Dunkelrot …); `on-tint` wählt die bessere Schrift; ungültige Hexwerte werden abgelehnt.
- **Unit**: `design-tokens.test.ts` – Farbwerte aus `DESIGN.md`-Kopf = Variablen in `tokens.css`.
- **API (vitest, vorhandene Testdatenbank)**: je Lese-Endpunkt Rechte-Matrix (Admin, Kader, Trainer eigenes/fremdes Team, Eltern, Spieler, anderer Verein → 404), Zeitraum-Grenzen beim Kalender, Beteiligung mit „vielleicht“ und abgesagten Terminen.
- **E2E (Playwright)**: Seitenleiste am Rechner und Tab-Leiste am Handy zeigen je Rolle nur erlaubte Einträge; Zusage mit „Rückgängig“ stellt den alten Stand her; Dunkelmodus (`colorScheme: 'dark'`) ohne Kontrastfehler über `@axe-core/playwright` (MPL-2.0) auf den Kernseiten; Vereinsfarbe ändern wirkt sofort.
- **Bestehende E2E**: bleiben inhaltlich gleich, nur Locator werden angepasst. Kein Test wird übersprungen.

Regression-Regel: Jede umgestellte Seite behält ihre `role="alert"`-/`role="status"`-Meldungen, damit Screenreader und Tests sie weiter finden.

Testplan für `/qa` nach dem Bau: Startseite je Rolle (Eltern Handy, Trainer Rechner, Admin), Zusage + Rückgängig, Termin anlegen/absagen (Dialog bleibt), Kalender Monat/Liste mit Filter, Spielerprofil je Rolle, Vereinsfarbe hell/dunkel, Tastaturbedienung der Seitenleiste, 320 px Breite, lange Namen.

## 5. Performance

- Schrift als variable WOFF2 (eine Datei, ca. 50 KB, `font-display: swap`), nur lateinische Teilmenge laden.
- `lucide-react` nur einzeln importieren (Tree-Shaking), React Aria nur benutzte Bausteine.
- `GET /teams/:id/overview`: eine gruppierte Abfrage statt einer je Spieler (Index `rsvps(event_id)` vorhanden, `events(team_id, starts_at)` prüfen).
- Kalender lädt nur den sichtbaren Monat.
- Messlatte: Seitengröße `/me` nach Build darf um höchstens 60 KB (gzip) wachsen; Wert vorher/nachher im PR nennen.

## 6. Entscheidungen

| Nr. | Frage | Empfehlung | Stand |
|---|---|---|---|
| D1 | Umfang M9: nur Umbau oder auch neue Ansichten (Start mit Kennzahlen, Vereinskalender, Kader/Spielerprofil)? | A: Umbau + neue Ansichten aus vorhandenen Daten + Vereinsfarbe | **A (Nico, 14.12.)** |
| D2 | Sehen Trainer die Kaderliste und das Spielerprofil ihres Teams? | A: ja, nur Name, Teams, Beteiligung, Termine, Ausfall; Geburtsdatum, Eltern und Konto bleiben bei Admin/Kader | **A (Nico, 14.12.)** |
| T1 | Bausteine | React Aria Components, lucide, culori, Fontsource, CSS-Module | technisch entschieden |
| T2 | Rückgängig vs. Dialog | Rückgängig nur bei Zusage, Ausfall, Dienst ein/aus, Mitfahrt; Dialog bleibt bei allem, was Mails auslöst oder Daten löscht | technisch entschieden, passt zu DESIGN.md |
| T3 | Pfade | alte Pfade bleiben, neue Seiten unter `/start`, `/kalender`, `/kader`, `/spieler/:id` | technisch entschieden |

## 7. Reihenfolge (4 PRs)

1. **PR A Fundament + Vereinsfarbe**: Abhängigkeiten, `tokens.css`, Schrift, `lib/ui`, `lib/shell` mit `nav.ts`, `color.ts` + Tests, Migration `0011_m9_vereinsfarbe.sql`, Feld in `/admin`. Alte Seiten laufen in der neuen Shell weiter.
2. **PR B Handyseiten**: Login, Passwort, Einladung, `/me`, `/events/:id` (mit Diensten und Fahrten), Ausfall, Rückgängig-Meldung. Das sind die Seiten der meisten Nutzer.
3. **PR C Verwaltungsseiten**: `/admin`, `/stammdaten`, `/saisonwechsel`, `/transfers`, `/teams/:id/new`, Einstellungen; alte `lib/ui.tsx`-Stile löschen.
4. **PR D Neue Ansichten** (nur bei D1 = A): 3 Lese-Endpunkte, `/start`, `/kalender`, `/kader`, `/spieler/:id`.

Jeder PR: `/review`, CI grün (Typecheck, Unit, E2E, Compose-Smoke). Nach PR D: `/design-review` und `/qa`.

## 8. NOT in scope

- Neue Fachfunktionen: Profilfelder (Position, Rückennummer), Ankündigungen, Abstimmungen, Training, Statistik, Gesundheit (M10 ff.).
- Globale Suche in der Werkzeugleiste (Feld erst mit M11).
- Eigener Bereich „Dienste & Fahrten“ mit Übersicht über alle Termine.
- Vereinslogo-Upload.
- Mails im neuen Aussehen (bleiben schlicht, DESIGN.md: „Read, schlicht“).

## 9. Was es schon gibt

`eventsForActor()` mit Zeitraum, `can()`-Rechte, `useMe()`, `fmt()`, `errorText()`, Fußzeile, PWA-Manifest und Service Worker (bleiben), Tippflächen-Test, Playwright-Setup mit Mail-Senke, Compose-Smoke.

## 10. Prüfzeilen (Reality rows)

- REALITY: premise-table pass – Befunde 1–6 mit Datei:Zeile belegt, unverifiziert=1 (Index `events(team_id, starts_at)`) `packages/db/src/schema.ts`
- REALITY: already-done pass – kein Umbau auf `main`, nur DESIGN.md (PR 58) und offener PR 59 `DESIGN.md`
- REALITY: surface-check pass – Lizenzen und Versionen aus der npm-Registry geprüft (14.12.2026)
- REALITY: binding-decisions pass – DESIGN.md, Regel „keine fremden Produktnamen“, Mandantentrennung, Datenschutz-Check vor echtem Verein beachtet `DESIGN.md`
- REALITY: numbers finding – Dateizahlen und Zeilen sind Schätzungen aus `wc`/`grep`, als solche gekennzeichnet
- REALITY: deferred-asks pass – alle Seiten aus der Zuordnungstabelle haben einen Platz, nichts entfällt
- REALITY: pr-count pass – 4 PRs, je mit eigener CI und `/review`

## Fehlerarten

| Fehler | Test? | Fehlerbehandlung? | Sichtbar für Nutzer? |
|---|---|---|---|
| Ungültige Vereinsfarbe gespeichert | ja (zod + API) | 400 mit deutschem Text | ja, am Feld |
| Rückgängig schlägt fehl (Netz) | ja (E2E mit abgebrochener Anfrage) | Fehlermeldung, alter Stand neu laden | ja |
| Trainer ruft fremdes Spielerprofil auf | ja (API-Matrix) | 404 | ja |
| Kalender zu viele Termine | ja | Limit + Hinweis | ja |
| Schrift lädt nicht | nein (Fallback) | `system-ui` | nur optisch |

## Worktree-Parallelisierung

PR A muss zuerst kommen. Danach können PR B, PR C und die Backend-Hälfte von PR D (Endpunkte + API-Tests) parallel laufen; die Seiten von PR D brauchen PR A.

## Implementation Tasks

- [ ] A1 Abhängigkeiten + Lizenzen im PR nennen (react-aria-components Apache-2.0, lucide-react ISC, culori MIT, Fontsource OFL-1.1, @axe-core/playwright MPL-2.0)
- [ ] A2 `tokens.css` + Test gegen DESIGN.md
- [ ] A3 `packages/shared/src/color.ts` + Tests
- [ ] A4 Migration Vereinsfarbe, `PUT /club/appearance`, `me.club.color`
- [ ] A5 `lib/ui` Komponenten, `lib/shell` mit `nav.ts`, Toast mit Rückgängig
- [ ] B1–B5 Handyseiten umstellen, E2E-Locator mitziehen
- [ ] C1–C6 Verwaltungsseiten umstellen, alte Stile löschen
- [ ] D1–D3 Lese-Endpunkte mit Rechte-Tests
- [ ] D4–D7 Start, Kalender, Kader, Spielerprofil

## Abschluss

D1 und D2 entschieden. Nächster Schritt: bauen (PR A), dann `/review`, nach PR D `/design-review` und `/qa`.
