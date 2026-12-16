# M13 Training

Stand: 16.12.2026, Plan aus `/plan-eng-review` (GStack). Milestone „M13 Training“, Issues #19, #20, #21, #22.

Status: **Entschieden.** D1 Bild-Upload, D2 Druckansicht, D3 24 Monate (alle Nico 16.12., Abschnitt 6). Bau ab Migration 0023.

Ziel: Der Trainerstab plant Training mit wenig Aufwand. Er sammelt Übungen in einem Katalog, den der ganze Verein nutzen kann, stellt daraus eine Einheit für das Team, eine Teilgruppe (z. B. Torhüter) oder einzelne Spieler zusammen und hängt sie an einen Termin. Nach dem Training bestätigt er mit wenigen Tipps die Anwesenheit, vorbelegt aus den Zusagen. Berichte zeigen je Team und Zeitraum Einheiten und Anwesenheit; Plan und Bericht lassen sich drucken oder als PDF sichern.

**Lesart:** „Gruppe“ in #20 heißt hier eine Teilgruppe von Spielern eines Teams (Torhüter, Verteidigung, Förderkader), nicht eine Gruppe aus M11 (Vorstand, Elternrat). M11-Gruppen haben mit Trainingsplänen nichts zu tun.

## 0. Wichtigste Befunde vorab

1. **Anwesenheit ist nicht dasselbe wie die Zusage.** `rsvps` sagt, was jemand vorhatte; die Anwesenheit sagt, was passiert ist. Wer die Zusage überschreibt, verliert die Aussage „hat zugesagt, kam nicht“. Deshalb eine eigene Tabelle, die aus `rsvps` nur vorbelegt wird.
2. **Die Kaderliste zum Terminbeginn gibt es schon.** `teamPlayersAt(q, teamId, at)` in `packages/db/src/events.ts` liefert genau die Spieler, die zum Beginn im Team waren (ohne anonymisierte). Die Anwesenheit nutzt dieselbe Liste wie `GET events/:id/rsvps`, damit Zusagen und Anwesenheit dieselben Köpfe zählen.
3. **Bilder sind neu.** OpenHockey speichert bisher keine Dateien (kein Upload, kein Speicher außer Postgres). Ein Bild an einer Übung zieht Fragen nach Speicherort, Sicherung, Größe und Metadaten (GPS im Foto) nach sich (D1).
4. **Neue Personendaten mit eigener Frist.** Anwesenheit je Spieler ist neu und landet im Löschkonzept (`docs-sync.test.ts` prüft jede Tabelle eines Moduls). Grundsatz Nico 15.12.: kürzeste sinnvolle Frist (D3).
5. **Das Modul `training` steht schon als „bald“ im Katalog** (`packages/shared/src/modules.ts`, `planned: true`). M13 macht daraus ein schaltbares Modul; Navigation und Einstellungen kennen den Eintrag bereits.

## 1. Scope-Check

| Teil | Issue | Inhalt | Neue Tabellen |
| --- | --- | --- | --- |
| A Übungskatalog | #19 | Übung mit Titel, Beschreibung, Dauer, Schlagworten, optional Bild (D1). Sichtbar nur für mich oder für alle Trainer im Verein. Suche nach Text und Schlagwort. | `exercises`, `exercise_images` (nur bei D1 = A) |
| B Trainingsplan | #20 | Einheit aus Übungen (Reihenfolge, Dauer, Notiz), für das ganze Team, eine Teilgruppe oder Einzelne. An einen Termin hängen oder als Vorlage speichern und wiederverwenden. | `training_plans`, `training_plan_items`, `training_plan_players` |
| C Anwesenheit | #21 | Nach Beginn bestätigt der Trainerstab: anwesend, entschuldigt, unentschuldigt. Vorbelegt aus Zusagen und Ausfallmeldungen. Gäste aus anderen Teams des Vereins hinzufügbar. | `attendance` |
| D Berichte und PDF | #22 | Woche oder Monat je Team: Einheiten, Dauer, Anwesenheit je Spieler und je Termin. Plan und Bericht als Druckansicht (D2). | keine |

**Was es schon gibt (wird genutzt, nicht neu gebaut):**

- `teamPlayersAt`, `playerTeamIdsAt` (`packages/db/src/events.ts`): Kader zum Terminbeginn.
- `loadEventFor` (`apps/api/src/event-access.ts`): Termin laden mit Sichtprüfung.
- `can()`, `grantsOf()`, `teamsWithAction()` (`packages/shared/src/permissions.ts`), Modul-Guard `RequiresModule` (`apps/api/src/module-key.ts`).
- `likePattern()` (`apps/api/src/person-list.ts`) für die Suche im Katalog; Suchfeld aus M12 (`search.controller.ts`) bekommt Übungen als weitere Trefferart.
- Löschlauf `runRetention` (`apps/api/src/retention.ts`), Auskunft und Anonymisieren (`privacy.controller.ts`).

**Minimaler Weg:** Ein Trainingsplan ist eine Liste von Übungen mit optionalem Termin. Vorlage = Plan ohne Termin mit `is_template`. „Für Team, Teilgruppe oder Einzelne“ ist keine eigene Zielverwaltung, sondern eine optionale Spielerliste am Plan (leer = ganzes Team). Mehrere Pläne an einem Termin sind erlaubt (Hauptplan plus Torhüterplan).

**Komplexität (geschätzt):** neu 3 API-Dateien (`training.controller.ts`, `attendance.controller.ts`, `m13.test.ts`), 4 Web-Seiten (`/training` Katalog, `/training/uebung/[id]`, `/training/plan/[id]`, `/training/berichte`) plus Abschnitt „Training“ auf der Terminseite, 1 Migration; geändert `permissions.ts`, `modules.ts`, `schema.ts`, `search.controller.ts`, `privacy.controller.ts`, `retention.ts`, `nav.ts`, Löschkonzept, Verarbeitungsverzeichnis. Über 8 Dateien, aber vier klar getrennte Teile: ein PR mit vier Commits wie M11 und M12.

## 2. Architektur

### Modul

`training` wird schaltbar: `default: true`, Tabellen `exercises`, `exercise_images`, `training_plans`, `training_plan_items`, `training_plan_players`, `attendance`. Ausgeschaltet: Seiten weg, API 404, Daten bleiben.

### Datenmodell (Migration 0023)

```
exercises
  id, club_id → clubs (cascade)
  author_user_id → users (set null)        -- „gelöschtes Konto“ bleibt lesbar
  title text (1..120), description text (0..5000)
  duration_min int null (1..240)
  tags text[] not null default '{}'        -- klein geschrieben, ohne Dubletten, max 10 je Übung, je 1..30 Zeichen
  visibility text check in ('private','club')
  created_at, updated_at, archived_at null -- archiviert: nicht mehr wählbar, alte Pläne zeigen sie weiter
  index (club_id, archived_at), GIN (tags)

exercise_images                            -- nur bei D1 = A
  exercise_id → exercises (cascade), PK
  mime text check in ('image/webp'), bytes bytea (≤ 400 KB nach Umwandlung), width, height

training_plans
  id, club_id → clubs (cascade), team_id null → teams (cascade)
  event_id null → events (cascade)         -- null = Vorlage oder noch nicht zugeordnet
  title text (1..120), note text (0..2000)
  is_template boolean, visible_to_players boolean default false
  created_by → users (set null), created_at, updated_at
  zusammengesetzter FK (team_id, club_id) → teams
  CHECK: nicht (is_template und event_id gesetzt)
  index (event_id), index (club_id, is_template)

training_plan_items
  id, plan_id → training_plans (cascade), sort int
  exercise_id null → exercises (set null)  -- Übung gelöscht: Titel bleibt als Kopie
  title_snapshot text, duration_min int null, note text (0..500)

training_plan_players                      -- leer = ganzes Team
  plan_id → training_plans (cascade), player_id → players (cascade), PK (plan_id, player_id)

attendance
  event_id → events (cascade), player_id → players
  status text check in ('present','excused','unexcused')
  guest boolean default false              -- nicht im Kader des Termins
  recorded_by_user_id → users (set null), recorded_at
  PK (event_id, player_id)

events
  + attendance_present int null, attendance_total int null   -- Zahlen bleiben, wenn die Namen nach D3 gelöscht sind
```

`title_snapshot` hält den Plan lesbar, auch wenn eine Übung später geändert oder archiviert wird. Pläne an vergangenen Terminen zeigen damit, was damals trainiert wurde.

### Rechte

Drei neue Aktionen, alle Team-Ressource, alle vergebbar (`GRANTABLE_ACTIONS`); `training:plan` und `attendance:record` sind schreibend (`WRITE_ACTIONS`, Audit-Log), `attendance:view` nur lesend:

| Aktion | Wer | Was |
| --- | --- | --- |
| `training:plan` | Cheftrainer, Co-Trainer, Teammanager, Admin | Pläne des Teams anlegen, ändern, an Termine hängen. Übungen anlegen darf, wer `training:plan` in irgendeinem Team hat. |
| `attendance:record` | Trainerstab inkl. Betreuer, Admin | Anwesenheit eines Termins bestätigen und ändern. |
| `attendance:view` (nur lesend, kein Audit) | Trainerstab inkl. Betreuer, Kaderverantwortliche, Admin | Anwesenheit eines Termins und Berichte lesen. |

Lesen ohne neue Aktion:

- **Katalog:** eigene Übungen plus alle mit `visibility = club`, für jeden mit `training:plan` irgendwo. Ändern und archivieren: Autor oder Admin.
- **Pläne:** wer `training:plan` im Team hat. Mit `visible_to_players`: Spieler und Eltern (Stellvertretung, `canViewSchedule`) der zugeordneten Spieler, bei leerer Liste des ganzen Teams, und nur am Termin, nicht im Katalog.
- **Anwesenheit und Berichte:** eigene Leseaktion `attendance:view` (Team-Ressource, nur lesend) für Trainerstab inkl. Betreuer, Kaderverantwortliche und Admin. Nicht über `rsvp:view_names`: Diese Aktion ist seit M11 an Gruppen vergebbar (z. B. Elternrat für Fahrten), und wer sehen darf, wer zugesagt hat, soll nicht automatisch die Fehlzeiten („unentschuldigt“) und Quoten aller Spieler sehen. `attendance:view` ist vergebbar, aber nur, wenn ein Admin es ausdrücklich ankreuzt. Eltern und Spieler sehen fremde Anwesenheit nie; die eigene steht in der Auskunft.

### Anwesenheit (Teil C)

- Ab Terminbeginn zeigt die Terminseite „Anwesenheit bestätigen“. Vorher nicht (keine Anwesenheit für die Zukunft, API 409).
- Vorbelegung, solange nichts gespeichert ist: Zusage „ja“ → anwesend; „nein“ oder Ausfallmeldung bis nach dem Termin → entschuldigt; „vielleicht“ oder keine Antwort → offen (muss gewählt werden, sonst gilt beim Speichern „unentschuldigt“ mit Hinweis).
- Speichern schickt die ganze Liste (`PUT events/:id/attendance`), in einer Transaktion: Zeilen ersetzen, `events.attendance_present/total` neu zählen. Gäste nur aus Spielern desselben Vereins.
- Abgesagte Termine: keine Anwesenheit (409). Termin wird abgesagt, nachdem Anwesenheit da ist: Zeilen bleiben, zählen im Bericht nicht.
- Nach Ablauf der Frist aus D3 (24 Monate nach dem Termin) ist die Anwesenheit nicht mehr änderbar (409). Sonst würde ein erneutes Speichern die Zahlen am Termin aus einer leeren oder neuen Liste überschreiben, obwohl die Namen schon gelöscht sind.
- Gilt für alle Terminarten; der Bericht filtert nach Art.

### Berichte (Teil D)

`GET teams/:id/training-report?from=&to=` (Zeitraum höchstens 366 Tage): Einheiten (Termine der Art `training`, nicht abgesagt), Summe der geplanten Minuten aus den Plänen, je Termin „x von y anwesend“, je Spieler anwesend/entschuldigt/unentschuldigt/nicht erfasst und Quote. „Offen“ gibt es nur vor dem Speichern auf der Terminseite; gespeichert wird immer einer der drei Werte, „nicht erfasst“ heißt: Termin im Kader des Spielers ohne gespeicherte Anwesenheit. Eine SQL-Abfrage mit `GROUP BY`, keine Schleife über Termine. Termine ohne bestätigte Anwesenheit zählen als „nicht erfasst“, nicht als abwesend.

### PDF (D2)

Empfehlung: Druckansicht. Seiten `/training/plan/[id]?druck=1` und `/training/berichte?druck=1` mit eigenem Print-Stylesheet (Token aus `tokens.css`, schwarz auf weiß, keine Navigation), Knopf „Drucken oder als PDF sichern“ ruft `window.print()`. Jeder Browser und jedes Handy kann daraus ein PDF machen. Keine neue Abhängigkeit, kein Rendern auf dem Server.

### Bilder (D1)

Empfehlung A: Upload von JPG, PNG oder WebP bis 5 MB. Die API verkleinert mit `sharp` (Apache-2.0; die mitgelieferte libvips steht unter LGPL-3.0-or-later, beides AGPL-verträglich) auf höchstens 1600 px, wandelt in WebP und entfernt alle Metadaten (EXIF mit GPS). Ablage als `bytea` in Postgres: Die vorhandene Sicherung (`pg_dump` im Backup-Dienst, restic laut `docs/Betrieb.md`) deckt Bilder ohne neuen Pfad ab. Bei 400 KB je Bild und 500 Übungen sind das 200 MB, für die Datenbank unkritisch. Video (M16) braucht später einen echten Dateispeicher; dann wandern Bilder mit, die API-Form `GET exercises/:id/image` bleibt.

### Zwei Formen (Design-twice) für „Team, Teilgruppe, Einzelne“

| | Form A: Ziel-Tabelle wie Mitteilungen | Form B: optionale Spielerliste am Plan (gewählt) |
| --- | --- | --- |
| Modell | `training_plan_targets` mit Team, Teilgruppe (neue Tabelle `squads`), Spieler | `training_plan_players`, leer = Team |
| Teilgruppen | dauerhaft benannt („Torhüter“), wiederverwendbar | beim Plan ausgewählt, Vorlage merkt sich keine Spieler |
| Aufwand | +1 Tabelle, eigene Pflegeseite | keine Pflegeseite |
| Risiko | Teilgruppe veraltet bei Teamwechsel | keins, Auswahl gilt je Plan |

Form B reicht für #20. Benannte Teilgruppen sind ein Kandidat für M14 (jetzt „Teams und Kader“) (Reihen und Aufstellung brauchen sie ohnehin) und stehen unter „NOT in scope“. Komfort für Form B: „Torhüter auswählen“ setzt alle Spieler mit `position = goalie` (aus M10).

### Sicherheit

- Jeder Zugriff prüft Verein (`club_id` im WHERE) und Team (`can()`), auch bei Bild-URLs: `GET exercises/:id/image` liefert nur, was der Katalog zeigen darf, mit `Cache-Control: private`.
- Upload: Größe vor dem Lesen begrenzen. Der globale Parser in `apps/api/src/setup.ts` liest nur JSON (100 KB, 2 MB nur für `/players/import`) und lässt andere Formate ungeprüft durch; der Bild-Pfad bekommt dort einen eigenen Parser (`express.raw` für `image/jpeg`, `image/png`, `image/webp`, `limit: "5mb"`), dessen Fehler über denselben 413-Zweig laufen.
- Typ an den Bytes prüfen: sharp liest auch SVG, GIF, TIFF und AVIF. Deshalb `metadata().format` nur `jpeg`, `png` oder `webp` zulassen (sonst 400) und `limitInputPixels` auf etwa 40 Megapixel senken (Schutz vor Bildbomben). Ausgabe immer WebP. Kein SVG (Skript-Gefahr).
- Plan an Termin hängen: Termin und Plan müssen im selben Team sein (409 sonst). Spielerliste nur aus dem Kader des Teams zum Terminbeginn bzw. heute.
- Anwesenheit: Spieler-IDs gegen Kader plus Vereinsspieler (Gäste) prüfen; fremde Vereine 404.
- Bild-Endpunkt (nach /security-review 16.12.): Der Controller prüft `Buffer.isBuffer(body)`; mit anderem `Content-Type` kommt kein Buffer an, dann 400 statt eines Aufrufs von sharp mit `{}`. Antwort immer `Content-Type: image/webp` aus der Datenbank, nie aus dem Upload übernommen. Hochladen und Löschen nur Autor oder Admin, wie Ändern.
- Plan lesen und ändern: Pläne ohne Team (`team_id` null, Vereinsvorlage) darf nur lesen und kopieren, wer `training:plan` in irgendeinem Team hat; ändern nur Ersteller oder Admin. Ein Plan mit Team prüft `can(training:plan)` immer gegen das Team aus der Datenbank, nie gegen eine Team-ID aus der Anfrage. Aus einer Vorlage entsteht beim Anhängen eine Kopie im Team des Termins; die Vorlage selbst bekommt nie einen Termin.
- Sicht für Spieler und Eltern (`visible_to_players`): Die Antwort enthält Titel, Übungen, Dauer und Notizen, aber nicht die Spielerliste des Plans (wer noch zur Teilgruppe gehört) und keine Anwesenheit. Notizen sind dann für Spieler lesbar; die Seite weist beim Einschalten darauf hin („Notizen sehen dann auch Spieler und Eltern“).
- Suche (M12): Übungen nur für Personen mit `training:plan` irgendwo, Filter `club_id` und (`visibility = 'club'` oder eigene) in der SQL-Abfrage selbst, archivierte nicht. Private Übungen anderer Trainer erscheinen nie als Treffer.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehler | Abfang | Test |
| --- | --- | --- | --- |
| Übung speichern | Schlagwort „ Torschuss “ und „torschuss“ doppelt | normalisieren (trim, klein, eindeutig) im zod-Schema | ja |
| Bild hochladen | 30-MB-Foto vom Handy | 413 vor dem Lesen, Hinweis „höchstens 5 MB“ | ja |
| Bild hochladen | Datei ist kein Bild | sharp wirft, API 400 „Kein Bild erkannt“ | ja |
| Plan an Termin | Termin eines anderen Teams | 409 | ja |
| Anwesenheit | Termin liegt in der Zukunft | 409 „erst ab Beginn“ | ja |
| Anwesenheit | zwei Trainer speichern gleichzeitig | letzte Liste gewinnt, Zähler in derselben Transaktion | ja |
| Bericht | 5 Jahre Zeitraum | 400, höchstens 366 Tage | ja |
| Spieler anonymisiert | Anwesenheit mit Namen | Zeilen löschen, Zähler am Termin bleiben | ja |

## 3. Codequalität

- Kein eigenes Sichtsystem: Pläne für Spieler nutzen `visiblePlayerIds`/`visibleTeamIds` wie Termine.
- Vorbelegung als reine Funktion `prefillAttendance(roster, rsvps, notices, eventStart)` in `packages/shared`, getestet ohne Datenbank; die Seite und die API nutzen dieselbe.
- Bildverarbeitung in einer Datei (`exercise-image.ts`), damit M16 sie später an einen Dateispeicher hängt, ohne Controller umzubauen.
- Keine Inline-Styles, Seiten mit CSS-Modulen und Token (CLAUDE.md). Print-Stylesheet als eigenes Modul.

## 4. Tests

| Bereich | Fälle |
| --- | --- |
| Rechte-Matrix (shared) | `training:plan`, `attendance:record`, `attendance:view` je Rolle; Betreuer darf Anwesenheit, nicht planen; Gruppenrechte vergebbar; Kaderverantwortliche sehen Berichte, schreiben nicht; Gruppe mit nur `rsvp:view_names` sieht keine Anwesenheit (403) |
| `prefillAttendance` | ja/nein/vielleicht/offen, Ausfallmeldung schlägt „ja“ nicht, gilt nur bis Datum |
| Katalog (API) | privat vs. Verein, Autor/Admin ändert, anderer Trainer 403, archivieren, Suche Text + Schlagwort, fremder Verein 404, private Übung eines anderen Trainers nicht in der M12-Suche |
| Bild (API) | JPG → WebP, EXIF weg, 413, kein Bild 400, SVG/GIF 400, Bild über Pixelgrenze 400, falscher Content-Type 400, Upload durch anderen Trainer 403, Bild fremder privater Übung 404, Antwort `image/webp` + `Cache-Control: private` |
| Plan (API) | Vorlage kopieren, an Termin hängen, falsches Team 409, Spielerliste außerhalb Kader 400, sichtbar für Spieler nur mit Schalter und nur zugeordnete, Spieleransicht ohne Spielerliste, Trainer anderes Team 404 |
| Anwesenheit (API) | vor Beginn 409, abgesagt 409, nach Ablauf der Frist (D3) 409, Gast aus Verein ok, aus fremdem Verein 404, Zähler stimmen, Eltern 403 |
| Bericht (API) | Zählung mit SQL gegen Hand-Rechnung, „nicht erfasst“, Zeitraum > 366 Tage 400 |
| Datenschutz | Auskunft enthält Anwesenheit und Plan-Zuordnungen, Anonymisieren löscht Zeilen in `attendance` und `training_plan_players`, Löschlauf nach D3, `docs-sync` kennt alle Tabellen |
| Modul aus | alle Endpunkte 404, Terminseite ohne Abschnitt Training |
| E2E | Trainer legt Übung an, baut Plan, hängt ihn an Training, bestätigt Anwesenheit, öffnet Bericht und Druckansicht |

**Regressionsregel:** `GET events/:id/rsvps` und die Zusagen dürfen sich nicht ändern; bestehende Tests `spieltag.test.ts` und `m5.test.ts` laufen unverändert.

## 5. Performance

Katalog: Index auf `(club_id, archived_at)` und GIN auf `tags`; ILIKE auf Titel reicht bei einigen hundert Übungen. Bericht: eine Abfrage über `attendance` ⨝ `events` im Zeitraum, Index `events_team_start_idx` vorhanden. Bilder: nur bei Bedarf geladen (eigene URL), Liste zeigt kein Bild, Detail lädt es mit `loading="lazy"`.

## 6. Entscheidungen

| Nr. | Frage | Empfehlung | Stand |
| --- | --- | --- | --- |
| D1 | Bilder an Übungen in M13? | A: Upload, verkleinert, Metadaten weg, in Postgres (neue Abhängigkeit `sharp`) | **A** (Nico 16.12. 17:12 UTC) |
| D2 | Wie entsteht das PDF? | A: Druckansicht im Browser, keine neue Abhängigkeit | **A** (Nico 16.12. 17:12 UTC) |
| D3 | Wie lange bleibt die Anwesenheit mit Namen? | A: 24 Monate nach dem Termin, danach nur die Zahlen am Termin | **A** (Nico 16.12. 17:13 UTC) |

Alternativen: D1 B nur Text und Link, Bilder mit der Medienablage in M16; D1 C Zeichenfläche für Skizzen (eigener Meilenstein, passt zu Video II). D2 B echte PDF-Datei vom Server (`pdfkit`, MIT), mehr Code für Layout. D3 B wie Zusagen ohne eigene Frist (bleiben, bis der Spieler anonymisiert wird); D3 C 12 Monate (Vergleich mit der Vorsaison fällt weg).

## 7. Reihenfolge (ein PR, vier Teile als Commits)

1. Teil A Katalog (Migration komplett, Modul, Aktionen, Katalog-API und Seite, Bild nach D1).
2. Teil B Pläne und Vorlagen, Abschnitt Training auf der Terminseite.
3. Teil C Anwesenheit mit Vorbelegung.
4. Teil D Bericht und Druckansicht, Datenschutz (Löschlauf, Auskunft, Löschkonzept, Verarbeitungsverzeichnis), E2E.

## 8. NOT in scope

- Benannte Teilgruppen (Reihen, Torhüter als feste Gruppe): mit M14 Aufstellung.
- Zeichenfläche für Skizzen auf der Eisfläche, Video an Übungen: M16 und später.
- Übungen zwischen Vereinen teilen oder öffentlich: später, „Erweiterungen von außen“.
- Spieler sehen ihre eigene Anwesenheitsquote in der App: nach dem Pilot, falls gewünscht (heute über die Auskunft).
- Belastung aus Trainingsminuten (ACWR): M18 nutzt die Minuten aus den Plänen.
- Wiederholte Pläne für Serien automatisch: Vorlage pro Termin wählen reicht.

## 9. Was es schon gibt

Siehe Abschnitt 1. Kein bestehender Code verwaltet Übungen, Pläne oder Anwesenheit; das Modul `training` existiert nur als Eintrag „bald“.

## 10. Prüfzeilen (Reality rows)

| Annahme | Geprüft |
| --- | --- |
| `teamPlayersAt` liefert Kader zum Beginn ohne anonymisierte Spieler | `packages/db/src/events.ts:10` |
| Modul `training` ist bisher `planned` | `packages/shared/src/modules.ts` |
| Keine Datei-Ablage vorhanden | keine Upload-Endpunkte, Compose hat nur `dbdata` und Backup-Verzeichnis |
| Sicherung deckt Postgres ab | `docker-compose.yml` Backup-Dienst, `docs/Betrieb.md` restic |
| Letzte Migration 0022 | `packages/db/drizzle/0022_m12_mitteilungen.sql` |
| sharp Apache-2.0, libvips LGPL-3.0-or-later, pdfkit MIT | npm-Registry 16.12.2026 |

## Fehlerarten

| Fehler | Test | Abfang | Sichtbar |
| --- | --- | --- | --- |
| Bild mit GPS landet ungefiltert in der DB | ja | sharp ohne `withMetadata` | nein, still verhindert |
| Anwesenheit zählt Gäste in die Quote des Teams | ja | `guest` getrennt ausgewiesen | Bericht |
| Plan sichtbar für fremde Eltern | ja | Sichtregel über `visiblePlayerIds` | 404 |
| Löschlauf vergisst `attendance` | ja (`retention.test.ts`) | Frist-Konstante + Test | Löschkonzept |

## Worktree-Parallelisierung

Teil A muss zuerst kommen (Migration, Modul, Rechte). Danach sind B und C unabhängig (verschiedene Controller und Seiten), D braucht C. Bei einer Person: der Reihe nach.

## Implementation Tasks

1. Migration 0023 (+ Snapshot), Schema, Modul `training` schaltbar, Aktionen `training:plan`, `attendance:record`, `attendance:view` (Katalog, vergebbar, Audit nur für schreibende, Labels, Matrix).
2. Katalog-API (`training.controller.ts`): anlegen, ändern, archivieren, Liste mit Suche und Schlagworten; Suchfeld kennt Übungen.
3. Bild (nach D1): `exercise-image.ts` mit sharp, Upload- und Lese-Endpunkt.
4. Pläne: anlegen, aus Vorlage kopieren, an Termin hängen, Spielerliste, Sichtbarkeit für Spieler.
5. Seiten `/training`, `/training/uebung/[id]`, `/training/plan/[id]`, Abschnitt Training auf der Terminseite, Navigation.
6. `prefillAttendance` (shared) + `attendance.controller.ts` + Abschnitt Anwesenheit auf der Terminseite.
7. Bericht-API und Seite `/training/berichte`, Druckansichten (nach D2).
8. Datenschutz: Löschlauf (D3), Auskunft (Anwesenheit, Plan-Zuordnungen), Anonymisieren (löscht `attendance` und `training_plan_players` des Spielers), Konto löschen (`author_user_id`, `recorded_by_user_id` auf NULL), Löschkonzept, Verarbeitungsverzeichnis.
9. E2E: Übung → Plan → Termin → Anwesenheit → Bericht.

## Umsetzung (16.12.)

Gebaut in einem PR (Migration 0023, keine Abweichung im Umfang). Abweichungen und Ergänzungen gegenüber dem Plan:

- **Berichte** liegen nicht unter `/training/berichte`, sondern als Ansicht „Bericht“ auf `/training` (Segmentschalter Pläne, Übungen, Bericht), weil Team und Zeitraum dieselben sind. Druck über `window.print()` mit eigenen Druckregeln in `tokens.css` (immer hell, ohne Navigation, Fußzeile und Knöpfe).
- **Bilder** lädt die Seite per `fetch` mit Vereins-Header und zeigt sie als Objekt-URL (ein `<img src>` schickt den Header nicht mit, bei mehreren Vereinen gäbe es 400). Dafür erlaubt die CSP `img-src blob:`.
- **Vereinsvorlagen**: `training_plans.team_id` ist nullable; CHECK `team_id IS NOT NULL OR (is_template AND event_id IS NULL)`, zusätzlich FK `club_id → clubs`. Kopieren mit `eventId` legt die Kopie im Team des Termins an (`can(training:plan)` dort), ohne Termin eine neue Vorlage im gewählten Team oder wieder als Vereinsvorlage.
- **Anwesenheit am Termin**: „offen“ gibt es nur auf der Seite; Speichern verlangt für jeden Spieler im Kader eine Angabe (400 sonst), statt still „unentschuldigt“ zu setzen. So entsteht kein Fehlen aus Versehen.
- **Bericht**: je Spieler zusätzlich „nicht erfasst“ (vergangener Termin, Spieler zum Beginn im Kader, keine gespeicherte Anwesenheit), Quote = anwesend von allen bestätigten.
- **/me** liefert je Team `canPlanTraining`, `canRecordAttendance`, `canViewAttendance`; Navigation „Training“ ist ein echter Eintrag, wenn eines davon gilt.
- Neue Abhängigkeit: `sharp` 0.35.6 (Apache-2.0; enthält libvips, LGPL-3.0-or-later), beides AGPL-3.0-kompatibel.

## Ausbaufähigkeit (Nico 16.12.: später professioneller ausbauen, ohne Verlust)

Geprüft, ob spätere Ausbaustufen (Belastungssteuerung M18, Video M16, Statistik M14) Daten aus M13 verlieren oder einen Umbau brauchen. Drei Stellen wurden vor dem Merge geändert:

- **Planpunkte behalten ihre ID.** Speichern ändert vorhandene Punkte (ID im Body) und legt nur neue an; vorher wurden alle Punkte gelöscht und neu geschrieben. So können später Daten an einem Punkt hängen (Intensität, Belastung je Übung, Videoausschnitt, „erledigt“), ohne bei jedem Ändern verloren zu gehen.
- **Anwesenheit wird geändert, nicht ersetzt.** Speichern aktualisiert die Zeile je Spieler (`ON CONFLICT … DO UPDATE`) und löscht nur Spieler, die nicht mehr in der Liste sind. Spätere Spalten an `attendance` (Minuten, verspätet, Belastung nach der Einheit) bleiben beim erneuten Bestätigen erhalten.
- **Bilder haben eine eigene ID und Reihenfolge.** `exercise_images` hat `id` und `sort`; „ein Bild je Übung“ hält ein eindeutiger Index. Mehrere Bilder oder Skizzen später: Index entfernen, keine Datenübernahme.

Ohne Änderung erweiterbar (nur neue Spalten oder Tabellen, nichts geht verloren):

| Später | Weg |
| --- | --- |
| Phasen, Intensität, Gruppen/Stationen je Planpunkt | neue nullable Spalten an `training_plan_items` |
| Belastung je Spieler und Einheit (sRPE, ACWR) | Spalten an `attendance` oder eigene Tabelle mit (event_id, player_id); Zahlen am Termin bleiben |
| Weitere Anwesenheitsarten (verspätet, verletzt, Reha) | CHECK in `attendance` erweitern |
| Kategorien, Altersstufen, Ziele für Übungen | eigene Tabelle; Schlagworte (`tags`) bleiben und lassen sich übernehmen |
| Video zu Übungen | eigene Tabelle mit Verweis auf `exercises.id` (M16) |
| Übungen zwischen Vereinen teilen | Export/Import über die API; `club_id` bleibt die Grenze |

Titel und Dauer sind am Planpunkt als Kopie gespeichert (`title_snapshot`), damit alte Pläne und Berichte stimmen, auch wenn Übungen später geändert werden.

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope Challenge | scope accepted as-is (vier Issues, ein PR, vier Teile); Lesart „Gruppe = Teilgruppe im Team“ |
| Architektur | Form B (Spielerliste am Plan) gewählt, eigene Tabelle Anwesenheit statt Zusagen überschreiben, Bilder in Postgres |
| Codequalität | Vorbelegung als reine Funktion, Bildverarbeitung in einer Datei für M16 |
| Tests | 10 Testgruppen, Regressionsregel für Zusagen |
| Performance | unkritisch bei Vereinsgröße, Bericht als eine Abfrage |
| Entscheidungen | D1 Bild-Upload, D2 Druckansicht, D3 24 Monate (alle Nico 16.12.) |
| Security-Review (16.12.) | 1 mittlerer Fund (Anwesenheit hing an `rsvp:view_names`, an Gruppen vergebbar) → eigene Aktion `attendance:view`; 4 kleine Präzisierungen (Bild-Endpunkt, Pläne ohne Team, Spieleransicht ohne Spielerliste, Suche) |

VERDICT: bereit zum Bau (D1 bis D3 entschieden).
