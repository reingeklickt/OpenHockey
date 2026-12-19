# M16 Leistungstests

Stand: 19.12.2026, Plan aus `/plan-eng-review` (GStack), Basis Version 0.7.1 (main a2a7477). Milestone „M16 Leistungstests“, Issues #30, #45, #46, #47, #48.

Status: **Entwurf.** D1 entschieden (Nico 19.12.: Schalter je Team). D2 entschieden (Nico 19.12.: Verein trägt Richtwerte selbst ein). Abschnitt 6. Bau ab Migration 0031.

Ziel: Ein Team führt Leistungstests in OpenHockey. Der Verein hat einen Testkatalog mit Vorlagen für typische Eishockey-Tests und passt ihn an. Der Trainerstab legt einen Testtag an (Team oder Teilgruppe, Datum, Tests), tippt am Handy an der Bande Spieler für Spieler die Versuche ein, auch wenn das Netz in der Halle wegbricht, oder lädt eine CSV-Datei hoch. Jeder Spieler sieht im Profil seinen Verlauf, der Trainerstab vergleicht im Team. Größe und Gewicht werden vom einzelnen Wert im Profil zu einem Verlauf mit Datum. Alles läuft über den gemeinsamen Wertekatalog und die eine Messungstabelle aus M15 (Grundsatz Nico 16.12.: Werte variabel, nicht fest verdrahtet).

## 0. Wichtigste Befunde vorab

1. **Das Fundament steht schon.** `metric_definitions` kennt die Kategorien `test` und `body` (`packages/shared/src/metrics.ts:22` `METRIC_CATEGORIES = ["game", "test", "body", "wellness", "load"]`), `measurements` ist als eine Tabelle für alle Bereiche gebaut (`packages/db/src/schema.ts:1108` „M16–M19 hängen sich an“). M16 braucht keine neue Wertetabelle, nur Testtage und zwei Spalten an `measurements`.
2. **Katalog und Messungen hängen heute am Modul „Spiele“.** `MetricsController` hat `@RequiresModule("games")` (`apps/api/src/metrics.controller.ts:22`), und `MODULES.games.tables` enthält `metric_definitions` und `measurements` (`packages/shared/src/modules.ts`). Ist das Spielmodul aus, gäbe es keine Tests und, nach dem Umzug, keine Körpermaße. Die beiden Tabellen werden deshalb Kern (Abschnitt 2, „Modul“).
3. **Spielstatistik zeigt sonst Testwerte an.** Der Katalog wird ohne Kategoriefilter gelesen (`apps/api/src/game-events.controller.ts:83` `select().from(s.metricDefinitions).where(eq(…clubId…))`), die Katalogseite listet alles (`apps/web/app/statistik/katalog/page.tsx:53`), und `shownMetrics` prüft nur das Schlüsselformat (`packages/shared/src/stats.ts:297`). Ohne Filter erschienen Sprint und Gewicht als wählbare Spalten der Teamstatistik. Fix in PR A: Spielseiten lesen nur `category = 'game'`, `shownMetrics` nimmt nur Spielwerte.
4. **Schlüssel können kollidieren.** `seedMetricTemplate` spielt mit `on conflict (club_id, key) do nothing` ein (`packages/db/src/metrics.ts:11-16`). Hat ein Verein schon einen eigenen Wert `body_height` angelegt (seit M15 erlaubt), bekäme er keinen Standardeintrag, und die Migration der Körpermaße hängte Größen an einen fremden Wert. Deshalb: Vorlagen-Schlüssel mit festem Präfix (`test_`, `body_`), eigene Schlüssel mit diesen Präfixen ab sofort verboten, und die Migration bricht mit klarer Meldung (Verein, Schlüssel) ab, falls es schon einen eigenen Eintrag mit diesen Präfixen gibt. Umbenennen geht nicht still: Schlüssel stecken in Formeln (`combine.terms`), in `team_stat_settings` und in `game_events.tally_key`. Echte Vereine gibt es noch nicht (Nico hostet nur Testdaten), die Wahrscheinlichkeit ist klein, ein lauter Abbruch ist sicherer als ein halber Umbau.
5. **Größe und Gewicht sind heute zwei Spalten.** `players.height_cm`, `players.weight_kg` (`packages/db/src/schema.ts:207-208`), gesetzt über `profiles.controller.ts`, gelöscht beim Ausschalten des Vereinsschalters (`profiles.controller.ts:116-118`) und beim Anonymisieren (`privacy.controller.ts:149`). Für den Verlauf werden sie Messungen. Umzug in zwei Schritten (erweitern, später zurückbauen), damit ein Rollback auf 0.7.1 keine Werte verliert.
6. **Keine Geschlechtsangabe im Datenmodell.** `players` hat kein Geschlecht. Richtwerte aus der Literatur sind fast immer nach Alter und Geschlecht getrennt. Mitgelieferte Normwerte brächten also ein neues Personenmerkmal mit sich und Fragen zur Quelle (D2).

## 1. Scope-Check

| Teil | Issues | Inhalt | Neu |
| --- | --- | --- | --- |
| A Testkatalog und Körpermaße | #45, #47 | Modul `tests`, Vorlage Eishockey-Tests, Katalog pflegen (Tests anlegen, umbenennen, ausblenden, Versuche), Größe und Gewicht als Messungen mit Datum, Profil zeigt letzten Wert und Verlauf | 2 Spalten `measurements`, Tabelle `test_days` + `test_day_metrics` |
| B Testtage und Erfassung | #30, #46 | Testtag anlegen (Team oder Teilgruppe, optional am Termin), Erfassen am Handy Spieler für Spieler mit Warteschlange ohne Netz, CSV mit Vorlage zum Herunterladen und Vorschau | keine weiteren Tabellen |
| C Verlauf, Vergleich, Sichtbarkeit | #48 | Verlauf je Spieler und Test im Profil, Teamvergleich für den Trainerstab, Schalter je Team für Spieler und Eltern (D1), Richtwerte (D2: Verein pflegt je Test und Altersspanne, Profil und Teamvergleich zeigen „erreicht / nicht erreicht“; `metric:manage`) | `test_settings` je Team, nach D2 `metric_targets` |

**Was es schon gibt (wird genutzt, nicht neu gebaut):**

- Wertekatalog `metric_definitions` mit Kategorie, Werttyp, „besser ist“, Archiv, Vorlagenschlüssel; Prüfung `metricCreateSchema`, `catalogProblem` (`packages/shared/src/metrics.ts`).
- Messungen `measurements` mit Index `(player_id, metric_id, measured_at)` (`schema.ts:1125`) für den Verlauf.
- Warteschlange ohne Netz `apps/web/lib/outbox.ts` (`idb-keyval`, Apache-2.0): idempotente `PUT`, abgelehnte Einträge bleiben sichtbar.
- Kader zum Zeitpunkt `teamPlayersAt`, Eingeladene `invitedPlayersAt` (`packages/db/src/events.ts`), Teilgruppen (M14), Rückennummern `player_numbers`.
- CSV mit Vorschau und Hash-Prüfung (`apps/api/src/csv-import.ts`, `papaparse` MIT, `IMPORT_MAX_ROWS = 500`).
- Vereinsschalter Größe/Gewicht und Selbstpflege `body` (M10).
- Schalter „Spieler sehen nur eigene Werte / ganzes Team“ je Team aus M15 (`team_stat_settings.player_visibility`) als Muster.
- Datenschutz: Auskunft (`privacy.controller.ts`), Löschlauf (`retention.ts`), `docs-sync.test.ts` prüft jede Modultabelle im Löschkonzept.

**Minimaler Weg:** Jeder Versuch ist eine Zeile in `measurements` (mit Testtag und Versuchsnummer). Welcher Versuch zählt, rechnet der Server beim Lesen (kein zweites Speichern derselben Zahl, wie in M15). Kein eigener Rechenkern: eine kleine reine Funktion `testResult(versuche, regel, besser)` in `packages/shared`.

**Komplexität:** über 8 Dateien. Deshalb drei Bau-PRs (Abschnitt 7), jeder für sich nutzbar.

## 2. Architektur

### Modul

- Neues schaltbares Modul `tests` („Leistungstests“), ersetzt den `planned`-Eintrag, `default: true`, `requires: []`. Tabellen: `test_days`, `test_day_metrics`, `test_settings` (nach D2 `metric_targets`). Aus: Seiten weg, API 404, Daten bleiben.
- `metric_definitions` und `measurements` wandern aus `MODULES.games.tables` in einen neuen Kerneintrag `values` („Werte und Messungen“, `always: true`). Grund: Körpermaße (M10, Vereinsschalter) und Tests müssen auch ohne Spielmodul funktionieren. `docs-sync.test.ts` prüft danach weiter jede Tabelle genau einmal.
- Lesen des Katalogs (keine Personendaten): `GET metrics` liefert nur Spielwerte (Modul `games`), `GET tests/catalog` nur Tests (Modul `tests`); Körpermaße liest das Profil über `players/:id/body` (ohne Modul, Vereinsschalter). Pflegen: Spielwerte über `metrics` (Modul `games`), Tests über `tests/catalog` (Modul `tests`), beide mit dem vorhandenen Recht `metric:manage` (Wertekatalog, eine Aktion braucht genau eine Ressourcenart; Katalog ist Vereinssache).

### Datenmodell

```
Migration 0031 (Teil A)
  -- 1. Prüfen: gibt es eigene Einträge (template_key is null) mit key like 'test\_%' oder 'body\_%'? Dann Abbruch mit Meldung
  -- 2. Messungen erweitern
measurements
  + test_day_id uuid null → test_days (cascade)       -- Bezug Testtag
  + attempt int null check (attempt between 1 and 10) -- Versuchsnummer; null = Einzelwert (Körpermaße, Spiel)
  + revision int not null default 1                   -- Korrektur gegen altes Handy (Muster game_events)
  unique (metric_id, player_id, test_day_id, attempt) where test_day_id is not null
  check ((test_day_id is null) = (attempt is null))
  FK (test_day_id, club_id) → test_days(id, club_id)

test_days
  id, club_id → clubs (cascade), team_id, subgroup_id null
  FK (team_id, club_id) → teams(id, club_id); FK (subgroup_id, team_id) → team_subgroups(id, team_id)
  event_id null → events (set null); FK (event_id, team_id) → events(id, team_id)   -- optional am Termin
  held_on date not null, name text (1..80)
  closed_at timestamptz null                          -- abgeschlossen: keine Eingaben mehr ohne Wieder-Öffnen
  created_by → users (set null), created_at
  unique (id, club_id); index (team_id, held_on)

test_day_metrics
  test_day_id → test_days (cascade), metric_id, club_id, sort int
  FK (metric_id, club_id) → metric_definitions(id, club_id)
  PK (test_day_id, metric_id)

  -- 3. Vorlage: Körpermaße body_height (cm), body_weight (kg) für alle Vereine einspielen (template_key gesetzt)
  -- 4. players.height_cm / weight_kg → measurements (measured_at = Migrationszeit, source 'manual', recorded_by null)
  --    Spalten bleiben vorerst stehen (nur noch gelesen von 0.7.1 bei Rollback); Rückbau in einer späteren Migration

Migration 0032 (Teil C)
test_settings
  team_id PK → teams (cascade), club_id
  player_visibility text check in ('own','team') default 'own'   -- D1

metric_targets                                     -- D2: Richtwerte, vom Verein eingetragen, keine Personendaten
  id, club_id, metric_id; FK (metric_id, club_id) → metric_definitions(id, club_id)
  age_from int (4..99), age_to int (4..99), check (age_from <= age_to)
  value numeric not null                           -- Richtung aus „besser ist“ des Tests
  label text null (1..40)                          -- z. B. „U13“
  exclusion constraint oder Prüfung im Server: Altersspannen je Test überlappen nicht
  -- Alter = Alter des Spielers am Testtag aus players.birth_date
```

Testeinstellungen eines Eintrags stehen im bestehenden `definition`-JSON (wird immer ganz gelesen und geschrieben):

```
recorded (erweitert): { kind: "recorded", agg: "sum"|"avg"|"last",
  attempts?: 1..10,                       -- Standard 1
  pick?: "best"|"avg"|"last"|"avg_best2", -- welcher Versuch zählt, Standard "best"
  min?: number, max?: number,             -- Plausibilität gegen Tippfehler (12,3 statt 1,23)
  decimals?: 0..3,
  group?: "ice"|"athletic"|"endurance" }  -- Untergruppe für die Anzeige (Kategorie body ist eigene Kategorie)
```

Änderbar nach dem Anlegen bleiben Name, Kürzel, Reihenfolge, Ausblenden, `attempts` (nur mehr, nie weniger als schon erfasst), `min`/`max`, `decimals`. Nicht änderbar sind Einheit, „besser ist“ und `pick` (sonst bedeuten alte Zahlen still etwas anderes, Regel aus M15).

**Warum Versuche in `measurements` statt eigener Tabelle:** Ein Versuch ist ein Messwert mit Zeitpunkt, Spieler und Katalogeintrag. Eine zweite Tabelle hieße zwei Wahrheiten oder ein Mitschreiben des gezählten Werts. Mit Versuchsnummer bleibt es eine Tabelle; die Spieleransicht über alle Bereiche (`docs/Ausbau-Plan.md` Abschnitt 7) liest weiter nur `measurements`.

**Warum `test_days` als eigene Tabelle statt Termin-Typ:** Ein Testtag findet oft im Training statt, manchmal ohne Termin (Nachtest einzelner Spieler). Optionaler Verweis auf den Termin übernimmt Teilnehmer aus den Eingeladenen; ohne Termin gilt der Kader zum Datum (`teamPlayersAt`) bzw. die Teilgruppe.

### Vorlage Eishockey-Tests

Schlüssel mit Präfix, Kategorie `test`, Herkunft `recorded`. Allgemein beschriebene Tests, keine Markennamen.

| Schlüssel | Name | Einheit | besser | Versuche, zählt | Gruppe |
| --- | --- | --- | --- | --- | --- |
| `test_sprint_ice_fwd` | Sprint vorwärts auf dem Eis (30 m) | s | niedriger | 2, bester | Eis |
| `test_sprint_ice_bwd` | Sprint rückwärts auf dem Eis (30 m) | s | niedriger | 2, bester | Eis |
| `test_agility_ice` | Wendigkeitsparcours auf dem Eis | s | niedriger | 2, bester | Eis |
| `test_sprint_30` | Sprint 30 m (Halle/Platz) | s | niedriger | 2, bester | Athletik |
| `test_shuttle_5_10_5` | Pendelsprint 5-10-5 | s | niedriger | 2, bester | Athletik |
| `test_broad_jump` | Standweitsprung | cm | höher | 3, bester | Athletik |
| `test_pushups` | Liegestütze in 60 s | Anzahl | höher | 1 | Athletik |
| `test_pullups` | Klimmzüge | Anzahl | höher | 1 | Athletik |
| `test_shuttle_run` | Pendellauf mit Stufen | Stufe | höher | 1 | Ausdauer |
| `body_height` | Größe | cm | keine | – | Körpermaße (`body`) |
| `body_weight` | Gewicht | kg | keine | – | Körpermaße (`body`) |

Vorlage einspielen: Verein anlegen, Modul einschalten, erster Aufruf des Testkatalogs (wie `seedMetricTemplate`). Körpermaße spielt die Migration für alle Vereine ein.

### Erfassung am Handy (Teil B)

- Seite `/tests/[tag]/erfassen`: Spieler der Reihe nach (Nummer, Name), je Test die Versuchsfelder mit passender Tastatur (`inputmode="decimal"`), „Weiter“ springt zum nächsten Spieler. Fehlend, verletzt, abgebrochen: Feld leer lassen (keine eigene Markierung in M16).
- Jeder Versuch: `PUT /test-days/:id/results/:playerId/:metricKey/:attempt { value, baseRevision }` über `outbox.ts` (Scope = Testtag, ID = Spieler|Test|Versuch). Idempotent über den eindeutigen Schlüssel; Leeren = `DELETE` auf denselben Pfad.
- Zwei Geräte am selben Testtag: `baseRevision` wie bei Spielereignissen. Ist die Zeile inzwischen neuer, antwortet der Server 409, die Warteschlange zeigt den Eintrag als abgelehnt mit dem aktuellen Wert, die Person entscheidet. So überschreibt ein altes Handy keine Korrektur (Fund aus M15 Teil B).
- Wie in M15 (D2 dort): Seite einmal mit Netz öffnen, danach läuft die Eingabe ohne Netz weiter. Kein Zwischenspeichern der App im Service Worker.
- Abgeschlossener Testtag: Eingaben 409 „Testtag ist abgeschlossen“; Wieder-Öffnen mit `test:manage`.

### CSV (Teil B)

- „Vorlage herunterladen“ am Testtag: CSV mit `spieler_id;nummer;vorname;nachname` plus je Test und Versuch eine Spalte (`test_broad_jump_1`, `test_broad_jump_2`, …), Teilnehmer schon eingetragen. Trennzeichen `;`, Dezimalkomma und -punkt erlaubt.
- Hochladen: Vorschau wie beim Spielerimport (Zeilen, Fehler je Zeile, Hash), Zuordnung über `spieler_id`; fehlt sie, über Nummer im Team, sonst Fehler „Spieler nicht eindeutig“. Werte außerhalb `min`/`max` sind Fehler. Übernehmen schreibt in einer Transaktion; vorhandene Versuche werden nur mit Haken „überschreiben“ ersetzt.
- Grenzen aus `csv-import.ts` (500 Zeilen, 1 MB).

### Körpermaße als Verlauf (Teil A, #47)

- Profil: letzter Wert mit Datum, darunter „Verlauf“ (Liste, ab drei Werten zusätzlich Diagramm). Neuer Wert: Datum (Standard heute) und Zahl; Gewicht mit einer Nachkommastelle.
- Rechte wie bisher: `profile:sport` für Trainerstab und Admin, Selbstpflege `body` für Spieler/Eltern, nur mit Vereinsschalter. Ausschalten löscht alle Messungen der Kategorie `body` des Vereins (Dialog wie heute) und leert die alten Spalten.
- `PATCH /players/:id/sport` mit `heightCm`/`weightKg` bleibt als Kurzweg für die bestehende Oberfläche und Clients (legt eine Messung mit heutigem Datum an); neue Endpunkte `GET/POST/DELETE /players/:id/body`.
- Körpermaße erscheinen nie im Teamvergleich für Spieler oder Eltern, auch wenn der Schalter aus D1 auf „ganzes Team“ steht. Nur Trainerstab und Admin sehen sie im Team.

### Verlauf und Vergleich (Teil C, #48)

- **Spielerprofil, Abschnitt „Tests“:** je Test der gezählte Wert des letzten Testtags, Veränderung zum vorherigen (Pfeil und Zahl, Richtung nach „besser ist“), Verlauf über alle Testtage.
- **Testtag, Ansicht Ergebnis:** Tabelle Spieler × Test mit gezähltem Wert, sortierbar; Teammittel und Spannweite.
- **Team, Reiter „Tests“:** letzter Wert je Spieler und Test, Vergleich zweier Testtage (Veränderung je Spieler).
- **Diagramm:** `uPlot` (MIT, klein, gepflegt) für den Verlauf; jede Grafik hat die Tabelle daneben bzw. darunter (Bildschirmleser, Druck). Farben aus `tokens.css` nach DESIGN.md. Lizenz im PR nennen.
- Ein Endpunkt `GET /teams/:id/tests?metric=&from=&to=` liefert Rohversuche plus gezählten Wert; das Profil nutzt `GET /players/:id/tests`. Gespeicherte eigene Auswertungen bleiben „Später“, die Parameter-Form ist dieselbe wie bei der Statistik.

### Rechte

| Aktion | Bereich | Wer standardmäßig | Vergebbar an Gruppen |
| --- | --- | --- | --- |
| `metric:manage` (vorhanden) Testkatalog und Richtwerte (D2) pflegen; Richtwerte gelten vereinsweit, darum nicht `test:manage` (je Team) | `club` | Admin | ja |
| `test:manage` Testtage anlegen, abschließen, löschen, Schalter D1 je Team | `with-team` | Admin, Trainerstab des Teams | ja |
| `test:record` Versuche erfassen, CSV hochladen | `with-team` | Admin, Trainerstab | ja (z. B. Athletiktrainer als Gruppe) |
| `test:view` alle Ergebnisse eines Teams sehen | `with-team` | Admin, Trainerstab | ja |

Spieler und Eltern sehen ohne `test:view` nur eigene Werte bzw. die ihrer Kinder (wie `schedulePlayerIds` in `stats.controller.ts`); mit Schalter „ganzes Team“ (D1) zusätzlich die Testergebnisse, aber nie Körpermaße anderer. Mandantentrennung über zusammengesetzte Fremdschlüssel wie in M15; fremder Verein und fremdes Team 404.

### Sicherheit

- Keine Formeln, keine freien Ausdrücke: `pick`, `attempts`, `min`/`max` sind feste Felder im zod-Schema.
- CSV: nur Zahlen und bekannte Spalten werden gelesen, Text aus der Datei landet nie in HTML ohne Escapen (React); Formel-Injektion beim Export (`=`, `+`, `-`, `@` am Zellanfang) mit Apostroph entschärfen.
- Rate-Limit (`@nestjs/throttler`) auf Hochladen wie beim Spielerimport.
- Präfixe `test_`/`body_` für eigene Schlüssel gesperrt (`metricCreateSchema`).

### Datenschutz

- Leistungstests und Körpermaße sind keine Gesundheitsdaten im Sinn von Art. 9 (Einordnung M10: Körpermaße, keine Befunde). Trotzdem: Körpermaße nur mit Vereinsschalter, im Team nur für den Trainerstab.
- Frist: Testergebnisse und Körpermaße bleiben, solange der Spieler im Verein ist (Verlauf über Jahre ist der Zweck, wie D3 in M15). Beim Anonymisieren nach Austritt plus Archiv (12 Monate) werden sie **gelöscht**, nicht am anonymisierten Spieler behalten: anders als bei Spielen hängt kein Teamergebnis daran (Grundsatz Nico 15.12.: kürzeste Frist).
- Auskunft nennt Testtage, Tests, Versuche und Körpermaße mit Datum. Löschkonzept, Verarbeitungsverzeichnis, Datenschutzhinweise-Vorlage und DSFA-Empfehlung um Tests ergänzen.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehlerfall | Abgefangen | Test |
| --- | --- | --- | --- |
| Migration Körpermaße | Verein hat eigenen Wert `body_height` | Migration bricht mit Meldung ab, nichts halb umgebaut | ja, Migrationstest mit Kollision |
| Erfassen ohne Netz | Handy sendet alten Wert nach Korrektur am Laptop | `baseRevision`, 409, Eintrag sichtbar | ja |
| Erfassen | Tippfehler 123 statt 12,3 s | `min`/`max`, 400 mit Hinweis | ja |
| CSV | zwei Spieler mit gleichem Namen, ohne `spieler_id` | Fehler je Zeile, kein Übernehmen | ja |
| Katalog | Versuche von 3 auf 2 gesenkt, Versuch 3 existiert | 400 „schon erfasst“ | ja |
| Sichtbarkeit | Schalter „ganzes Team“, Spieler fragt Gewicht anderer | Körpermaße nie im Team für Spieler | ja |
| Modul aus | Testtag-Link aus alter Mail | 404 „Bereich ausgeschaltet“ | ja |
| Statistik | Testwert als Spalte der Teamstatistik gewählt | `shownMetrics` nur Kategorie `game`, 400 | ja |
| Rollback auf 0.7.1 | nach M16 erfasste Körpermaße fehlen in 0.7.1 | alte Spalten bleiben, `PATCH sport` schreibt beides bis zum Rückbau | Doku in Betrieb.md |

## 3. Codequalität

- Eine reine Funktion `testResult` (shared) für „welcher Versuch zählt“, genutzt von API, Profil, Teamvergleich, CSV-Vorschau.
- Die Erfassungsseite nutzt `outbox.ts` unverändert; keine zweite Warteschlange.
- CSV: `csv-import.ts` bekommt eine zweite Zeilenprüfung (Testwerte), Lesen, Grenzen und Hash bleiben gemeinsam.
- Katalog lesen an einer Stelle (`GET metrics?category=`), der bisherige Aufruf in `game-events.controller.ts` filtert auf `game`.
- `PATCH sport` ruft dieselbe Funktion wie `POST /players/:id/body` (keine zweite Schreiblogik).

## 4. Tests

- **Shared (vitest):** `testResult` für jede Regel × „besser ist“ × fehlende Versuche; Schema `recorded` mit Testfeldern; Vorlage gültig, Präfixe, keine doppelten Kürzel; `metricCreateSchema` lehnt `test_`/`body_` ab.
- **API (`apps/api/src/m16.test.ts`):** Testtag anlegen je Rolle, Teilnehmer aus Termin / Kader / Teilgruppe, Versuch `PUT` idempotent, `DELETE`, `baseRevision` 409, abgeschlossener Tag 409, `min`/`max` 400, Versuche senken 400, CSV Vorschau und Übernehmen (Kollision, Überschreiben), Sichtbarkeit (eigene, Eltern, Team-Schalter, Körpermaße nie für Spieler im Team), fremder Verein 404, Modul aus 404, Auskunft enthält Versuche und Körpermaße, Anonymisieren löscht sie, Vereinsschalter aus löscht Körpermaße, `shownMetrics` mit Testwert 400.
- **Migration:** Körpermaße aus Spalten in Messungen, Kollision mit eigenem `body_height`, zweiter Lauf ändert nichts.
- **docs-sync:** neue Tabellen im Löschkonzept, `values` als Kern.
- **E2E (Playwright):** Testtag anlegen, am Handy (Viewport) zwei Spieler erfassen, Netz aus, weiter erfassen, Netz an, Werte da; CSV-Vorlage herunterladen, ausfüllen, hochladen; Spieler sieht eigenen Verlauf, nicht den anderer; Größe neu eintragen, Profil zeigt letzten Wert.

## 5. Performance

Größenordnung je Team: 30 Spieler × 10 Tests × 3 Versuche × 4 Testtage im Jahr = 3.600 Zeilen [geschätzt]. Verlauf je Spieler nutzt `measurements_player_metric_idx`. Teamvergleich: neuer Index `(test_day_id)` (partiell, `where test_day_id is not null`). Keine Vorberechnung nötig.

## 6. Entscheidungen (offen bei Nico)

| | Frage | Empfehlung | Alternativen |
| --- | --- | --- | --- |
| D1 | Wer sieht Testergebnisse anderer Spieler? | **Entschieden A (Nico 19.12.):** Schalter je Team wie bei der Statistik (M15 D4), Standard „Spieler und Eltern sehen nur eigene Werte“; Trainerstab sieht immer das Team. Körpermaße anderer nie. | B: wie A, aber in Teams mit Spielern unter 14 lässt sich der Schalter gar nicht einschalten. C: immer nur eigene Werte, kein Schalter. |
| D2 | Richtwerte je Altersklasse? | **Entschieden A (Nico 19.12.):** Der Verein trägt selbst Richtwerte je Test und Altersspanne ein (z. B. U13: 5,2 s), das Profil zeigt „über / unter Richtwert“. Keine mitgelieferten Normwerte. | B: Richtwerte ganz später. C: mitgelieferte Normwerte aus der Literatur (braucht Geschlecht als neues Merkmal und geklärte Quellen). |

Technisch entschieden (keine Rückfrage): Versuche in `measurements`, Katalog und Messungen als Kern, Präfixe, Körpermaße in zwei Schritten, Löschen beim Anonymisieren, `uPlot`.

## 7. Reihenfolge (drei PRs)

1. **PR A** (Migration 0031, #45, #47): Kerneintrag `values`, Modul `tests`, Präfixe und Kollisionsprüfung, Vorlage, Katalog pflegen, Kategorienfilter für Spielseiten (Befund 3), Körpermaße als Messungen mit Verlauf im Profil. Nutzbar ohne B und C.
2. **PR B** (#30, #46): Testtage, Erfassen am Handy mit Warteschlange, abschließen, CSV mit Vorlage und Vorschau, Ergebnistabelle am Testtag.
3. **PR C** (Migration 0032, #48): Verlauf im Profil, Team-Reiter „Tests“, Schalter je Team (D1), Richtwerte (D2), Datenschutzunterlagen.

Nach jedem PR: `/review`, `/security-review`; nach PR C `/qa` für M16, dann `/gstack-ship` v0.8.0.

## 8. NOT in scope

- Mitgelieferte Normwerte aus der Literatur (D2 C), Geschlecht als Merkmal.
- Gespeicherte eigene Auswertungen, Export als CSV über mehrere Testtage (Teil von „Auswertungen und Export“, Später).
- Messgeräte direkt anbinden (Lichtschranken, Sensoren); später über Adapter mit Quelle `device`.
- Markierung „verletzt / nicht angetreten“ je Versuch.
- Rückbau der Spalten `players.height_cm`/`weight_kg` (eine Version später, eigener kleiner PR).
- Belastung, Wellness, Gesundheit (M18–M20).

## 9. Was es schon gibt

Siehe Abschnitt 1. Zusätzlich: `writeWithAudit` für jede Änderung, `RequiresModule`/`assertModule`, `GRANTABLE_ACTIONS` für die drei neuen Aktionen.

## 10. Prüfzeilen (Reality rows)

- REALITY: Kategorien schon vorhanden, `packages/shared/src/metrics.ts:22` `METRIC_CATEGORIES = ["game", "test", "body", "wellness", "load"] as const;`.
- REALITY: Messungstabelle für alle Bereiche, `packages/db/src/schema.ts:1108` „M16–M19 hängen sich an“.
- REALITY: Katalogpflege am Spielmodul, `apps/api/src/metrics.controller.ts:22` `@RequiresModule("games")`.
- REALITY: Katalog ohne Kategoriefilter, `apps/api/src/game-events.controller.ts:83`.
- REALITY: Vorlage per `onConflictDoNothing` auf `(club_id, key)`, `packages/db/src/metrics.ts:16`.
- REALITY: Größe/Gewicht als Spalten, `packages/db/src/schema.ts:207-208`; Löschen beim Ausschalten `apps/api/src/profiles.controller.ts:116-118`.
- REALITY: Modul „Leistungstests“ als `planned`, `packages/shared/src/modules.ts` `tests: { … planned: true }`.
- REALITY: kein Geschlecht in `players` (`schema.ts:193-209`).

## Fehlerarten

Siehe Tabelle „Ein realistischer Fehlerfall je neuem Weg“. Kritische Lücke ohne Test: keine.

## Worktree-Parallelisierung

`testResult` und das erweiterte Schema (shared) können parallel zu PR A entstehen. Erfassungsseite und CSV (PR B) hängen an `test_days` aus PR A.

## Implementation Tasks

1. Migration 0031: Abbruch bei kollidierenden eigenen Schlüsseln, `measurements` + `test_day_id`, `attempt`, `revision`, Checks und Index; `test_days`, `test_day_metrics`; Vorlage Körpermaße für alle Vereine; Spaltenwerte in Messungen.
2. `modules.ts`: Kerneintrag `values`, Modul `tests`; `permissions.ts`: `test:manage`, `test:record`, `test:view`, vergebbar.
3. Shared: Schema `recorded` erweitern, Vorlage Tests, Präfix-Sperre, `testResult`.
4. API: Katalog lesen mit Kategorie, Testkatalog pflegen, Körpermaße-Endpunkte, `PATCH sport` umstellen, Vereinsschalter löscht Messungen; Spielseiten auf `game` filtern.
5. Oberfläche: Testkatalog unter Einstellungen bzw. Tests, Körpermaße-Verlauf im Profil.
6. API und Seite Testtage, Erfassen mit `outbox.ts`, abschließen.
7. CSV-Vorlage und Import mit Vorschau.
8. Migration 0032 `test_settings`; Endpunkte Verlauf und Team; Profilabschnitt, Team-Reiter, Diagramm mit `uPlot`; Richtwerte nach D2.
9. Datenschutz: Auskunft, Anonymisieren löscht, Löschkonzept, VVZ, Hinweise-Vorlage, DSFA-Empfehlung, Betrieb.md „Update von v0.7.1“ (Rollback-Hinweis Körpermaße).
10. E2E inklusive Netz aus und an.

## Ausbaufähigkeit (Grundsatz Nico 16.12.)

| Später | Anknüpfung ohne Verlust |
| --- | --- |
| Messgeräte (Lichtschranke) | Messungen mit Quelle `device`, gleicher eindeutiger Schlüssel |
| M19 Belastung | Körpergewicht als Verlauf für Belastungswerte, Kategorie `load` im selben Katalog |
| Auswertungen und Export | Parameter von `GET /teams/:id/tests` speichern |
| Normwerte | `metric_targets` um Geschlecht/Quelle erweitern, falls je gewünscht |
| Spieleransicht über alle Bereiche | liest weiter nur `measurements` |

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope Challenge | 5 Issues, drei Teile, drei Bau-PRs; Normwerte, Messgeräte, gespeicherte Auswertungen bewusst draußen |
| Architektur | kein neuer Wertespeicher: Versuche in `measurements`, Testtage als eigene Tabelle; Katalog und Messungen werden Kern (Befund 2) |
| Codequalität | eine Funktion `testResult`, Warteschlange und CSV-Lesen wiederverwendet |
| Tests | jeder neue Weg mit Fehlerfall und Test; Migrationstest mit Schlüsselkollision |
| Performance | unkritisch, ein zusätzlicher partieller Index |
| Funde im Bestand | 2 (Befund 3 Kategorienfilter Statistik, Befund 4 Schlüsselkollision Vorlage), beide in PR A |
| Entscheidungen | D1 Schalter je Team, D2 eigene Richtwerte des Vereins (beide Nico 19.12.) |
