# M10 Kader und Profile

Stand: 15.12.2026, GStack `/plan-eng-review` gegen `main` 543aeef (Version 0.3.0).
Grundlage: Milestone „M10 Kader und Profile“ mit den Issues #80 bis #85 (von Nico am 15.12. übernommen, Umfang per `/plan-eng-review` schärfen).
Status: **Plan fertig, technisch entschieden. D1 und D2 liegen bei Nico** (Abschnitt 6). Teil A und B hängen nicht an D1/D2 und werden schon gebaut.

Ziel: Der Kader bekommt die Angaben, die Training, Spiel und Statistik (M12, M13) später brauchen. Spieler bekommen sportliche Angaben, der Trainerstab ein Profil, Ehemalige und Leihspieler werden sichtbar, Familien und Spieler pflegen freigegebene Angaben selbst, jedes Team hat eine Kontaktliste mit Einwilligung, und Hallen werden als Ressource mit Belegung geplant.

## 0. Wichtigste Befunde vorab

1. **Es gibt keine Telefonnummer im System.** Konten haben nur `email` und `name` (`packages/db/src/schema.ts:18-37`). Kontaktliste (#84) und Trainerstab-Profil (#81) brauchen eine neue, **vereinsbezogene** Kontaktzeile mit Einwilligung je Angabe. Vereinsbezogen, weil die Mandantentrennung sonst bricht: Wer in zwei Vereinen ist, soll pro Verein entscheiden, und „Aus Verein entfernen“ (`apps/api/src/club-leave.ts:84-97`) muss die Zeile des einen Vereins löschen können.
2. **Rückennummern hängen am Team, nicht am Spieler.** Mitgliedschaften werden bei Teamwechsel und Saisonwechsel neu angelegt (`team_memberships` mit Zeitraum, `schema.ts:162-175`). Eine Nummer als Spalte dort ginge bei jeder neuen Zeile verloren. Eigene Tabelle `(team, spieler) → Nummer` mit Unique `(team, nummer)`: doppelte Nummern im Team verhindert die Datenbank.
3. **Löschung und Auskunft müssen jedes neue Feld kennen.** `anonymizePlayer` (`apps/api/src/privacy.controller.ts:47-75`) setzt heute Name und Geburtsdatum zurück, der Export (`privacy.controller.ts:94-133`) listet Tabellen einzeln auf. Jedes neue Feld braucht beides plus eine Zeile im Löschkonzept, sonst bleiben nach der Anonymisierung Größe, Gewicht oder Telefonnummer stehen.
4. **„Ehemalige“ gibt es schon, nur ohne Namen.** Spieler ohne laufende oder künftige Mitgliedschaft bleiben heute einfach in der Stammdatenliste (`apps/api/src/clubdata.controller.ts:246`, Kommentar „Ehemalige ohne Team“). Es fehlt Kennzeichnung, „ehemalig seit“, Historie und ein Umgang mit Fristen. Das Löschkonzept sagt ausdrücklich: keine automatische Löschung nach Austritt (`docs/datenschutz/Loeschkonzept.md:39`) → **D1**.
5. **Termine kennen keinen Ort als Ressource.** `events.location` ist Freitext (`schema.ts:213`), Konflikte gibt es nicht. Eine Halle als Ressource braucht eine Tabelle, einen optionalen Verweis am Termin und eine Prüfung beim Anlegen und Ändern, auch für Serien (`events.controller.ts:84-91` legt bis zu 52 Termine auf einmal an).
6. **Selbstpflege berührt den Rechtekern.** Heute schreiben nur `player:manage`-Rollen Spielerdaten (`packages/shared/src/permissions.ts:146-151`). Eltern und Spieler dürfen nur über Sonderregeln (`selfOrParentMay`, `permissions.ts:322-381`). Selbstpflege kommt als eigene Aktion mit derselben Regel wie Ausfallmeldungen (Eltern mit Stellvertretung bzw. der Spieler selbst), die erlaubten Felder legt ein Vereinsschalter fest.

## 1. Scope-Check

**Was es schon gibt und wiederverwendet wird**
- Rechtekern `can()`, Rollenkatalog und Rechte-Matrix-Test (`packages/shared/src/permissions.ts`, `permissions.matrix.test.ts`). Neue Aktionen sind je eine Zeile im Katalog plus Matrix-Zeilen.
- Spielerprofil- und Kader-Endpunkte aus M9 (`apps/api/src/views.controller.ts:75-203`) und die Seiten `/kader`, `/spieler/:id`. M10 erweitert sie, statt neue Seiten zu bauen.
- `writeWithAudit` für jede Änderung, `removeFromClub` und `anonymizePlayer` als einzige Stellen für Austritt und Löschung.
- Vereinskalender mit Teamfilter (`GET /events`, `apps/web/app/kalender/page.tsx`), bekommt einen Hallenfilter.
- Ausschlusszwang per `btree_gist` ist schon eingerichtet (`packages/db/drizzle/0001_membership_no_overlap.sql:1`), nutzbar für Leihzeiträume.
- Oberflächen-Bausteine aus M9 (`apps/web/lib/ui`), Dialog `useConfirm`, `WhoSees`-Hinweis „Wer sieht das?“.

**Kleinster Umfang, der das Ziel erreicht**

| Teil | Issues | Inhalt | Neu im Backend |
|---|---|---|---|
| A Spielerprofil | #80, #83 | Position, Schusshand, Rückennummer je Team, Größe/Gewicht nur mit Vereinsschalter; Selbstpflege freigegebener Felder | 4 Spalten `players`, Tabelle `player_numbers`, 2 Spalten `club_settings`, 3 Endpunkte |
| B Trainerstab und Kontakte | #81, #84 | Funktion im Team, Lizenzen, eigene Kontaktdaten mit Einwilligung je Angabe, Kontaktliste je Team | Tabelle `person_profiles`, 1 Spalte `staff_assignments`, 4 Endpunkte |
| C Ehemalige und Leihe | #82 | Kennzeichnung „ehemalig seit“, Historie im Profil, Frist nach D1, Leihe (zu uns / von uns) mit Zeitraum und anderem Verein | Tabelle `player_loans`, 1 Spalte `club_settings`, 3 Endpunkte |
| D Hallen | #85 | Hallen und Eisflächen pflegen, Termin wählt Halle, Belegung im Kalender, Warnung bei Überschneidung | Tabelle `venues`, 1 Spalte `events`, 3 Endpunkte |

Aufschiebbar ohne das Ziel zu gefährden (siehe D2): Eiszeit-Kontingente und Material.

**Komplexität**: geschätzt 25 bis 30 geänderte Dateien [geschätzt], 4 neue Tabellen, 1 Migration je Teil, 1 neuer Controller (`profiles.controller.ts`) und 1 für Hallen (`venues.controller.ts`). Das liegt über der GStack-Schwelle (8 Dateien, 2 neue Klassen). Darum 4 Teile mit je eigener Migration und eigenen Tests, aber **ein PR** (Branch-Vorgabe: ein Arbeitsbranch je Thread; Teile als einzelne Commits, einzeln prüfbar). Die kleinere Anordnung (ein Controller für alles) wurde geprüft und verworfen: Hallen haben mit Profilen nichts gemeinsam, ein Sammel-Controller würde zwei Rechtebereiche mischen.

**Suche nach Bausteinen (Projektregel: gepflegte Open-Source-Bibliotheken, AGPL-kompatibel)**

| Zweck | Wahl | Lizenz | Version | Warum |
|---|---|---|---|---|
| Telefonnummern prüfen und einheitlich speichern (E.164), für `tel:`-Links anzeigen | `libphonenumber-js` | MIT | 1.13.x | Standard für Rufnummern, kleine Metadaten-Variante, kein eigener Regex |
| Überschneidung von Zeiträumen (Hallen, Leihe) | PostgreSQL `tstzrange`/`daterange` mit `&&` und Ausschlusszwang | – | eingebaut | keine Abhängigkeit, Index-gestützt |

Keine weitere Bibliothek nötig: Formulare, Listen und Dialoge kommen aus den M9-Bausteinen.

## 2. Architektur

### Datenmodell (Migrationen 0012 bis 0015)

```
players            + position  (player_position: goalie | defense | forward, NULL)
                   + shoots    (shoots: left | right, NULL)
                   + height_cm (int 80..230, NULL)  ┐ nur wenn club_settings.body_metrics_enabled
                   + weight_kg (int 15..150, NULL)  ┘
player_numbers     (team_id, player_id) PK, number int 0..99, UNIQUE (team_id, number)
club_settings      + body_metrics_enabled bool DEFAULT false
                   + self_edit_fields text[] DEFAULT '{}'   (Teilmenge von position, shoots, body)
                   + former_review_months int NULL          (Teil C, nur bei D1 = A oder B)
person_profiles    (user_id, club_id) PK, phone text NULL (E.164), share_phone bool, share_email bool,
                   licenses jsonb DEFAULT '[]'  (Liste {name, validUntil?}, wird immer ganz gelesen/geschrieben)
staff_assignments  + title text NULL   (Funktion im Team, z. B. „Torwarttrainer“)
player_loans       id, player_id, direction (in | out), other_club text, starts_on, ends_on date,
                   EXCLUDE (player_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&)
venues             id, club_id, name, kind (ice | hall | other), address NULL, archived_at NULL,
                   UNIQUE (club_id, lower(name))
events             + venue_id uuid NULL → venues, INDEX (venue_id, starts_at) WHERE venue_id IS NOT NULL
```

Warum Spalten an `players` statt eigener Profiltabelle: Die Felder werden immer mit dem Spieler gelesen, einzeln geändert und beim Anonymisieren zusammen geleert. Eine 1:1-Tabelle brächte nur einen Join mehr. `licenses` als JSON, weil die Liste nur als Ganzes gelesen und geschrieben wird und keine Abfrage nach einzelnen Lizenzen nötig ist (Erinnerung an ablaufende Lizenzen ist nicht in M10).

### Rechte (eine Quelle: `permissions.ts`)

| Neue Aktion | Ressource | Wer (Rolle) | Sonderregel Eltern/Spieler |
|---|---|---|---|
| `profile:sport` Position, Schusshand, Größe/Gewicht, Rückennummer ändern | `player` (Teams des Spielers bzw. das Team der Nummer) | Admin, Kaderverantwortliche, Trainerstab der Teams | – |
| `profile:self` freigegebene Felder des eigenen Kinds bzw. von sich selbst ändern | `player` | – | Spieler selbst; Eltern mit Stellvertretung und `canRsvp` (wie Ausfallmeldung). Welche Felder, prüft der Controller gegen `self_edit_fields` |
| `contacts:view` Kontaktliste eines Teams | `team` | Admin, Kaderverantwortliche, Trainerstab des Teams | Spieler im Team, Eltern mit `canViewSchedule` eines Kinds im Team |
| `venue:manage` Hallen pflegen | `club` | Admin | – |

Sehen der sportlichen Angaben folgt `player:view` (wer das Profil sehen darf, sieht Position und Nummer). Größe und Gewicht zeigt der Server nur, wenn der Vereinsschalter an ist. Lizenzen sehen nur die Person selbst und Admins; im Team sichtbar sind Name, Rolle, Funktion und nur die **freigegebenen** Kontaktangaben.

### Kontaktliste (Datenfluss)

```
GET /teams/:id/contacts  ──can(contacts:view, team)──┐
                                                      ▼
  Trainerstab des Teams ── staff_assignments + person_profiles(club) ── Name, Rolle, Funktion, [Telefon], [E-Mail]
  Familien             ── teamPlayersAt(now) → parent_player_links (aktiv) → person_profiles  ── Kind (Vorname, Nachname), Eltern mit [Angaben]
  Spieler mit Konto    ── players.user_id → person_profiles                                       ── [Angaben]
  [..] nur wenn share_phone / share_email = true. Standard: nichts freigegeben.
```

Kinder ohne eigenes Konto haben keine eigenen Kontaktangaben; erreichbar sind sie über ihre Eltern. Der Trainerstab erscheint immer mit Name und Aufgabe. Familien erscheinen erst, wenn ein Elternteil (oder der Spieler mit eigenem Konto) etwas freigibt; das Kind dann mit Vorname und Initial (beim Bau entschieden: eine Namensliste aller Familien ohne Freigabe wäre schon eine Weitergabe).

### Hallen und Konflikte (Datenfluss)

```
POST /teams/:id/events {…, venueId?, allowConflict?}
   │  venueId gehört zum Verein und ist nicht archiviert, sonst 400
   ▼
 für jeden Termin der Serie: geplante Termine derselben Halle mit
   tstzrange(starts_at, ends_at) && neuer Zeitraum  (Index venue_id, starts_at)
   │
   ├─ keine Überschneidung ──────────────► anlegen wie heute
   ├─ Überschneidung, allowConflict=true ─► anlegen, Audit vermerkt conflict=true
   └─ Überschneidung, sonst ─────────────► 409 { code: VENUE_CONFLICT, conflicts: [Team, Art, Beginn, Ende] }
                                              Oberfläche zeigt sie und bietet „Trotzdem anlegen“
```

Warnung statt harter Sperre, weil sich Teams im Eishockey-Nachwuchs oft eine Eisfläche teilen (halbes Eis). Zwei gleichzeitige Anlagen können beide durchkommen; das ist bei einer Warnung hinnehmbar und dokumentiert. Belegung: `GET /venues/:id/occupancy?from&to` liefert für Trainerstab, Admin und Kaderverantwortliche alle geplanten Termine der Halle im Verein (Team, Art, Zeit, ohne Teilnehmer). Eltern sehen im Kalender nur die Termine ihrer Teams, mit Hallenname.

### Zwei Formen (Design-twice) für die Kontaktdaten

- **Form 1 (gewählt):** `person_profiles` je Konto und Verein, Einwilligung als zwei Schalter an der Zeile. Eine Stelle für Telefon, Freigabe und Lizenzen; `removeFromClub` löscht genau eine Zeile.
- **Form 2:** Telefon an `users` (global), Freigaben in einer eigenen Tabelle je Verein und Angabe. Spart eine Telefonnummer bei Mehrfachvereinen, verteilt aber eine Entscheidung (was ist sichtbar) auf zwei Tabellen und hält die Nummer nach dem Austritt im Konto.
- Form 1 versteckt mehr hinter weniger: ein Endpunkt `PUT /me/contact` je Verein, eine Löschstelle. Rote Flaggen geprüft: keine geteilte Zuständigkeit (nur `person_profiles` schreibt Kontaktdaten), keine handgepflegte zweite Liste (`self_edit_fields` werden gegen eine Konstante `SELF_EDIT_FIELDS` in `packages/shared` geprüft, die Oberfläche liest dieselbe Konstante).

### Sicherheit

- Mandantentrennung: jede neue Tabelle hat `club_id` direkt oder über `players`/`teams`; jeder Endpunkt lädt mit `actor.clubId`, fremd und unbekannt sehen gleich aus (404), wie in M9.
- Telefonnummern nur mit Freigabe. Die Kontaktliste liefert nie Felder ohne Freigabe aus, auch nicht an Admins (Admins haben die Verwaltung).
- Kinder: keine Kontaktangaben von Kindern ohne eigenes Konto. Größe/Gewicht standard aus; Ausschalten löscht vorhandene Werte (Datensparsamkeit, mit Dialog).
- Keine Gesundheitsdaten (Art. 9): Größe und Gewicht sind Körpermaße, keine Befunde. Trotzdem Vereinsschalter, Hinweis in der Datenschutzvorlage, und sichtbar nur für Profil-Berechtigte.
- Belegung zeigt nur Team, Art und Zeit, keine Personen.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehler | Abfang |
|---|---|---|
| Rückennummer setzen | Zwei Trainer vergeben gleichzeitig dieselbe Nummer | Unique-Index → 409 „Nummer ist im Team schon vergeben“ |
| Selbstpflege | Elternteil ohne Stellvertretung (Kind über Altersgrenze ohne Opt-in) schickt Feld | `can(profile:self)` false → 404 |
| Kontaktliste | Person wird aus dem Verein entfernt, Telefon bleibt sichtbar | `removeFromClub` löscht `person_profiles` des Vereins (Test) |
| Leihe | Überlappende Leihzeiträume | Ausschlusszwang → 409 |
| Hallen-Konflikt bei Serie | 52 Termine, einer kollidiert | 409 mit genau den kollidierenden Terminen, keiner wird angelegt |
| Halle archiviert | Termin verweist auf archivierte Halle | bestehende Termine behalten den Verweis, neue Termine dürfen sie nicht wählen (400) |

## 3. Codequalität

- Neue Endpunkte für Profile und Kontakte in einem Controller `profiles.controller.ts`, Hallen in `venues.controller.ts`; die Lese-Endpunkte aus M9 (`views.controller.ts`) liefern die neuen Felder mit, statt dass die Seiten zweimal laden.
- Konflikterkennung als eine Funktion `venueConflicts(tx, clubId, venueId, ranges, excludeEventId?)` in `packages/db`, genutzt von Anlegen und Ändern (zwei echte Aufrufer).
- Feldlisten (`SELF_EDIT_FIELDS`, Positionen, Schusshand) als Konstanten in `packages/shared` mit deutschen Bezeichnungen, damit API-Prüfung und Oberfläche dieselbe Liste lesen.
- Keine Inline-Styles außer dynamischen Werten (CLAUDE.md), neue Oberflächen nur mit den M9-Bausteinen.

## 4. Tests

- **Rechte-Matrix** (`permissions.matrix.test.ts`): die vier neuen Aktionen für alle sieben Rollen plus Eltern mit/ohne Stellvertretung und Spieler selbst.
- **API-Tests** `apps/api/src/m10.test.ts` je Teil: Felder setzen und lesen je Rolle, Vereinsschalter Größe/Gewicht (aus → 400 und nicht im Profil; Ausschalten löscht Werte), Rückennummer doppelt → 409, Selbstpflege nur freigegebene Felder, Kontaktliste zeigt nur Freigegebenes und nur dem Team, `removeFromClub` löscht Kontaktzeile, Anonymisieren leert alle neuen Felder und Nummern, Export enthält sie, Leihe überlappend → 409, Hallen-Konflikt einzeln und bei Serie, `allowConflict`, archivierte Halle, Belegung nur für Stab, fremder Verein 404 überall.
- **E2E** `apps/e2e/tests/kader-profile.spec.ts`: Trainer setzt Position und Nummer im Profil; Elternteil pflegt freigegebenes Feld; Elternteil gibt Telefon frei und erscheint in der Kontaktliste des Trainers; Admin legt Halle an, Trainer bekommt beim überschneidenden Termin die Warnung und legt trotzdem an.
- **Doku-Abgleich**: `docs-sync.test.ts` prüft weiter die Fristen; neue Frist aus D1 kommt in die Tabelle des Löschkonzepts.

## 5. Performance

- Kontaktliste: ein Team hat ca. 15 bis 30 Spieler und 30 bis 60 Eltern [geschätzt]; drei Abfragen mit `inArray`, kein N+1.
- Konfliktprüfung: bis zu 52 Zeiträume je Serie in einer Abfrage (`OR` über die Zeiträume bzw. `unnest` von Bereichen), Index `(venue_id, starts_at)`.
- Belegung: Zeitraum höchstens 45 Tage wie beim Kalender (`views.controller.ts:14`), Limit 500.
- Ehemalige: berechnet aus `team_memberships` mit vorhandenem Index `team_memberships_player_idx`; ein Verein hat wenige hundert Spieler [geschätzt].

## 6. Entscheidungen

| Nr. | Frage | Empfehlung | Stand |
|---|---|---|---|
| D1 | Ehemalige nach Ablauf einer Aufbewahrungsfrist: Hinweis, automatisch anonymisieren oder keine Frist in M10? | A: Hinweis „zur Löschung fällig“ nach Vereinsfrist (Standard aus), Admins anonymisieren per Sammelaktion; nichts automatisch | entschieden (Nico 15.12.): A |
| D2 | Ressourcen: nur Hallen mit Belegung und Warnung, oder zusätzlich Eiszeit-Kontingente bzw. Material? | A: Hallen + Belegung + Warnung; Kontingente zu M12 Training, Material später | entschieden (Nico 15.12.): B, plus Eiszeit-Kontingente (Teil E) |
| T1 | Rückennummer | eigene Tabelle je Team, eindeutig im Team | technisch entschieden |
| T2 | Kontaktdaten | je Konto und Verein (`person_profiles`), Freigabe je Angabe, Standard nichts freigegeben | technisch entschieden |
| T3 | Größe/Gewicht | Vereinsschalter, Standard aus; Ausschalten löscht vorhandene Werte | technisch entschieden (Issue #80) |
| T4 | Hallen-Konflikt | Warnung mit „Trotzdem anlegen“, keine harte Sperre | technisch entschieden |
| T5 | Selbstpflege | Felder je Verein wählbar aus Position, Schusshand, Größe/Gewicht; Rückennummer vergibt immer der Trainerstab; eigene Kontaktdaten pflegt jede Person immer selbst | technisch entschieden |
| T6 | Lizenzen | pflegen die Person selbst und Admins, sehen nur sie | technisch entschieden |
| T7 | Leihe | beide Richtungen (zu uns / von uns), nur Kaderverantwortliche und Admin pflegen, im Profil und Kader für alle Profil-Berechtigten sichtbar | technisch entschieden |

## 7. Reihenfolge (ein PR, vier Teile)

1. **Teil A Spielerprofil + Selbstpflege** (#80, #83): Migration 0012, Konstanten in `shared`, `profile:sport`/`profile:self`, `PATCH /players/:id/sport`, `PUT /teams/:id/numbers/:playerId`, `GET|PUT /club/profile-settings`, Profil- und Kader-Endpunkte erweitern, Export/Anonymisieren, Seiten `/spieler/:id` (Bearbeiten), `/kader` (Nummer, Position), `/einstellungen` (Schalter).
2. **Teil B Trainerstab + Kontakte** (#81, #84): Migration 0013, `libphonenumber-js`, `contacts:view`, `GET|PUT /me/contact`, `PUT /users/:id/licenses` (Admin), Funktion am Trainerstab, `GET /teams/:id/contacts`, `removeFromClub`/Konto löschen/Export, Seiten `/kontakte`, „Mein Konto“ → Kontaktdaten und Lizenzen, Stammdaten → Funktion.
3. **Teil C Ehemalige + Leihe** (#82): Migration 0014, `formerSince` in Stammdaten und Profil, Historie im Profil, Frist nach D1, `GET|POST|DELETE /players/:id/loans`, Leihe im Profil und Kader.
4. **Teil D Hallen** (#85): Migration 0015, `venue:manage`, `GET|POST|PATCH /venues`, `GET /venues/:id/occupancy`, Halle beim Termin (Anlegen, Ändern), Konfliktwarnung, Hallenfilter im Kalender, Pflege unter Einstellungen.

Jeder Teil: Unit- und API-Tests grün, Typecheck, eigener Commit. Danach GStack `/review`, `/security-review`, E2E, dann `/qa` und `/design-review`.

## 8. NOT in scope

- Material (Ausleihe von Trikotsätzen, Toren, Geräten): später. Eiszeit-Kontingente sind nach D2 = B Teil E dieses Meilensteins.
- Erinnerung an ablaufende Trainerlizenzen: braucht den Erinnerungsplaner, kommt mit M11/M12.
- Fotos/Spielerbilder: Bildrechte Minderjähriger und Speicher brauchen eigene Prüfung.
- Kaderplanung über Merklisten (Shortlists) und Scouting: gehört zu Scouting, nicht zum Kader.
- Automatischer Import der Rückennummern oder Lizenzen aus Verbandssystemen.
- Kontaktangaben von Kindern ohne eigenes Konto.

## 9. Was es schon gibt

`can()` mit Rollenkatalog, `teamPlayersAt`, `playerTeamIdsAt`, `writeWithAudit`, `removeFromClub`, `anonymizePlayer`, Export, Profil- und Kader-Endpunkte aus M9, Kalender mit Teamfilter, M9-Bausteine, Rechte-Matrix-Test, Playwright mit Mail-Senke.

## 10. Prüfzeilen (Reality rows)

- REALITY: premise-table pass – Befunde 1–6 mit Datei:Zeile belegt, unverifiziert=0 `docs/M10-Plan.md:10-15`
- REALITY: already-done pass – auf `main` 543aeef keine Profilfelder, keine Kontakt-, Leih- oder Hallentabelle (`packages/db/src/schema.ts`)
- REALITY: surface-check pass – `libphonenumber-js` 1.13.18, MIT, aus der npm-Registry (15.12.2026); Routen gegen `@Get/@Post` der Controller geprüft
- REALITY: binding-decisions pass – Regeln „keine fremden Produktnamen“, AGPL-kompatible Lizenzen, Mandantentrennung, Datenschutz-Check vor echtem Verein, D2 aus M9 (Trainer sehen wenige Felder) beachtet
- REALITY: numbers finding – Dateizahlen und Teamgrößen geschätzt, als [geschätzt] gekennzeichnet
- REALITY: deferred-asks pass – aus #85 bleibt „Material optional“ (D2), sonst alle Punkte aus #80–#85 im Umfang
- REALITY: pr-count pass – ein PR mit vier Teilen (Standard: ein PR je Welle)

## Fehlerarten

| Fehler | Test? | Fehlerbehandlung? | Sichtbar für Nutzer? |
|---|---|---|---|
| Doppelte Rückennummer | ja | 409 mit Text | ja, am Feld |
| Größe/Gewicht trotz Schalter aus gesendet | ja | 400 | ja |
| Nicht freigegebenes Feld per Selbstpflege | ja | 403 | ja |
| Telefonnummer ungültig | ja | 400 „Telefonnummer prüfen“ | ja |
| Kontakt nach Austritt noch sichtbar | ja | Löschung in `removeFromClub` | – |
| Anonymisierter Spieler behält Größe/Nummer | ja | `anonymizePlayer` leert alles | – |
| Leihe überlappt | ja | 409 | ja |
| Hallen-Konflikt | ja | 409 + „Trotzdem anlegen“ | ja |

Keine kritische Lücke (jeder Fehler hat Test oder Behandlung und ist sichtbar oder bewusst still).

## Worktree-Parallelisierung

Sequentiell: alle vier Teile ändern `packages/db/src/schema.ts`, `permissions.ts` und die Migrationsfolge. Parallel wären nur die Seiten nach den Endpunkten möglich; der Gewinn ist klein.

## Implementation Tasks

- [x] **A1 (P1)** Migration 0012, Konstanten und Schemas in `shared`, Aktionen `profile:sport`, `profile:self` + Matrix-Tests
- [x] **A2 (P1)** `PATCH /players/:id/sport`, `PUT /teams/:id/numbers/:playerId`, `GET|PUT /club/profile-settings`, Profil/Kader erweitern, Export, Anonymisieren + API-Tests
- [x] **A3 (P1)** Seiten Spielerprofil (Bearbeiten), Kader (Nummer, Position), Einstellungen (Schalter)
- [x] **B1 (P1)** Migration 0013, `libphonenumber-js`, `contacts:view` + Matrix
- [x] **B2 (P1)** `GET|PUT /me/contact`, Lizenzen, Funktion am Trainerstab, `GET /teams/:id/contacts`, Austritt/Konto löschen/Export + API-Tests
- [x] **B3 (P1)** Seiten `/kontakte`, Mein Konto (Kontaktdaten, Lizenzen), Stammdaten (Funktion)
- [x] **C1 (P1)** Migration 0014, Ehemalige (ehemalig seit, Historie, Frist nach D1), Leihe-Endpunkte + Tests + Seiten
- [x] **D1 (P1)** Migration 0015, Hallen-Endpunkte, Konfliktprüfung bei Anlegen/Ändern, Belegung + Tests
- [x] **D2 (P1)** Halle im Terminformular mit Warnung, Hallenfilter im Kalender, Hallenpflege in Einstellungen
- [x] **E1 (P2)** E2E `kader-profile.spec.ts`, Datenschutz-Doku (Verarbeitungsverzeichnis, Löschkonzept, Datenschutzvorlage), README, CHANGELOG, E2E-Tests.md

## GSTACK REVIEW REPORT

- Step 0: Scope Challenge — scope accepted as-is (Material und Kontingente als D2 zur Entscheidung, Empfehlung später)
- Reality rows: 7/7 Tier-1-Zeilen, 0 unverifizierte Annahmen
- Architecture Review: 6 Befunde (Abschnitt 0), alle als Aufgaben eingeplant
- Code Quality Review: 0 Befunde, 1 geteilte Funktion (`venueConflicts`, zwei Aufrufer)
- Test Review: Testplan Abschnitt 4, 0 Lücken offen
- Performance Review: 0 Befunde
- NOT in scope: geschrieben
- What already exists: geschrieben
- Failure modes: 0 kritische Lücken
- Unresolved decisions: 2 (D1, D2), Teil A und B hängen nicht daran
- Outside voice: übersprungen (in der Cloud kein zweites Modell eingerichtet)
- Parallelization: sequentiell

## Nachtrag: Teil E Eiszeit-Kontingente (D2 = B, Nico 15.12.)

- Tabelle `ice_slots` (Migration 0016): Halle, Team, ISO-Wochentag, Beginn/Ende (Vereinszeit), gültig ab/bis, Notiz. Keine Personendaten.
- `GET /venues/:id/slots` (Stab, Admin, Kader), `POST|PUT|DELETE /venues/:id/slots[/:slotId]` (`venue:manage`, nur Admin); Team muss zum Verein gehören.
- Warnung statt Sperre: Hat die Halle Blöcke, prüft Anlegen/Ändern eines Termins mit Halle, ob er ganz in einem Block des eigenen Teams liegt (`inIceSlot` in `shared`, auch über die Zeitumstellung). Überschneidung und „außerhalb der Eiszeiten“ kommen zusammen als 409 `VENUE_WARNING` (`conflicts`, `total`, `outsideSlots`); `allowConflict` legt trotzdem an, das Protokoll vermerkt `outsideIceSlots`.
- Oberfläche: Einstellungen → Hallen → „Eiszeiten“ je Halle; Kader zeigt die Eiszeiten des Teams.
- Kontingent-Auswertung (Soll/Ist-Stunden je Team) folgt mit M12 Training.
