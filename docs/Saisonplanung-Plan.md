# M28 Saisonplanung mit Trainingsumfang

Stand: 01.01.2027, Plan aus `/plan-eng-review` gegen main e9ff2bf. Noch nichts gebaut. Ohne eingeschaltetes Modul ändert sich für einen
Verein nichts.

## 1. Auftrag

Nico (01.01.2027) hat zugestimmt, die Saisonplanung parallel zu „Mitglieder“ anzugehen. Inhalt: Eis-, Trocken- und Sommertraining getrennt,
Soll und Ist je Altersklasse über die ganze Saison, als Grundlage für Trainingsnachweise gegenüber dem Verband (hier neutral
„Nachwuchs-Zertifizierung“). Grundsätze: alles als Modul, Werte und Auswertungen variabel, deutsches Recht und DSGVO, auditfähig.

Ergebnis für den Verein: Die sportliche Leitung sieht im Oktober, welches Team unter seinem Soll liegt, und nicht erst bei der Prüfung. Zum
Stichtag druckt sie je Team einen Nachweis, der sich danach nicht mehr verändert.

**Zeitdruck:** Die Trainingsart lässt sich später nur noch schätzen. Teil A (Erfassen) lohnt sich deshalb früh, auch bevor Soll und Auswertung fertig sind.

## 2. Was es schon gibt

| Teilaufgabe | Bestand | Folge |
|---|---|---|
| Termine | `events` mit Beginn, Ende, Halle, Teilgruppe; Arten nur `training`, `game`, `tournament` (`schema.ts:16`) | keine Trainingsart; neue Tabelle am Termin |
| Halle | `venues.kind` = `ice`, `hall`, `other` (`schema.ts:32`) | nur als Vorschlag für die Art; eine Eishalle hat auch einen Kraftraum |
| Bericht | `GET teams/:id/training-report` (`attendance.controller.ts:166`): Einheiten, geplante Minuten aus Trainingsplänen, Anwesenheit mit Namen | bleibt unverändert; zählt Minuten der Übungen, nicht die Trainingszeit |
| Anwesenheit | `attendance` je Spieler, nach 730 Tagen gelöscht; Zahlen bleiben am Termin | reicht für die Mindestzahl, aber nur innerhalb der Frist (F4) |
| Saison | `seasons` mit Beginn und Ende, Überschneidung gesperrt (Migration 0006) | Sommertraining liegt heute beim alten Team; Vorgaben brauchen eigene Zeiträume (F1) |
| Altersklasse | `teams.age_group` ist Freitext, Raster in `club_settings.age_classes` nur für Tests | kein Abgleich über Text beim Rechnen (F3) |
| Import | Trainings per CSV (`data-import/kinds.ts:381`), Testpakete als JSON mit Vorschau | eine Spalte mehr; Vorgaben als Datei |
| Rechte | `training:plan`, `attendance:record`, `attendance:view` je Team | eine neue Aktion für das Soll |

## 3. Umfang (Scope Challenge)

Modul `season_plan` („Saisonplanung“), Untermodul von `training`, Standard aus.

| Teil | Inhalt | Dateien | PR |
|---|---|---|---|
| A Erfassen | Trainingsarten des Vereins, Art und Minuten am Termin, vorhandene Termine gesammelt zuordnen, CSV-Spalte | ca. 24 | 1 |
| B Soll und Ist | Saisonphasen, Vorgaben je Saison, Zuordnung der Teams, Wochenübersicht mit Soll, geplant und Ist, Wochenziele, Überblick über alle Teams | ca. 24 | 2 |
| C Nachweis | festgeschriebener Nachweis, Druckansicht, CSV, Vorgaben als Datei einlesen | ca. 12 | 2 |
| D Trainereinsatz | wer leitet welche Einheit, Vertretung, Hinweis auf fehlende Lizenz | ca. 18 | 3 (D1, von Nico änderbar) |

Dateizahlen und Aufwand in diesem Dokument sind `[estimated]`.

**Kleinste sinnvolle Lieferung:** Teil A mit der Summe je Art und Woche für ein Team. B und C kommen zusammen, weil die Zählregeln sonst Zahlen ändern,
die der Verein schon weitergegeben hat. Kosten: ein zusätzlicher Merge gegenüber einem einzigen PR; dafür beginnt das Erfassen früher.

**Abhängigkeit:** `parent` im Modulkatalog kommt mit PR #421. Ist er beim Bau nicht auf main, startet `season_plan` mit
`requires: ["training"]`, das es heute gibt; die Umstellung ist danach eine Zeile. Der Bau muss also nicht warten.

## 4. Datenmodell

```
 clubs ─< training_kinds (Eis, Trocken, Torwart …)                                 Teil A
              ▲                     ▲
 events ─< event_training_parts     │
           (Art, Minuten?)          │ anrechenbar zu x %, höchstens y % vom Soll
                                    │
 seasons ─< training_goals ─< training_goal_rows ─< training_goal_row_kinds        Teil B
    │          ▲ (U15, Kernjahrgänge)   (Soll je Woche, Zählregeln)
    │          ├──< training_phases (Sommer, Vorbereitung, Saison, Pause)
    │          └── teams.training_goal_id
 teams ─< training_weeks (Wochenziel)
       └─< training_reports (festgeschriebener Nachweis)                            Teil C
```

**`training_kinds`** (Trainingsart): `club_id`, `name`, `base` (`ice` | `dry` | `other`, für Farbe und Vorschlag), `parallel` (läuft neben einem anderen Teil, Standard nein, bei Torwart ja), `template_key`, `sort`, `archived_at`.
Beim Einschalten legt OpenHockey Eis, Trocken, Torwart und Sonstiges an (wiederholbar, wie `seedMetricTemplate`); der Verein ändert und ergänzt sie, etwa „Eis
früh“, „Eis geteilt“ oder „Eis auswärts“. Archivieren statt löschen.

**Sommer ist keine Art, sondern eine Phase.** Im Sommer wird trocken und auf dem Eis trainiert. Eine Art „Sommer“ würde genau die Trennung verlieren, die
der Nachweis braucht. Was Sommer ist, ergibt das Datum.

**`event_training_parts`**: `event_id`, `kind_id`, `minutes` (1 bis 600 oder leer), `created_at`, `updated_at`, `updated_by`, PK (`event_id`, `kind_id`).
Ein Termin von 17 bis 19 Uhr enthält oft 45 Minuten Aufwärmen und 60 Minuten Eis. Deshalb mehrere Teile mit eigenen Minuten.
Hat ein Termin nur einen Teil, darf `minutes` leer bleiben und heißt „Dauer des Termins“; wird der Termin verschoben oder verlängert, stimmt die Zahl ohne
Nacharbeit. Höchstens eine leere Zeile je Termin (partieller eindeutiger Index), bei mehreren Teilen verlangt die API Minuten. Die Summe darf die Termindauer nicht überschreiten, auch nicht nach einer Verkürzung (F6).
Arten mit `parallel` zählen in dieser Summe nicht mit: Torwarttraining läuft oft 60 Minuten in einer Endzone, während das Team 60 Minuten Eis hat (F19). Für sich allein darf auch so ein Teil nicht länger als der Termin sein.
Keine Zeile heißt „ohne Angabe“ und wird immer als eigene Zahl gezeigt, nie still als Eis oder null gerechnet.

**`training_phases`**: `goal_id`, `kind` (`summer` | `preparation` | `season` | `break`), `name`, `first_week`, `last_week` (Montage).
Keine Überschneidung je Vorgabe (EXCLUDE, Muster Migration 0006). Phasen bestehen aus ganzen Wochen, damit keine Woche zwei Soll-Werte hat. Sie dürfen **vor dem Saisonbeginn** anfangen: Das Sommertraining für
2027/28 läuft ab Mai, die Saison im System oft erst ab August. `break` (Ferien, Hallenschließung) hat kein Soll. Eine Woche ohne Phase hat auch keines und wird als Lücke gezeigt. Die vier Arten sind fest, weil die Rechnung daran hängt; Name und Zeitraum sind frei.
„Phasen für alle Vorgaben der Saison übernehmen“ spart das mehrfache Eintragen.

**`training_goals`** (Vorgabe, z. B. „U15“): `season_id`, `name`, `birth_year_from`, `birth_year_to` (Kernjahrgänge, leer = alle). `teams.training_goal_id` zeigt
darauf, zusammengesetzt mit Verein und Saison (`ON DELETE SET NULL (training_goal_id)`, Muster Migration 0026). Eine Vorgabe gilt für beliebig viele Teams; löschen geht nur ohne zugeordnetes Team (409).
Beim Übernehmen aus der Vorsaison verschieben sich Kernjahrgänge um den Abstand der Saisons und Phasen um volle Wochen; die Seite zeigt beides vor dem Speichern.

**`training_goal_rows`**: eine Zeile je Anforderung.

| Feld | Bedeutung |
|---|---|
| `name`, `phase_kinds` | z. B. „Eis“, in Vorbereitung und Saison |
| `unit`, `per_week` | Minuten oder Einheiten je Woche |
| `whole_team_only` | nur Termine für das ganze Team zählen (Standard ja; bei Torwart nein) |
| `max_minutes`, `min_minutes` | je Teil eines Termins: mehr wird gekappt, kürzere zählt nicht |
| `min_skaters`, `min_goalies` | Mindestzahl anwesender Feldspieler und Torhüter der Kernjahrgänge |

**`training_goal_row_kinds`**: welche Arten die Zeile erfüllen, `credit_percent` (Standard 100) und `max_share_percent` (höchstens dieser Anteil am Soll, nur bei Minuten) und `max_per_week` (höchstens so viele Termine dieser Art je Woche, es zählen die mit dem höchsten angerechneten Wert). Damit lassen sich
„auswärtiges Eis zählt zur Hälfte“ und „im Sommer höchstens die Hälfte durch Eis ersetzen“ und „mit einem anderen Team geteiltes Eis höchstens zweimal je Woche“ eintragen, ohne dass der Code eine Regel kennt. Alle Regeln sind leer möglich.

**`training_weeks`**: `team_id`, `week` (Montag), `focus` (bis 500 Zeichen). Ein Satz wie „Passspiel, Unterzahl“. Der Hinweis am Feld sagt: keine Angaben zu einzelnen Spielern.

**`training_reports`**: `team_id`, `from`, `to`, `created_by`, `created_at`, `note`, `data` (jsonb). Ein Dokument, das als Ganzes geschrieben und gelesen wird: Einheiten,
Regeln, Wochen und Summen zum Zeitpunkt des Festschreibens. Ändern geht nicht. Löschen kann nur, wer `training:target` hat, mit Grund und Eintrag im Protokoll.

**Migrationsnummern:** erst beim Bau aus main vergeben, frühestens 0066; „Mitglieder“ und „Vereinskonto“ planen dieselbe Nummer. Wer zuerst gemergt wird, behält sie, die anderen
nummerieren vor dem Merge um. Nur neue Tabellen und eine leere Spalte an `teams`, keine Umrechnung vorhandener Daten. Die neuen Tabellen gehören in die Vereinsdatei
(`packages/db/src/club-file.ts`), `training_goals` vor `teams`; ein vorhandener Test verlangt das.

### Zwei Formen verglichen

| | Teile am Termin (gewählt) | neue Terminarten `ice_training`, `dry_training` |
|---|---|---|
| Termin mit Trocken und Eis | zwei Teile | zwei Termine, zwei Zusagen für Eltern |
| vorhandener Code | `type = 'training'` bleibt; Erinnerungen, Fragebögen, Belastung und Zusagen laufen weiter | 20 Dateien der API und 9 Seiten bzw. Hilfen fragen `"training"` ab |
| eigene Arten je Verein | Zeile in einer Tabelle | Änderung am Code |

Für das Soll wurde verglichen: Vorgabe als eigener Datensatz (gewählt) oder Werte direkt je Altersklassenname. Die zweite Form müsste „U15“, „U 15 A“ und „Schüler“ beim
Rechnen zuordnen; ein Tippfehler ließe das Soll still verschwinden.

## 5. Rechnen

Eine reine Funktion `trainingVolume()` in `packages/shared/src/training-volume.ts` bekommt Einheiten, Phasen und Zeilen und liefert Wochen und Summen. Seite, Überblick, Druck, CSV
und Nachweis nutzen nur sie.

```
 Termine des Teams im Zeitraum seiner Phasen, dazu die des Vorgängerteams (previous_team_id)
 (type = training, nicht abgesagt)
   └─ je Teil: Minuten = minutes ?? Ende − Beginn
        ├─ Woche = Montag des Beginns in der Zeitzone des Vereins ──▶ Phase ──▶ passende Zeilen
        └─ je Zeile, in dieser Reihenfolge:
             1 Art passt? ganzes Team, falls verlangt? mindestens min_minutes?  nein ▶ zählt nicht, mit Grund
             2 nur „belegt“: Anwesenheit bestätigt? genug Spieler?              nein ▶ zählt nicht, mit Grund
             3 angerechnet = min(Minuten, max_minutes) × credit_percent
             4 mehrere Teile der Zeile in einem Termin: addieren, höchstens bis zur Termindauer
             5 zeitlich überlappende Termine: nur der mit dem höchsten angerechneten Wert
   └─ je Woche: erst max_per_week je Art, dann Arten mit max_share_percent höchstens bis zu diesem Anteil am Soll
```

Drei Zahlen stehen nebeneinander, alle nach denselben Regeln 1, 3, 4, 5 und denselben Obergrenzen je Woche:

- **Geplant:** alle Termine der Woche, auch künftige. So fällt schon bei der Planung auf, wenn das Soll nicht erreichbar ist.
- **Stattgefunden:** Termin vorbei und nicht abgesagt.
- **Belegt:** zusätzlich Regel 2. Nur diese Zahl steht im Nachweis als Ergebnis.

Daneben stehen die Minuten je Art ohne jede Regel. Beispiel zu Regel 5: 17:00 bis 18:00 und 17:30 bis 18:30 ergeben 60 Minuten, nicht 90 oder 120. Gefiltert wird vor Regel 5, damit eine ungültige lange Einheit keine gültige kurze verdrängt.
Teilt ein Team sich immer in zwei parallele Gruppen, schaltet die sportliche Leitung „ganzes Team“ für diese Zeile aus; die Seite nennt sonst den Grund „nur Teilgruppe“.

Je Zeile zeigt die Auswertung „erfüllt in 21 von 26 Wochen“ und den Wochendurchschnitt. Die laufende Woche und Wochen ohne Soll zählen in beiden nicht. Ein guter Durchschnitt verdeckt damit keine leeren Wochen.
Bei `unit = sessions` zählt jeder Termin höchstens einmal; `credit_percent` und `max_share_percent` gelten dort nicht.

**Vorgängerteam:** Findet das Sommertraining noch beim Team der alten Saison statt, zählt es für das neue, sobald dessen Phasen diese Wochen enthalten, und ist als „Termin des Vorgängerteams“ gekennzeichnet. Eine Woche darf nicht in den
Phasen beider Teams liegen (409), sonst zählte sie doppelt. Wer aufrückt, war im Mai oft noch im jüngeren Team und gilt beim alten Team als Gast; für die Mindestzahl zählen deshalb bei Terminen des Vorgängerteams auch Gäste der Kernjahrgänge.

Mindestzahl: Anwesende aus `attendance` ohne Gäste (Ausnahme siehe Vorgängerteam), Torhüter nach `team_memberships.position`, sonst `players.position`, Jahrgang aus `birth_date`. Ohne Position zählt ein Spieler als
Feldspieler, die Seite nennt die Zahl solcher Spieler. Wurden nur Zahlen eingelesen (CSV), lautet das Ergebnis „nicht prüfbar“.

## 6. Rechte und Datenschutz

| Aktion | Wer | Was |
|---|---|---|
| `training:target` (neu, Vereins-Ressource, vergebbar, im Protokoll) | Admin, Gruppen wie „Sportliche Leitung“ | Arten, Vorgaben mit Phasen, Zuordnung der Teams, Nachweise löschen |
| `training:plan` (vorhanden) | Trainer, Co-Trainer, Teammanager, Admin | Art am Termin (zusammen mit `event:update`), Wochenziele des Teams, Nachweis festschreiben |
| `attendance:view` (vorhanden) | Trainerstab, Kaderverantwortliche, Admin | Soll, Ist und Nachweise lesen, Überblick über alle Teams mit diesem Recht |

- Trainer können ihr eigenes Soll nicht senken: Auch Pausen setzt nur, wer `training:target` hat.
- `training:target` allein öffnet `GET seasons` und `GET teams` nicht (`clubdata.controller.ts:94`). Der Endpunkt der Vorgaben liefert deshalb selbst Saisons und Teams mit Namen. Für Soll und Ist braucht die Gruppe zusätzlich `attendance:view`; die Rechteauswahl nennt das.
- Spieler und Eltern sehen am Termin nur die Art („Trocken 45 min, Eis 60 min“), damit sie die richtige Ausrüstung mitbringen. Soll, Ist und Wochenziele sehen sie nicht.
- **Keine Namen im Nachweis.** Je Einheit stehen Datum, Halle, Art, Minuten, Zahl der Feldspieler und Torhüter und die Titel der Trainingspläne. Wer teilgenommen hat, steht weiter nur im vorhandenen
  Bericht, mit dessen Frist. Plantitel sind Freitext, deshalb zeigt die Vorschau sie vor dem Festschreiben und lässt sie abwählen.
- Kleine Zahlen: Bei einem Torwarttraining mit einem Kind ist die Person im Verein erkennbar. Der Nachweis bleibt deshalb auf die Empfänger beschränkt, an die ihn der Verein gibt; OpenHockey sendet nichts selbst.
- Löschen: festgeschriebene Nachweise 24 Monate nach Ende des Zeitraums, je Verein auf 12 bis 60 Monate einstellbar (ein Verband kann mehrjährige Nachweise verlangen), stündlicher Löschlauf in `retention.ts`. Löschkonzept: eigene Zeile und alle neuen Tabellen im Modulverzeichnis. Auskunft und Anonymisieren: nur `created_by`, das beim Löschen des Kontos leer wird. Verarbeitungsverzeichnis: Zweck „Nachweis des Trainingsumfangs“, Empfänger Verband.
- **Nachvollziehbar:** Jede Änderung an Vorgaben, Phasen und Arten steht mit alten und neuen Werten in `audit_log`. Der Nachweis enthält die angewandten Regeln und kennzeichnet je Einheit, was mehr als 7 Tage nach dem Ende erfasst wurde:
  Termin (`events.created_at`, `updated_at`), Art (`event_training_parts.updated_at`), Anwesenheit (`attendance.recorded_at`) oder nur eingelesene Zahlen. Gesammelt zugeordnete alte Termine sind damit erkennbar. Der Nachweis belegt, was erfasst wurde; er beweist nicht, dass es stimmt.

## 7. Endpunkte und Seiten

| Endpunkt | Aktion |
|---|---|
| `GET/POST training-kinds`, `PATCH training-kinds/:id` | lesen, wer in einem Team `event:view` hat (Liste der Teams, nicht Vereins-Ressource), sonst `training:target` |
| `POST teams/:id/events`, `PATCH events/:id` mit `parts` | wie heute, dazu Modul an |
| `GET teams/:id/training-parts/open`, `PUT teams/:id/training-parts` | gesammelt zuordnen, höchstens 400 Termine, alles oder nichts |
| `GET/POST/PUT/DELETE seasons/:id/training-goals`, `POST …/copy`, `POST …/import` | `training:target` |
| `PUT training-goals/:id/phases` | `training:target` |
| `PUT teams/:id/training-weeks/:week` | `training:plan` |
| `GET teams/:id/training-volume`, `GET seasons/:id/training-volume` | `attendance:view` |
| `GET/POST teams/:id/training-reports`, `GET training-reports/:id` | lesen `attendance:view`, festschreiben `training:plan` |
| `DELETE training-reports/:id` mit Grund | `training:target` |

Keiner dieser Pfade ist heute vergeben.

- **Termin anlegen und ändern:** Feld „Trainingsart“, vorbelegt mit Eis bei einer Halle der Art `ice`, abwählbar. „Weiterer Teil“ blendet Minuten ein. Bei Serien gilt die Angabe für alle Termine.
- **Gesammelt zuordnen:** gleiche Wochentage, Uhrzeiten und Hallen stehen als eine Zeile („Dienstag 17:00, Eishalle, 28 Termine“). Art wählen, übernehmen. Nichts wird ohne diesen Schritt zugeordnet.
- **`/training/saison`:** je Team die Zeilen der Vorgabe mit Soll, geplant, stattgefunden, belegt; darunter die Wochen mit Wochenziel. Jede Zahl öffnet die Einheiten dahinter samt Grund, wenn eine nicht zählt. Ohne Vorgabe zeigt die Seite die Minuten je Art.
- **Überblick:** alle Teams der Saison, eine Zeile je Team, mit „Termine ohne Art“ und „ohne Anwesenheit“, damit die Lücken zuerst auffallen.
- **Vorgaben:** unter Verwaltung, Modul Saisonplanung. Aus der Vorsaison übernehmen, einzeln eintragen oder als Datei einlesen.
- **CSV:** neue Spalte „trainingsart“ bei Trainings, z. B. „Trocken 45, Eis 60“. Bei vorhandenen Terminen füllt sie nur, was noch leer ist. Der Import bleibt Admins vorbehalten wie heute.
- Texte in `de.json` und `en.json`, CSS-Module und Tokens nach DESIGN.md, Druck über die vorhandenen Druckregeln. Vor dem Bau der Seite `/plan-design-review`.

**Vorgaben als Datei:** JSON mit Vorschau wie Testpakete. OpenHockey liefert keine Werte eines Verbands mit, nur ein erfundenes Beispiel in `examples/`. Keine neue Abhängigkeit.

## 8. Funde der Prüfung

Alle eingearbeitet. „Z“ = aus der unabhängigen Zweitprüfung.

| # | Schwere | Sicherheit | Fund | Regel |
|---|---|---|---|---|
| F1 (Z) | hoch | 9/10 | Saisons laufen in den Testdaten vom 01.08. bis 31.07. (`seed.ts:24`) und dürfen sich nicht überschneiden (Migration 0006). Das Sommertraining für die neue Saison läge beim alten Team. Die Saison auf Mai zu verschieben, hieße die laufende zu kürzen; der Saisonwechsel archiviert dann Teams mitten im Betrieb. | Phasen gehören zur Vorgabe und dürfen vor der Saison beginnen, Termine des Vorgängerteams zählen mit. Kein Saisondatum wird geändert. |
| F2 | hoch | 9/10 | `updateEvent` verschickt bei Änderungen Nachrichten (`event-update.ts`, `changes`). Gesammeltes Zuordnen dürfte nicht Hunderte Mails auslösen. | Trainingsart kommt nicht in `changes`; Test zählt null Einträge in `notifications`. |
| F3 | hoch | 9/10 | `teams.age_group` ist Freitext (`schema.ts:226`). | Zuordnung als Verweis; beim Anlegen nur ein Vorschlag bei gleichem Namen. |
| F4 | hoch | 9/10 | Anwesenheit mit Namen wird nach 730 Tagen gelöscht (`retention.ts:30`). Die Mindestzahl wäre danach nicht mehr prüfbar und ein alter Nachweis änderte sich rückwirkend. | Nachweis festschreiben. Ohne ihn steht nach der Frist „nicht prüfbar“, nie „nicht erfüllt“. |
| F5 (Z) | hoch | 9/10 | Zwei Teilgruppen trainieren gleichzeitig auf halber Fläche: Die Minuten zählten doppelt. | Regeln 1 und 5 in Abschnitt 5, feste Reihenfolge. |
| F6 | mittel | 9/10 | Termin wird zum Spiel umgestellt oder verkürzt; die Teile passen nicht mehr. | `updateEvent` löscht Teile bei `type` ungleich `training` und lehnt zu lange Teile mit 400 ab. Gilt für jeden Aufrufer, auch Verbandsvorschläge. |
| F7 | mittel | 8/10 | Trainingsminuten im heutigen Bericht kommen aus Plänen. Eine zweite Zahl „Minuten“ verwirrt. | Der alte Bericht nennt sie „Minuten der Übungen“; der Umfang steht nur unter Saison. |
| F8 | mittel | 8/10 | Spieler mit Zweitteam in zwei Nachweisen | Gewollt: gezählt werden Einheiten des Teams, nicht Stunden des Spielers. Steht im Nachweis. |
| F9 | mittel | 8/10 | Wochen um den Jahreswechsel und die Zeitumstellung | Woche über `mondayOf` in der Zeitzone des Vereins; die Funktion wandert aus `apps/web/lib/views.ts` nach `packages/shared`. |
| F10 (Z) | hoch | 9/10 | „Geplant“ ohne Zählregeln sähe ausreichend aus, obwohl das Soll nicht erreichbar ist. | gleiche Regeln für alle drei Zahlen, nur „belegt“ prüft Anwesenheit |
| F11 (Z) | hoch | 9/10 | Übernommene Kernjahrgänge der Vorsaison ließen Einheiten still durchfallen. | verschieben, anzeigen, bestätigen |
| F12 (Z) | hoch | 9/10 | Eigene Phasen je Team mit `training:plan` ließen Trainer schwache Wochen zur Pause erklären. | Phasen nur mit `training:target`, keine Phasen je Team |
| F13 (Z) | hoch | 9/10 | Eine Gruppe nur mit `training:target` bekäme bei Saisons und Teams 403; `event:view` gegen den Verein geprüft wäre für alle falsch. | Abschnitt 6 und 7 |
| F14 (Z) | hoch | 9/10 | Nur spät angelegte Termine zu kennzeichnen, übersähe spät geänderte Zeiten, Arten und Anwesenheit. | vier Zeitstempel, Abschnitt 6 |
| F15 (Z) | mittel | 9/10 | Nachweise ohne Frist und ohne Löschweg, obwohl Freitext darin steht | 24 Monate, einstellbar; Löschen mit Grund |
| F16 (Z) | mittel | 9/10 | Einfaches `ON DELETE SET NULL` am zusammengesetzten Verweis leerte auch Verein und Saison; die Vereinsdatei kennt die neuen Tabellen nicht. | Abschnitt 4 |
| F17 (Z) | mittel | 9/10 | Erneutes Einlesen überspringt vorhandene Trainings (`kinds.ts:405`), die Art käme nie an. | leere Angaben füllen, nie überschreiben |
| F18 | hoch | 9/10 | Abgleich mit den veröffentlichten Vorgaben: Geteiltes Eis zählt nur begrenzt oft je Woche. Ohne diese Grenze sähe ein zu kleiner Umfang ausreichend aus. | `max_per_week` je Art und Zeile |
| F19 | hoch | 9/10 | Derselbe Abgleich: Torwarttraining darf im Teamtraining stattfinden. Die Grenze „Summe höchstens Termindauer“ hätte das Erfassen verhindert. | `parallel` an der Art, Deckel je Zeile |

## 9. Tests

```
TEIL A                                                                     Ebene
 Arten: anlegen, umbenennen, archivieren, doppelter Name → 409             API
 fremder Verein: Art, Termin → 404/400; Modul aus → 404 und parts → 404    API
 Termin mit parts: eine leer / zwei mit Minuten / Summe zu lang → 400      API
   └─ Serie: alle Termine; Zeit ändern: leere Minuten folgen               API
   └─ Training → Spiel löscht Teile (F6)                                   API
   └─ nur Art ändern: keine Nachricht (F2)                                 API
 Gesammelt: 1 fremder Termin → nichts gespeichert                          API
 CSV: „Trocken 45, Eis 60“, unbekannte Art → Zeile mit Fehler              API
   └─ vorhandener Termin: leer wird gefüllt, gefüllt bleibt (F17)          API
 Anlegen ohne Angabe funktioniert wie heute (REGRESSION)                   vorhandene Tests unverändert
TEIL B
 trainingVolume: Kappen, Mindestdauer, Anteil, Prozent, Einheiten          shared, Tabelle von Fällen
   └─ Mindestzahl: Jahrgang, Torhüter, Gäste, ohne Position, nur Zahlen    shared
   └─ Teilgruppen parallel (F5); abgesagt; Pause; laufende Woche           shared
   └─ Jahreswechsel, Zeitumstellung (F9)                                   shared
 Reihenfolge der Regeln; Überlappung 17:00/17:30 → 60; Einheiten je Termin  shared
 Art dreimal je Woche, max_per_week 2 → zwei höchste zählen (F18)          shared
 Eis 60 + Torwart 60 in 60 min erlaubt, Eis 60 + Trocken 15 → 400 (F19)    API + shared
 Vorgängerteam: Mai zählt zum neuen Team, Woche in beiden → 409 (F1)       API
 Übernehmen: Jahrgänge und Phasen verschoben (F11)                         API
 Phasen: Überschneidung → 409, kein Montag → 400, Trainer → 403 (F12)      API
 Gruppe nur mit training:target sieht Saisons und Teams (F13)              API
 Vorgabe mit Team löschen → 409; Vereinsdatei hin und zurück (F16)         API + db
 Rechte: Betreuer liest, schreibt kein Soll; Eltern 403; Gruppe schreibt   shared-Matrix + API
 Summe im Überblick = Summe auf der Teamseite                              API
TEIL C
 Nachweis bleibt gleich nach Terminänderung und nach Löschlauf (F4)        API
 Nachweis ohne Namen; spät erfasste Angaben gekennzeichnet (F14)           API
 Löschlauf nach Frist; Löschen ohne Grund → 400 (F15)                      API
 Datei: zweimal einlesen, unbekannte Art, ungültige Zeile → nichts         API
 Löschkonzept nennt alle Tabellen                                          docs-sync (vorhanden)
ABLAUF
 Modul an → Serie anlegen → alte Termine zuordnen → Vorgabe → Anwesenheit
   → Zahl ändert sich → Nachweis drucken                                   [→E2E] Browser, auch 390 px
```

Keine KI-Funktion, keine Eval nötig. Test-Framework: Vitest und Playwright, vorhanden.

## 10. Leistung

`GET seasons/:id/training-volume` liest für 20 Teams rund 6.000 Termine und verdichtet rund 120.000 Anwesenheitszeilen in der Datenbank (`GROUP BY event_id`), nie je Termin einzeln. Zahlen `[estimated]`.
Genutzt werden `events_team_start_idx` und der Primärschlüssel von `attendance`. Prüfpunkt beim Bau: Testverein über zwei Saisons unter 500 ms; sonst lädt der Überblick je Abteilung.

## 11. Was schiefgehen kann

| Weg | Fehler | Abgefangen | Test | Was die Person sieht |
|---|---|---|---|---|
| Umfang | Art fehlt an vielen Terminen | eigene Zahl, Link zum Zuordnen | ja | „14 Termine ohne Art“ |
| Umfang | Anwesenheit nicht bestätigt | „stattgefunden“ statt „belegt“ | ja | „9 Einheiten ohne Anwesenheit“ |
| Vorgabe | mitten in der Saison geändert | gilt für die ganze Saison, Protokoll; festgeschriebene Nachweise bleiben | ja | Hinweis vor dem Speichern |
| Zuordnen | zwei Trainer gleichzeitig | Termine in fester Reihenfolge gesperrt, letzte Angabe gilt | ja | aktueller Stand nach dem Speichern |
| Nachweis | falsch festgeschrieben | neuer Nachweis, beide bleiben mit Zeitpunkt | ja | Liste der Nachweise |
| Saisonwechsel | neue Teams ohne Vorgabe | „Aus Vorsaison übernehmen“ verknüpft über `previous_team_id` | ja | Team steht als „ohne Vorgabe“ im Überblick |

Keine offene kritische Lücke.

## 12. Trainereinsatz (Teil D)

**Stand D1:** aufgenommen. Entscheidung des Koordinators (Claude) vom 01.01.2027, keine Freigabe von Nico; Nico kann sie ändern. Teil A bis C funktionieren ohne Teil D und hängen nicht davon ab.

Die veröffentlichten Vorgaben verlangen die Namen der Trainer auf den Unterlagen je Einheit und eine Mindestzahl lizenzierter Trainer. Heute gibt es den Trainerstab je Team und Lizenzen als Liste mit Name und Ablaufdatum (`schema.ts:819`), aber keine Zuordnung zum Termin.

- **Modul:** eigenes Untermodul `staff_plan` von `training`, Standard aus. Es lässt sich ohne `season_plan` nutzen.
- **Daten:** `event_staff` (`event_id`, `user_id`, `role` Leitung, Assistenz, Torwart, Athletik, `status` eingeplant, war da, ausgefallen). Eine Vertretung ist eine weitere Zeile, die ausgefallene bleibt stehen.
- **Lizenzen:** Stufen aus einer Liste des Vereins statt Freitext. Mindestzahl und Mindeststufe stehen an der Vorgabe und sind leer möglich. Fehlt etwas, zeigt die Seite einen Hinweis und sperrt nichts.
- **Seite:** Einheiten ohne Leitung, mit zu wenigen lizenzierten Trainern und mit einer Lizenz, die am Tag der Einheit abgelaufen ist.
- **Nachweis:** Bei eingeschaltetem Teil D kann der Verein die Namen der Trainer in den Nachweis aufnehmen, abwählbar in der Vorschau. Namen von Spielern bleiben draußen. Ohne Teil D trägt der Verein die Trainer von Hand nach.
- **Datenschutz:** Die Daten sind Einsatzzeiten von Personen, teils Beschäftigten. Nötig sind eigene Frist, Auskunft, Eintrag im Löschkonzept und keine Rangliste. Ob ein Betriebsrat oder § 26 BDSG zu beachten ist, prüft der Verein vor dem Einschalten.
- **Nicht dabei:** Stundenabrechnung und Aufwandsentschädigung.

Teil D ist weniger tief geprüft als A bis C. Vor dem Bau klärt ein kurzes `/plan-eng-review` Rechte, Frist und die Umstellung vorhandener Lizenztexte auf Stufen.

## 13. Nicht im Umfang

- **Kriterien der Nachwuchs-Zertifizierung mit Fristen und Zuständigen:** eigenes Modul, liest später die festgeschriebenen Nachweise.
- **Eiszeiten vergeben und tauschen:** gehört zu Hallen und Eiszeiten.
- **Trainingsumfang je Spieler:** wäre Leistungsüberwachung einzelner Kinder mit eigenem Zweck; die Belastung hat dafür ein Modul mit Einwilligung.
- **Inhalte bewerten (Technik, Taktik) und Athletikprogramme:** brauchen Merkmale an Übungen, eigener Plan.
- **Wochenziele für Spieler und Eltern sichtbar:** nach ersten Erfahrungen.
- **Direkte Übermittlung an den Verband:** keine Schnittstelle bekannt.

## 14. Entscheidungen

| # | Frage | Stand |
|---|---|---|
| D1 | Trainereinsatz mitplanen? | ja, als Teil D nach A bis C. Entscheidung des Koordinators (Claude) vom 01.01.2027, keine Freigabe von Nico; Nico kann sie ändern |
| E1 | Sommer als Phase, nicht als Art | technisch entschieden |
| E2 | Geplant, stattgefunden und belegt getrennt zeigen | technisch entschieden |
| E3 | Nachweis ohne Namen, unveränderlich, 24 Monate (12 bis 60 einstellbar) | technisch entschieden |
| E4 | Modul ab Werk aus | technisch entschieden, wie andere neue Module |
| E5 | Zwei PRs für A bis C, A zuerst | technisch entschieden, Abschnitt 3 |

Vor dem Einsatz als Nachweis prüft der Verein seine Vorgaben an den Unterlagen seines Verbands.

## 15. Umsetzung

| Schritt | Berührt | Hängt ab von |
|---|---|---|
| A Erfassen | packages/db, packages/shared, apps/api, apps/web | nichts; `parent` aus PR #421, sonst `requires` |
| B Soll und Ist | packages/db, packages/shared, apps/api, apps/web | A |
| C Nachweis | packages/db, apps/api, apps/web | B |
| D Trainereinsatz | packages/db, packages/shared, apps/api, apps/web | A; Mindestzahl an der Vorgabe und Namen im Nachweis: B und C |

Nacheinander bauen: Alle Teile ändern `schema.ts`, `messages/*.json` und das Löschkonzept. D kommt zuletzt.

## Implementation Tasks

Aufwand: Mensch / Claude Code `[estimated]`.

- [ ] **T1 (P1, ~2 Tage / ~45 min)** Teil A, Modul, Tabellen, Standardarten, `parts` beim Anlegen und Ändern, Vereinsdatei. Aus F2, F6, F13, F16, F19. Dateien: `packages/db`, `packages/shared`, `events.controller.ts`, `event-update.ts`. Prüfen: API-Tests, vorhandene Termin-Tests unverändert
- [ ] **T2 (P1, ~2 Tage / ~40 min)** Teil A, Formular, Terminseite, gesammelt zuordnen, CSV-Spalte. Aus F2, F17. Prüfen: E2E, auch 390 px
- [ ] **T3 (P1, ~2 Tage / ~45 min)** Teil B, `trainingVolume()` mit Falltabelle. Aus F1, F4, F5, F8 bis F10, F18, F19. Dateien: `packages/shared/src/training-volume.ts`. Prüfen: `pnpm --filter @openhockey/shared test`
- [ ] **T4 (P1, ~3 Tage / ~75 min)** Teil B, Vorgaben, Phasen, Zuordnung, Auswertung, Seiten. Aus F1, F3, F7, F11 bis F13. Prüfen: API-Tests, Messung mit dem Testverein
- [ ] **T5 (P1, ~2 Tage / ~45 min)** Teil C, Nachweis, Druck, CSV, Vorgaben aus Datei, Löschlauf, Datenschutzunterlagen. Aus F4, F14, F15. Prüfen: `docs-sync.test.ts`, E2E. Danach `/security-review`
- [ ] **T6 (P2, ~3 Tage / ~75 min)** Teil D, nach A bis C: kurzes `/plan-eng-review`, dann Modul, Zuordnung, Lizenzstufen, Hinweise, Namen im Nachweis, Löschlauf. Aus D1. Prüfen: API-Tests zu Rechten und Auskunft, `docs-sync.test.ts`, E2E. Danach `/security-review`

## Abgleich mit dem Bestand (Reality rows)

| Aussage | Beleg | Ergebnis |
|---|---|---|
| Nur drei Terminarten | `packages/db/src/schema.ts:16` | stimmt |
| Anwesenheit wird nach 730 Tagen gelöscht | `apps/api/src/retention.ts:30` | stimmt |
| Saisons dürfen sich nicht überschneiden | `packages/db/drizzle/0006_m4_vereinsbetrieb.sql:18` | stimmt |
| Nachrichten hängen an `changes` | `apps/api/src/event-update.ts:90` | stimmt |
| `training:plan` haben Trainerstab ohne Betreuer und Admin | `packages/shared/src/permissions.ts:289` | stimmt |
| `parent` im Modulkatalog | PR #421, nicht auf main | Ersatzweg `requires` vorhanden |
| Zählregeln decken die veröffentlichten Verbandsvorgaben zum Umfang ab | am 01.01.2027 an den Originaldokumenten abgeglichen, daraus F18 und F19 | stimmt nach Ergänzung; der Plan enthält keine dieser Zahlen |

REALITY: premise-table pass 7 Aussagen, unverified=0 packages/db/src/schema.ts:16
REALITY: already-done pass seit 01.01.2027 nichts zu Trainingsart oder Saisonplanung auf main packages/shared/src/modules.ts:84
REALITY: surface-check pass keine vorhandene Route mit diesen Namen apps/api/src/attendance.controller.ts:166
REALITY: binding-decisions pass Grundsätze zu Modulen, variablen Werten und neutralen Namen beachtet docs/Saisonplanung-Plan.md:6
REALITY: numbers pass Dateizahlen, Aufwand und Mengen als geschätzt gekennzeichnet docs/Saisonplanung-Plan.md:33
REALITY: deferred-asks pass jeder Punkt des Auftrags ist in Teil A bis C, Trainereinsatz als Teil D aufgenommen (D1) docs/Saisonplanung-Plan.md:6
REALITY: pr-count finding zwei PRs statt einem, begründet in Abschnitt 3 docs/Saisonplanung-Plan.md:33
REALITY: transaction-semantics pass Zuordnen und Festschreiben laufen in writeWithAudit apps/api/src/events.controller.ts:172

## Decision ledger

| ID | Wahl | Antwort | Stand |
|---|---|---|---|
| D0 | Saisonplanung parallel zu „Mitglieder“ planen | Nico, 01.01.2027: „ja“ | approved |
| D1 | Trainereinsatz als Teil D | keine Antwort von Nico; Koordinator (Claude), 01.01.2027: ja | vorläufig, von Nico änderbar |
| F1–F19, E1–E5 | technische Regeln | Vollmacht „selbst entscheiden, ob Rückfragen nötig sind“ (Nico, 14.12.2026) | approved |

## Zusammenfassung

- Scope Challenge: Umfang angenommen, Trainereinsatz als Teil D (D1, von Nico änderbar)
- Architektur: 11 Funde, Codequalität: 3, Tests: 4 Lücken geschlossen, Leistung: 1 Prüfpunkt beim Bau
- Fehlerfälle: 0 offene kritische Lücken
- TODOS.md: nicht vorhanden, nichts ergänzt
- Zweitprüfung: 12 Funde, alle eingearbeitet
- Parallel: keine Spuren, nacheinander
- Offene Entscheidungen: 0; D1 vom Koordinator getroffen, von Nico nicht bestätigt

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| CEO Review | `/plan-ceo-review` | Umfang | 0 | — | — |
| Outside Review | in `/plan-eng-review` | unabhängige zweite Sicht | 0 | nicht verfügbar | — |
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | CLEAR (PLAN, A bis C) | 19 Funde, alle eingearbeitet, 0 kritische Lücken |
| Design Review | `/plan-design-review` | Oberfläche | 0 | — | — |

**OUTSIDE COVERAGE:** Ein anderes KI-System war nicht verfügbar. Die Zweitprüfung lief mit demselben Modell (12 Funde).

**VERDICT:** Teil A bis C sind baureif. Teil D ist aufgenommen und braucht vor dem Bau ein kurzes `/plan-eng-review`. D1 hat der Koordinator entschieden, nicht Nico.

NO UNRESOLVED DECISIONS
