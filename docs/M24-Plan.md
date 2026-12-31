# M24 Spielerkarriere und Karrieredatei

Stand: 31.12.2026, Plan aus `/plan-eng-review` gegen main 7cff437. **Gebaut: T0, Teil A** (PR #400), **Teil B** (PR #402) **und Teil C** (PR #405). Baut auf Spielerprofil (M10), Statistik (M15), Leistungstests (M16),
Datenauskunft (M4) und Vereinswechsel (Datenimport) auf.

## 1. Auftrag

Nico (31.12.): Was passiert mit der Spielerkarriere, wenn ein Spieler beitritt, den Verein wechselt oder ganz aufhört? Bisherige Erfolge und
Leistungsdaten müssen sich importieren und exportieren lassen, über eine dokumentierte Schnittstelle.

Entschieden (Nico, 31.12., Karte): **Karrieredatei über die Familie.** Die Familie oder der Spieler lädt die Datei herunter und gibt sie selbst
weiter. Der neue Verein bekommt nichts ohne ihr Zutun, und die Vereine brauchen keine Verbindung zueinander.

| Fall | Ergebnis nach M24 |
|---|---|
| Beitritt | Familie liest die Karrieredatei unter „Mein Konto“ ein, oder der Verein tut es für sie. Ohne Datei: Stationen und Erfolge von Hand. |
| Wechsel | Familie lädt die Datei herunter. Sie enthält auch, was aus früheren Vereinen eingelesen wurde. |
| Aufhören | Familie wird vor dem Anonymisieren an den Download erinnert. |
| Rückkehr | Wurde der Spieler inzwischen anonymisiert, bringt die eigene Datei seine Karriere zurück. |

## 2. Was es schon gibt

| Bereich | Bestand | Lücke |
|---|---|---|
| Auskunft | `playerExport` in `privacy.controller.ts`, JSON je Spieler | Rohdaten für Art. 15 DSGVO, Aufbau unbeschrieben und ohne Version, kein Einlesen |
| Statistik je Saison | `playerStats` in `stats.controller.ts:157`, gerechnet mit `computeStats` | steckt in der Route samt Rechteprüfung, nicht wiederverwendbar |
| Testwerte | `measurements` mit Testtag und Versuch, Vorlage mit festen Schlüsseln (`test_sprint_30`) | Import nur für Spieler, die an dem Tag im eigenen Team waren (`data-import/kinds.ts`, `tests`) |
| Vereinswechsel | `player_club_transfers` (Zugang, Abgang, Datum) | nur Nachweis, ohne Team, Saison und Werte |
| Datei mit Version und Prüfung | `club-file.ts`, Testpakete (`format`, `version`, Zod, Vorschau mit `apply`) | Muster wird übernommen |
| Ehemalige | `former.ts`, Frist je Verein, „Fällige anonymisieren“ | niemand erinnert die Familie, danach sind die Testwerte weg |
| Erfolge | nichts | fehlt ganz |

Die Auskunft bleibt, wie sie ist: Sie muss vollständig sein und ändert sich mit jeder Tabelle. Die Karrieredatei ist klein und stabil. Beides in einem
Format würde entweder die Auskunft kürzen oder Gesundheitsdaten zum neuen Verein tragen.

## 3. Die Karrieredatei

Format `openhockey-karriere`, Version 1, JSON. Ein Abschnitt je Verein:

```json
{
  "format": "openhockey-karriere",
  "version": 1,
  "exportedAt": "2027-06-30T10:00:00Z",
  "player": { "firstName": "Mia", "lastName": "Beispiel", "birthDate": "2013-03-14" },
  "sections": [
    {
      "id": "6f1c…", "club": "EC Beispiel", "updatedAt": "2027-06-30T10:00:00Z",
      "stations": [{ "team": "U15", "season": "2026/27", "from": "2026-08-01", "to": "2027-06-30", "position": "defense" }],
      "metrics": { "goals": { "name": "Tore", "unit": null, "standard": true },
                   "test_sprint_30": { "name": "Sprint 30 m", "unit": "s", "better": "lower", "pick": "best", "decimals": 2, "standard": true } },
      "seasonStats": [{ "team": "U15", "season": "2026/27", "values": { "goals": 7 } }],
      "tests": [{ "metric": "test_sprint_30", "heldOn": "2026-08-25", "attempts": [5.21, 5.18] }],
      "honours": [{ "title": "Meister Landesliga", "season": "2026/27", "team": "U15", "enteredBy": "club" }]
    }
  ]
}
```

- **Selbsterklärend:** Jeder Wert verweist auf `metrics` mit Name und Einheit. Eigene Werte eines Vereins sind so lesbar, auch wenn der neue
  Verein sie nicht kennt. `standard: true` heißt: Schlüssel aus der OpenHockey-Vorlage, überall gleich gemeint.
- **Zählregel:** Bei Tests sagt `pick`, ob der beste, der letzte oder der Durchschnitt zählt; sonst stünde im neuen Verein ein falsches Ergebnis.
- **Herkunft:** Von Hand Eingetragenes trägt `enteredBy` (`family` oder `club`), Stationen bei anderen Vereinen dazu `club`.
- **Leere Werte** (z. B. Quote ohne Schuss) fehlen in der Datei. Ein geplantes Ende in der Zukunft fehlt ebenfalls, die Station gilt als laufend.
- **`updatedAt`** ist der Zeitpunkt der Ausfuhr.
- **Kette:** Die Ausfuhr enthält den eigenen Abschnitt und alle eingelesenen, unverändert. Beim dritten Verein ist die ganze Karriere noch da.
- **Beschreibung:** `docs/Karrieredatei.md` mit Regeln und Beispiel, dazu `docs/karrieredatei.schema.json`. Das JSON-Schema erzeugt Zod 4 selbst
  (`z.toJSONSchema`); ein Test vergleicht Datei und Code. Andere Programme können die Datei damit lesen und schreiben.
- **Versionen:** Neue freiwillige Felder ändern die Version nicht, unbekannte Felder werden beim Einlesen verworfen. Eine neue Version gibt es nur, wenn sich
  die Bedeutung ändert; alte Versionen bleiben lesbar.
- **Nicht enthalten:** Gesundheit, Spielfähigkeit, Wellness, Belastung, Fitness- und Vitalwerte, Körpermaße, Einschätzungen, Videos, Anwesenheit,
  Zusagen, Namen anderer Personen, Gegner und Namen von Testtagen (Freitext).
- **Offener Standard:** Einen fertigen für Spielerakten zwischen Vereinen haben wir nicht gefunden. IPTC Sport Schema (Code MIT) beschreibt Ergebnisse und
  Statistiken als RDF, gelesen nur in der Kurzfassung. Ein zusätzlicher Export dorthin ist später möglich, weil Vereine, Saisons und Werte getrennt stehen.

## 4. Umfang

| Teil | Inhalt | Dateien `[estimated]` |
|---|---|---|
| A Karriere und Ausfuhr | Tabellen, Stationen und Erfolge von Hand, Karte „Karriere“ im Profil, Karrieredatei herunterladen, Beschreibung | 22 |
| B Einlesen | Prüfung, Vorschau, Übernahme, Entfernen | 12 |
| C Erinnerung | Mail an die Familie vor dem Anonymisieren, Hinweis in den Stammdaten | 10 |

T0 (F8) und Teil A liegen zusammen mit diesem Plan in PR #400, B und C bekommen je einen eigenen PR. **Kleinere Anordnung geprüft:** Teil A ohne eigene Tabellen (nur Export) wäre kleiner, ließe aber Erfolge weg, also die Hälfte des
Auftrags. C spart nichts, wenn es in B steckt, und lässt sich einzeln ausliefern.

## 5. Aufbau

```
 Verein A                                          Verein B
 teams, seasons, team_memberships ─┐
 computeStats (fertige Spiele) ────┤               Familie oder player:manage
 measurements (Kategorie test) ────┼─▶ careerOf() ─▶ Datei ─▶ parseCareer() ─▶ Vorschau
 career_entries (Erfolge, von Hand)┤   (career.ts)          (shared/career.ts)    │ apply
 career_sections (frühere Vereine) ┘                                              ▼
              ▲                                                            career_sections
              └──────────────── beim nächsten Wechsel wieder dabei ◀──────────────┘
```

- `packages/shared/src/career.ts`: Zod-Schema, Grenzen, `parseCareer`. Einziger Ort, der das Format kennt.
- `apps/api/src/career.ts`: `careerOf(tx, player)` baut die Datei, `importCareer(tx, player, file)` übernimmt sie.
- `apps/api/src/player-season-stats.ts`: Rechenteil aus `stats.controller.ts` herausgelöst, ohne Rechteprüfung. Route und Ausfuhr rufen denselben auf.

**Zweite Form geprüft (design-twice): eingelesene Werte als normale Zeilen** in `measurements`, `test_days`, `games` und `teams`.

| | Eigener Abschnitt (gewählt) | Normale Zeilen |
|---|---|---|
| Teamstatistik, Richtwerte, Berichte | unberührt | jede Abfrage müsste fremde Zeilen ausschließen, eine vergessene verfälscht Zahlen |
| Vergleich mit eigenen Werten | über Schlüssel und Einheit möglich, später | sofort |
| Entfernen | eine Zeile | über viele Tabellen |
| Fremde Teams und Saisons | nur als Text | bräuchten Schein-Teams |

## 6. Datenmodell

Teil A bringt Migration 0061.

`career_sections` (kommt mit Teil B): `id`, `club_id`, `player_id`, `section_id` (Text, aus der Datei), `club_name`, `content` (jsonb, geprüfter Abschnitt), `updated_on_source`,
`imported_by`, `imported_at`. Eindeutig `(player_id, section_id)`. JSON passt hier: Ein Abschnitt wird immer als Ganzes geschrieben, gezeigt und
weitergegeben, nie nach einem einzelnen Wert gefiltert. Soll das später anders werden, stehen Schlüssel, Einheit und Datum schon einzeln darin.

`career_entries`: `id`, `player_id`, `kind` (`station` | `honour`), `title` (Pflicht bei Erfolgen), `club_name` (Pflicht bei Stationen; leer = dieser
Verein), `team`, `season` (Text, z. B. „2024/25“), `entered_by` (`family` | `club`), `created_by`, `created_at`. CHECK je `kind`.

`career_entries` hängt nur am Spieler, der seinen Verein kennt; `career_sections` bekommt den zusammengesetzten Fremdschlüssel `(player_id, club_id)`. `players.career_reminded_at` und `club_settings.former_review_set_at` (seit wann die Frist so gilt, Regel 13; beide Teil C).

Kennung des eigenen Abschnitts ist die Spieler-ID. Sie ist zufällig und bleibt gleich: Eine neuere Datei desselben Vereins ersetzt die ältere.

Von Hand eingetragene Stationen anderer Vereine wandern in den eigenen Abschnitt mit den Feldern `club` und `enteredBy`.

Entfernt wird immer über die Zeilen-ID (`career_sections.id`), nie über `section_id`: Die steht in der Datei und ist nach erneutem Einlesen dieselbe. Eine alte
Löschliste würde sonst bei jeder Wiederherstellung den neuen, gewollten Abschnitt mitlöschen.

## 7. Regeln

1. **Ausfuhr:** `privacy:export` wie bei der Auskunft, also Familie, Spieler und Admin (für Familien ohne Konto). Jede Ausfuhr steht im Audit-Log.
2. **Einlesen und Entfernen:** wer für den Spieler handelt (`actsForPlayer`) oder `player:manage` hat. Der Trainerstab allein nicht.
3. **Erst Vorschau, dann übernehmen.** Übernommen wird ganz oder gar nicht.
4. **Falsche Datei:** Weicht das Geburtsdatum ab, wird abgelehnt; mit `player:manage` lässt es sich ausdrücklich bestätigen (Tippfehler im alten Verein, mit
   Protokoll). Weicht der Vorname ab, ist eine eigene Bestätigung nötig (Zwillinge haben dasselbe Geburtsdatum), beim Nachnamen genügt ein Hinweis.
5. **Eigener Abschnitt:** Trägt ein Abschnitt die ID dieses Spielers in diesem Verein, wird er übersprungen; die Originale sind hier.
6. **Älter als vorhanden:** Der Abschnitt bleibt, wie er ist, die Vorschau sagt es. Gleich alt: nichts zu tun. Bei einem neueren
   zeigt sie vorher und nachher und warnt, wenn Ergebnisse wegfallen.
7. **Nicht bestätigt:** Die Datei ist eine Textdatei und lässt sich ändern. Alles Eingelesene trägt „Angaben aus der Karrieredatei, nicht geprüft“
   und zählt nie in Teamstatistik, Richtwerte oder Nominierung. Einträge der Familie von Hand sind genauso gekennzeichnet.
8. **Wer sieht was:** Stationen und Erfolge sieht, wer das Profil sieht, wie heute die Vereinswechsel. Statistik und Testwerte früherer Vereine sehen nur
   die Familie und der Trainerstab eines aktuellen Teams (`stats:view` bzw. `test:view`). Andere Familien sehen schon heute das Profil nicht (404), das bleibt so.
9. **Bearbeiten:** Eingelesenes lässt sich nur ganz entfernen, nicht ändern. Einträge von Hand pflegen dieselben Personen wie in Regel 2 (Aktion `career:edit`): eintragen und
   entfernen, ein Fehler wird entfernt und neu eingetragen.
10. **Ausfuhr geprüft:** Jede Datei läuft vor dem Herunterladen durch `parseCareer`, damit kein Verein etwas ausgibt, was der nächste ablehnt. Ist sie zu groß,
   kommt eine Meldung statt einer gekürzten Datei.
11. **Ausgeschaltete Module** (Spiele, Tests): Die Ausfuhr enthält die Daten trotzdem, sie gehören dem Spieler. Angezeigt werden sie nicht.

**Erinnerung (Teil C)**

12. Knopf „Familie erinnern“ bei Ehemaligen in den Stammdaten. Post bekommt nur, wer die Datei auch laden darf (`actsForPlayer`). Automatisch einmal, 30 Tage vor „Löschung fällig“, wenn der Verein eine Frist gesetzt hat.
13. Schaltet ein Verein die Frist erst ein, bekommen Spieler, die schon fällig sind oder in den nächsten 30 Tagen fällig werden, keine Mail von selbst. Sonst bekämen
   auf einen Schlag viele Ehemalige Post. Das gilt auch, wenn der Verein die Frist ändert. Vom Verein von Hand erinnert: Liegt das höchstens 14 Tage vor
   dem Termin, entfällt die Mail von selbst; eine ältere Erinnerung ersetzt sie nicht. Von Hand geht höchstens eine Mail in 24 Stunden.
14. Vor dem Anonymisieren steht, wer nicht oder erst vor weniger als 14 Tagen erinnert wurde. Das ist ein Hinweis, keine Sperre: Ein Löschantrag muss sofort gehen.
15. Eine Rückkehr ins Team macht die alte Erinnerung ungültig (`career_reminded_at` vor dem letzten Austritt zählt nicht).
16. Kann niemand die Datei selbst laden (kein Konto, oder Eltern ohne Zugriff ab der Altersgrenze), sagt die Seite das und bietet dem Admin den Download zum Übergeben an.
17. „Aus dem Verein entfernen“ nimmt Eltern den Zugang zu den Daten des Kindes. Der Dialog weist vorher auf die Karrieredatei hin.

## 8. API und Oberfläche

- `GET /players/:id/career`: Karte im Profil, nach Regel 8 gefiltert; `player:view` oder `actsForPlayer`.
- `GET /players/:id/career/file`: Karrieredatei.
- `POST /players/:id/career/import` mit `file` und `apply` (`false` = nur Vorschau), höchstens 20 Aufrufe je Konto in 15 Minuten.
- `DELETE /players/:id/career/sections/:id`; `POST/DELETE /players/:id/career/entries[/:entryId]`.
- `POST /players/:id/career/remind` (Teil C, `privacy:erase`).
- Spielerprofil: Karte „Karriere“, je Verein ein Block mit Saisons; Statistik und Tests zum Aufklappen. Leer und ohne Recht zum Pflegen: keine Karte.
- „Mein Konto“ → „Meine Daten“: „Karrieredatei herunterladen“ und „Karrieredatei einlesen“ je Kind, daneben ein Satz zum Unterschied zur Auskunft.
- Texte in `de.json` und `en.json`, Gestaltung nach DESIGN.md.

## 9. Sicherheit und Datenschutz

- **Grenzen:** Datei bis 1 MB (Pfad bekommt den vorhandenen 2-MB-Parser, Standard sind 100 KB), 20 Abschnitte, je Abschnitt 200 Stationen, 100 Saisons, 300 Werte,
  2.000 Testergebnisse mit je 10 Versuchen, 100 Erfolge. Texte höchstens 120 Zeichen, Zahlen endlich, Daten ab dem Geburtsdatum bis heute (ein Tag Spielraum für Zeitzonen).
- **Schlüssel** in `metrics` und `values` nur `[a-z0-9_]`, bis 60 Zeichen; `__proto__` und Ähnliches fallen dadurch heraus. Ein Wert ohne Eintrag in `metrics` wird abgelehnt.
- Texte erscheinen nur als Text, nie als HTML oder Link.
- **Übertragbarkeit:** Art. 20 DSGVO verlangt ein strukturiertes, gängiges, maschinenlesbares Format. JSON mit Beschreibung erfüllt das. Ob
  vom Trainerstab erfasste Testwerte rechtlich darunter fallen, ist offen; wir geben sie freiwillig mit.
- **Zweck beim neuen Verein:** Die Familie liest selbst ein. Liest der Verein für sie ein, bestätigt er im Dialog, dass die Familie das wünscht.
- **Löschen:** Anonymisieren löscht beide Tabellen. Die Auskunft enthält beide. Entfernte Abschnitte und Einträge stehen als `career:edit` im Audit-Log und in der
  Löschliste von `restore.sh` (`scripts/erasures-export.sql` und `apps/api/src/erasures-apply.ts` zusammen), damit eine Wiederherstellung sie nicht zurückbringt.
- **Frist:** solange der Spieler im Verein geführt wird, wie Testwerte.
- Testverein-Datei: `career_entries` ja, `career_sections` ja (erfunden). Unterlagen: Verarbeitungsverzeichnis, Löschkonzept, Datenschutzhinweise.

## 10. Funde der Prüfung

- F1 `[CRITICAL] (9/10)` `data-import/kinds.ts`, `tests`: „gehört am … nicht zu …“. Frühere Testwerte lassen sich heute nicht aufnehmen, und den Test zu lockern würde fremde Werte in
  eigene Testtage mischen. Lösung: eigener Abschnitt.
- F2 `[CRITICAL] (9/10)` `privacy.controller.ts:203` `deleteTestAndBodyMeasurements(tx, playerId)`: Nach dem Anonymisieren sind die Testwerte endgültig weg, ohne dass die Familie es
  vorher erfährt. Lösung: Teil C.
- F3 `[CRITICAL] (8/10)` Die Datei kommt aus fremder Hand und lässt sich ändern. Lösung: Regel 7, Grenzen aus Abschnitt 9. Eine Signatur bräuchte eine Stelle, die Schlüssel aller Vereine
  kennt; das widerspricht „gehört dem Verein“.
- F4 `[INFORMATIONAL] (9/10)` `stats.controller.ts:157-190` rechnet je Team über alle Spiele, verschränkt mit der Rechteprüfung. Lösung: `player-season-stats.ts`, zwei Aufrufer. Vorhandene Tests
  der Route bleiben unverändert grün.
- F5 `[INFORMATIONAL] (9/10)` `setup.ts:37` `express.json()` begrenzt auf 100 KB. Eine lange Karriere scheiterte mit 413. Lösung: Pfad an `bigJson`.
- F6 `[INFORMATIONAL] (8/10)` Eigene Werte zweier Vereine können denselben Schlüssel und verschiedene Bedeutung haben. Lösung: Name und Einheit in der Datei, `standard` trennt Vorlage und Eigenes.
- F7 `[INFORMATIONAL] (7/10)` Leistung: Die Ausfuhr rechnet jede Saison neu, bei 12 Saisons mit je 40 Spielen `[estimated]` zwölf Durchgänge. Für einen seltenen Download reicht das; die Karte im
  Profil rechnet nur frühere Vereine nicht neu und nutzt für den eigenen Verein die vorhandene Statistik-Karte.

**Zweite Prüfung (unabhängiger Durchgang, gleiches Modell):** zehn Funde, alle eingearbeitet.

- F8 `[CRITICAL] (9/10)` `permissions.ts`, `privacy:export`: `actor.children.find((c) => c.playerId === r.playerId)` nimmt die erste Verknüpfung, auch eine beendete. Eltern, die nach einer Rückkehr neu
  verknüpft wurden, können heute je nach Reihenfolge weder Auskunft laden noch einwilligen. Das ist ein bestehender Fehler. Lösung: irgendeine gültige Verknüpfung genügt, vor allem anderen (T0).
- F9 `[CRITICAL] (8/10)` Löschliste nach `section_id` hätte erneut Eingelesenes gelöscht. Lösung: Zeilen-ID (Abschnitt 6).
- F10 `[CRITICAL] (8/10)` Die Löschliste gehört schon in Teil A, sonst kommen gelöschte Einträge zwischen den PRs zurück. Lösung: T3.
- F11 `[CRITICAL] (8/10)` Eine Ausfuhr konnte die Grenzen des Einlesens verletzen. Lösung: Regel 10, Felder in Abschnitt 3.
- F12 `[INFORMATIONAL] (8/10)` Zählregel, Herkunft, Zwillinge, `updatedAt`, Empfänger der Erinnerung und die Sicht anderer Familien waren ungenau. Lösung: Abschnitt 3 und Regeln 4, 6, 7, 8, 12, 13, 16.

## 11. Tests

```
career.ts (shared)                                    ABLÄUFE
 ├ [GAP] gültige Datei, unbekannte Felder              Familie wechselt den Verein
 ├ [GAP] fremdes Format, neuere Version                 ├ [GAP] [→E2E] (browser) herunterladen, im zweiten Verein einlesen, Karte
 ├ [GAP] jede Grenze, NaN, __proto__, Datum             └ [GAP] dritter Verein: beide Abschnitte noch da
 └ [GAP] Wert ohne metrics                             Verein liest für die Familie ein
careerOf()                                              ├ [GAP] Trainer ohne player:manage → 403/404
 ├ [GAP] nur erlaubte Bereiche (keine Körpermaße, …)     └ [GAP] fremder Verein → 404
 ├ [GAP] Statistik = Route (gleicher Rechenkern)       Aufhören
 └ [GAP] ohne Spiele, ohne Tests, ohne Team             ├ [GAP] Erinnerung genau einmal, Rückkehr macht sie ungültig
importCareer()                                          ├ [GAP] überfällige bekommen keine automatische Mail
 ├ [GAP] neu, neuer, gleich, älter, eigener Abschnitt   ├ [GAP] Anonymisieren löscht, Auskunft enthält
 ├ [GAP] anderes Geburtsdatum, anderer Name             └ [GAP] Rückkehr nach Anonymisieren: eigene Datei wird eingelesen
 ├ [GAP] zweimal gleichzeitig                          Sichtbarkeit
 ├ [GAP] Vorschau schreibt nichts                       ├ [GAP] andere Familie → 404
                                                        ├ [GAP] nur `player:view`: Stationen ja, Werte nein
                                                        └ [GAP] beendete und neue Verknüpfung: Eltern dürfen
```

Dazu [GAP]: Ausfuhr an den Grenzen lässt sich wieder einlesen, leere Quoten fehlen, Zwilling braucht Bestätigung, entfernen, neu einlesen und wiederherstellen behält den neuen Abschnitt.

`metrics`-Schlüssel der Vorlage sind ab M24 Teil einer öffentlichen Beschreibung: Ein Test hält die Liste fest, damit niemand einen Schlüssel still umbenennt.
Neue Dateien: `packages/shared/src/career.test.ts`, `apps/api/src/m24.test.ts`, E2E `karriere.spec.ts`. **Regression (Pflicht):** Tests zu `players/:id/stats` vor und nach F4 unverändert grün.

## 12. Was schiefgehen kann

| Weg | Störung | Verhalten | Sichtbar |
|---|---|---|---|
| Einlesen | Auskunft statt Karrieredatei gewählt | abgelehnt | „Das ist die Datenauskunft. Bitte die Karrieredatei wählen.“ |
| Einlesen | Datei eines Geschwisters | Geburtsdatum passt nicht, abgelehnt; bei Zwillingen Bestätigung wegen Vorname | Meldung mit Namen aus der Datei |
| Einlesen | neuere Version des Formats | abgelehnt | „Diese Datei braucht eine neuere Version von OpenHockey.“ |
| Ausfuhr | Verein löscht vorher | Daten weg | Erinnerung und Hinweis vor dem Anonymisieren |
| Erinnerung | Mail kommt nicht an | Hinweis nennt nur „erinnert am“ | Admin kann Datei selbst übergeben |

## 13. Nicht im Umfang

- Direkte Übertragung zwischen Vereinen: später mit demselben Format möglich.
- Alte Werte in den Verlaufskurven der eigenen Tests zeigen: erst, wenn die Karte sich bewährt.
- Erfolge oder Karrieren vieler Spieler per CSV: eigener Bereich im Datenimport, falls ein Verein danach fragt.
- Passnummer in der Datei: folgt als freiwilliges Feld, wenn der Spielerpass (PR #399) auf main ist und ein Verein sie braucht.
- Karriere aus Verbands- oder Statistikdiensten holen: gehört zu den Anschlüssen (M23).
- Druckfassung oder öffentliches Profil.

## 14. Entscheidungen

| Nr. | Frage | Gewählt | Stand |
|---|---|---|---|
| D1 | Wie kommt die Karriere zum neuen Verein? | Karrieredatei über die Familie | entschieden, Nico 31.12. |
| D2 | Wer darf einlesen? | Familie selbst oder der Verein mit `player:manage` | Vorschlag, so gebaut in Teil B |
| D3 | Wer sieht Werte früherer Vereine? | Familie und Trainerstab des Teams | Vorschlag, so gebaut in Teil B: `stats:view` und `test:view` im aktuellen Team, also auch Kaderverantwortliche und Admins |

Neue Abhängigkeiten: keine.

## 15. Aufgaben

- [x] **T0 (P1)** Rechteprüfung bei mehreren Verknüpfungen desselben Elternteils, mit Test nachgestellt und behoben (F8)
- [x] **T1 (P1)** Teil A: `player-season-stats.ts` herauslösen, Tests der Route unverändert (F4)
- [x] **T2 (P1)** Teil A: Format in `shared/career.ts`, JSON-Schema, `docs/Karrieredatei.md`, Schlüssel-Test (F6)
- [x] **T3 (P1)** Teil A: Tabellen, Einträge von Hand, `careerOf`, Karte „Karriere“, Auskunft, Anonymisieren, Löschliste, Unterlagen (F10, F11)
- [x] **T4 (P1)** Teil B: Prüfung, Vorschau, Übernahme, Entfernen, Löschliste für Abschnitte, Parser-Grenze (F1, F3, F5, F9)
- [x] **T5 (P1)** Teil C: Erinnerung und Hinweise (F2)

Reihenfolge T0 bis T5, kein sinnvoller Parallelbau: Alle Teile berühren Profil, Texte und Datenschutz-Unterlagen.

## 16. Abgleich mit dem Bestand

```
REALITY: premise-table pass Es gibt keinen Weg, frühere Testwerte aufzunehmen, unverified=0 apps/api/src/data-import/kinds.ts:536
REALITY: already-done pass Kein Import der Auskunft und kein Bereich für Erfolge auf main apps/api/src/privacy.controller.ts:251
REALITY: surface-check finding Beendete Verknüpfung kann eine gültige verdecken packages/shared/src/permissions.ts:645
REALITY: binding-decisions pass Weitergabe nur über die Familie, D1 docs/M24-Plan.md:11
REALITY: numbers pass Mengen sind als geschätzt gekennzeichnet docs/M24-Plan.md:78
REALITY: deferred-asks pass Zurückgestelltes steht in Abschnitt 13 docs/M24-Plan.md:247
REALITY: pr-count pass Drei PRs: Plan, T0 und Teil A zusammen, dann B und C docs/M24-Plan.md:84
```

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | CLEAR (PLAN) | 7 Funde, alle eingearbeitet |
| Outside Voice | in `/plan-eng-review` | unabhängige zweite Sicht | 1 | ISSUES RESOLVED (PLAN) | 10 Funde, alle eingearbeitet |
| CEO Review | `/plan-ceo-review` | Umfang | 0 | — | — |
| Design Review | `/plan-design-review` | Oberfläche | 0 | — | — |

**OUTSIDE COVERAGE:** Nur ein eigener Durchgang mit demselben Modell; ein anderes KI-System war nicht verfügbar.

**VERDICT:** Alle Teile gebaut. D2 und D3 sind Vorschläge und bleiben änderbar.
