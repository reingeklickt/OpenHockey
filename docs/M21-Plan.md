# M21 Leistungsdiagnostik nach Altersklassen

Stand: 21.12.2026, Plan aus `/plan-eng-review`. Baut auf M16 (Leistungstests, `docs/M16-Plan.md`) und v0.9.0 Teil N (Grundtests Nachwuchs) auf.
Alle heutigen Funktionen bleiben erhalten; bestehende Richtwerte, Testtage und Messwerte gelten unverändert weiter.

## 1. Auftrag

1. Anforderungen (Sollwerte) unterscheiden sich je Altersklasse und müssen je Altersklasse erfasst werden können.
2. Leistungsdaten sollen mit Soll- und Istwerten ausgewertet werden.
3. Es fehlen Körper- und Vitalwerte (Gewicht ist da, es fehlen Körperfett, Muskelmasse, Puls, Blutdruck) und weitere
   leistungsdiagnostische Tests. Welche Werte erhoben werden, hängt von der Altersklasse ab; so sollen sie auch erhoben und dargestellt werden.

## 2. Was es schon gibt (main eaf5335)

| Bereich | Bestand | Lücke |
|---|---|---|
| Testkatalog | 18 Vorlagen (`test_*`, Gruppen Eis, Athletik, Ausdauer, Technik), eigene Tests | keine Kraft-, Sprung-, Gleichgewichts- und Beweglichkeitstests; keine Angabe, für welche Altersklasse ein Test gedacht ist |
| Richtwerte | `metric_targets`: je Test und Altersspanne **ein** Wert, Alter am Testtag, Urteil erreicht / nicht erreicht | nur ein Schwellwert (kein Mindest- und Zielwert); Alter in Jahren statt Altersklasse (U9, U11 …); keine Unterscheidung Feldspieler / Torhüter; keine Unterscheidung Damen / Herren; Editor nur über einen Knopf je Testzeile im Katalog erreichbar, keine Übersicht |
| Körpermaße | Größe und Gewicht als Verlauf (`body_*`), Vereinsschalter, Standard aus | keine weiteren Werte |
| Puls | Ruhepuls nur als Wellness-Wert aus dem Fitness-Datei-Import | kein Wert am Testtag |
| Auswertung | Verlauf im Profil (uPlot), Teamvergleich (letzter Wert oder Veränderung, Mittel, Spannweite), Pille „erreicht“ | keine Soll-Ist-Übersicht (wie viele erreichen das Ziel, Abstand zum Ziel), keine Linie für Ziel im Diagramm, kein Vergleich innerhalb der Altersklasse über Teams hinweg |

Frühere Entscheidung (Nico 19.12., M16 D2): Verein trägt Richtwerte selbst ein, keine mitgelieferten Normwerte, kein Geschlecht.
Der neue Auftrag berührt das (Geschlecht, mitgelieferte Werte). Beides liegt Nico als Entscheidung vor (D1, D4).

## 3. Recherche (Kurzfassung, eigene Worte)

- **Verband (öffentliche Seiten):** Leistungsdiagnostik zweimal im Jahr (vor dem Sommertraining und zum Saisonstart), Bereiche Kraft,
  Ausdauer, Schnelligkeit, Gewandtheit, Reaktion. Grundtests im Nachwuchs wie in Teil N. Keine Sollwerte veröffentlicht.
- **Öffentliche Diagnostik-Broschüre für Eishockey (Unfallversicherungsträger):** Körpermaße (Größe stehend und sitzend, Gewicht, BMI,
  Körperfett), Ruhepuls an mehreren Morgen, Ausdauer-, Sprung-, Kraft- (Wiederholungsmaximum), Rumpf-, Gleichgewichts- und
  Beweglichkeitstests. Orientierungswerte meist als **Stufen** und als **Mindest- und Zielwert**, viele getrennt nach Geschlecht.
  Im Wachstum monatlich Größe messen; starkes Wachstum ist ein Grund, die Belastung zu senken.
- **Vorbild (Auswertung nur in den Projektdateien):** Vergleich mit dem Mittel der Altersklasse (Mittel, Median, Kleinst-, Größtwert),
  Perzentile, eigene Stufen je Test, biologisches Alter als Angabe am Testtag.

Übernommen werden nur allgemeine Muster. Keine Texte, Bilder, Testnamen oder Zahlen aus diesen Quellen ins Repo.

## 4. Lösung

### 4.1 Richtwerte mit Mindest- und Zielwert (Teil A)

- `metric_targets` bekommt `min_value` (nullable) neben `value` (= Zielwert, bleibt Pflicht). Urteil in drei Stufen:
  `reached` (Ziel erreicht), `on_track` (Mindestwert erreicht, Ziel noch nicht), `missed` (unter Mindestwert, oder ohne Mindestwert unter Ziel).
  Alte Richtwerte haben keinen Mindestwert und urteilen wie heute. `targetVerdict` in `packages/shared/src/tests.ts` erweitert, Tests dazu.
- Optional je Richtwert: `position` (`all` | `skater` | `goalie`, Standard `all`) und `area_id` (Bereich, z. B. Damen; siehe D1).
  Eindeutig: Altersspannen überschneiden sich nicht **innerhalb derselben Position und desselben Bereichs**. Auswahl: genauester
  Treffer zuerst (Bereich + Position, dann Bereich, dann Position, dann allgemein).

### 4.2 Altersklassen statt nur Alter (Teil A)

- Vereinseinstellung `test_age_basis`: `class` (Jahrgang, Standard) oder `day` (Alter am Testtag, heutiges Verhalten).
  „Jahrgang“ heißt: Alter, das der Spieler im Kalenderjahr des Saisonbeginns erreicht. So landen alle eines Jahrgangs in derselben Spanne,
  wie bei der Teameinteilung.
- Der Richtwert-Editor bietet ein Raster mit den üblichen Altersklassen als Zeilen (U9, U11, U13, U15, U17, U20, Erwachsene) und
  füllt Spanne und Bezeichnung vor. Der Verein kann das Raster ändern (`club_settings.age_classes`, Liste aus Name, von, bis).
- Vorhandene Richtwerte bleiben Altersspannen; nur die Berechnung des Alters folgt der Einstellung.

### 4.3 Neue Seite „Richtwerte“ (Teil A)

- Eigener Reiter neben „Testtage“ und „Katalog“: Tabelle Test × Altersklasse, Zelle zeigt „Mindest / Ziel“. Klick öffnet den Editor
  dieses Tests. Ersetzt nicht den Knopf im Katalog, aber macht die Richtwerte auffindbar. Rechte wie heute (`metric:manage`).
- Gestaltung nach DESIGN.md, Abstimmung mit dem Thread, der die Oberfläche gerade insgesamt prüft.

### 4.4 Körper- und Vitalwerte (Teil B)

Neue Vorlagen in Kategorie `body` (Größe, Gewicht bleiben, Schalter wie heute) und neue Kategorie `vital`:

| Schlüssel | Wert | Einheit | Kategorie |
|---|---|---|---|
| `body_sitting_height` | Sitzhöhe | cm | body |
| `vital_body_fat` | Körperfettanteil | % | vital |
| `vital_muscle_mass` | Muskelmasse | kg | vital |
| `vital_resting_hr` | Ruhepuls (am Testtag gemessen) | 1/min | vital |
| `vital_bp_sys` / `vital_bp_dia` | Blutdruck oben / unten (zwei Felder, nur zusammen) | mmHg | vital |
| `vital_max_hr` | Höchster Puls im Ausdauertest | 1/min | vital |

- Kategorie `vital` ist eigenes Modul „Körper- und Vitalwerte“, Standard aus, Hinweis beim Einschalten (wie Gesundheit).
- **Gesundheitsdaten:** Körperfett, Muskelmasse, Puls und Blutdruck lassen auf den Gesundheitszustand schließen (Art. 9 DSGVO).
  Speichern nur mit Einwilligung je Spieler (`consents.purpose = 'vital'`, vorhandene Logik aus `sensitive-consent.ts`, Eltern für
  Minderjährige, wie bei Gesundheit ohne Vereinsschalter). Widerruf löscht alle `vital`-Werte des Spielers. Server prüft bei jedem Schreiben.
  Abgestimmt mit PR #175: eigener Zweck, nicht Teil der Gesundheits-Einwilligung, damit die Praxis-Logik dort unberührt bleibt.
- Sehen: der Spieler selbst, verknüpfte Eltern und wer im Team `test:manage` hat. Nie andere Spieler, auch nicht mit Schalter „ganzes Team“.
  Lesezugriffe des Trainerstabs sowie Eintragen und Löschen ins Protokoll (eigene Tabelle `vital_access_log`, ohne Werte, 12 Monate).
  Nur mit Teambezug: ein Admin ohne Trainerstab- oder Gruppenrolle im Team sieht nichts (wie Wellness).
- Löschfrist: zwei Jahre nach der Messung (Entwicklung über zwei Saisons), ohne laufende Einwilligung sofort; Anonymisieren und Widerruf löschen.
- BMI (gebaut): nur Anzeige aus letzter Größe und letztem Gewicht, erst ab 18 (ohne Altersperzentile sagt er bei Jugendlichen nichts), nicht gespeichert.
- Altersgrenze (D3): Vitalwerte erst ab 14 Jahren am Messtag; Server lehnt jüngere ab.

### 4.5 Weitere Tests (Teil B)

Neue Vorlagen, eigene Beschreibungen, neutrale Namen:

| Schlüssel | Test | Einheit | besser |
|---|---|---|---|
| `test_jump_cmj` | Sprung aus dem Stand mit Ausholbewegung (Höhe) | cm | höher |
| `test_jump_sj` | Sprung aus der Hocke ohne Ausholen (Höhe) | cm | höher |
| `test_intermittent_run` | Intervall-Laufstrecke mit Erholungspausen (Stufentest) | m | höher |
| `test_squat_3rm` / `test_bench_3rm` / `test_deadlift_3rm` | Kniebeuge / Bankdrücken / Kreuzheben, 3 Wiederholungen | kg | höher |
| `test_core_chain` | Rumpfstütz im Wechsel (Haltezeit) | s | höher |
| `test_balance_y` | Gleichgewicht auf einem Bein, Reichweite in drei Richtungen (in % der Beinlänge) | % | höher |
| `test_ankle_wall` | Knie-zur-Wand-Abstand (Sprunggelenk) | cm | höher |
| `test_hop_single` | Weitsprung einbeinig | cm | höher |

### 4.6 Testprogramme je Altersklasse (Teil B)

- Neue Tabelle `test_programs` (Verein, Name, Altersklasse von/bis, Reihenfolge) und `test_program_metrics`.
  Beim Anlegen eines Testtags schlägt OpenHockey das Programm passend zur Altersklasse des Teams vor und wählt dessen Tests vor
  (heutige freie Auswahl bleibt).
- Mitgelieferte Programme als Vorschlag (änderbar): Kinder bis U11 (Sprints, Standweitsprung, Unterarmstütz, Technik), U13 (zusätzlich
  Pendellauf 300 m, Klimmzüge, Liegestütze im Takt), U15–U17 (zusätzlich Sprünge, Gleichgewicht, Sitzhöhe), ab U20 (zusätzlich
  Kraft mit Gewicht, Vitalwerte). Kraft mit Zusatzgewicht erst ab U17 vorgeschlagen.
- Darstellung je Altersklasse: Profil und Teamvergleich zeigen zuerst die Tests des Programms der Altersklasse, die übrigen eingeklappt.
- Gebaut (Teil B): fünf Vorschläge „Grundlagen Kinder“ (4–10), „Grundlagen U13“, „Aufbau U15“, „Aufbau U17“ (ab hier Kniebeuge und Bankdrücken mit 3 Wiederholungen), „Leistung ab U20“ (Kreuzheben). Sitzhöhe und Vitalwerte sind keine Tests und stehen daher nicht im Programm. Vorschlag beim neuen Testtag: das Programm mit den meisten heutigen Spielern im Altersbereich, bei Gleichstand das engere. Hat ein Verein keine Programme (auch nach Löschen aller), kommen die Vorschläge wieder. Die eingeklappte Darstellung in Profil und Teamvergleich folgt mit Teil C.

### 4.7 Soll-Ist-Auswertung (Teil C)

- **Teamvergleich:** jede Zelle mit Stufe (Ziel, Mindest, darunter) als Text und Farbe (nie nur Farbe), neue Zeile „Ziel erreicht: 9 von 14“,
  Abstand zum Ziel in Prozent (Richtung nach „besser ist“). Richtwert-Urteile weiter nur für Trainerstab und eigene Werte.
- **Neue Ansicht „Soll-Ist“ je Team:** je Test Anteil Ziel / Mindest / darunter, Teammittel gegen Ziel, Median, Spannweite, Entwicklung
  über die letzten Testtage. Export als CSV.
- **Profil:** Verlauf mit Ziel- und Mindestlinie im vorhandenen Diagramm (uPlot), Tabelle „aktuell / Ziel / Abstand“.
- **Altersklasse im Verein:** für `metric:manage` (Leistungsdiagnostik des Vereins): Median und Perzentile je Test und Altersklasse über
  alle Teams, Spieler-Rang innerhalb der Altersklasse. Nur wenn mindestens 5 Spieler Werte haben, sonst Hinweis. Vitalwerte nicht darin.
- Statistik mit `simple-statistics` (ISC, AGPL-kompatibel) für Median und Perzentile.
- Gebaut (Teil C): Seite „Soll-Ist“ je Team (Stand je Test, Entwicklung über die letzten vier Testtage, CSV mit Audit-Eintrag `tests:export`), Zeile „Ziel erreicht“ im Teamvergleich, „Verteilung im Verein“ auf der Seite Richtwerte (letzter Wert je Spieler aus zwölf Monaten, Median, mittlere Hälfte, mittlere 80 %). Noch offen aus 4.6/4.7: Rang des Spielers in der Altersklasse und das Einklappen der Tests außerhalb des Programms in Profil und Teamvergleich.

## 5. Datenmodell (Migration 0043 ff., nach PR #175 mit 0042)

```
metric_targets   + min_value numeric NULL, + position text NOT NULL DEFAULT 'all' CHECK (all|skater|goalie), + area_id uuid NULL FK areas
club_settings    + test_age_basis text NOT NULL DEFAULT 'class', + age_classes jsonb NULL (NULL = Standardraster)
modules          + vital (Standard aus)
metric_categories + vital   (METRIC_CATEGORIES, SENSITIVE_METRIC_CATEGORIES, RESERVED_METRIC_PREFIX um vital_ erweitert)
test_programs, test_program_metrics (neu)
vital_access_log (neu: Verein, Spieler, wer, view|add|remove, Zeitpunkt)
```

Migration bricht ab, wenn ein Verein schon eigene Schlüssel mit `vital_` hat (wie 0031). `test_age_basis` für vorhandene Vereine `class`
(es gibt nur Testdaten); im CHANGELOG nennen.

## 6. Tests

- Shared: `targetVerdict` drei Stufen, Auswahl genauester Richtwert, Überschneidung je Position/Bereich, Jahrgangsalter mit Saisonbeginn, BMI.
- API: Richtwerte speichern mit Mindest > Ziel bei „höher besser“ abgelehnt; Vitalwert ohne Einwilligung 403; Widerruf löscht;
  andere Spieler sehen nie Vitalwerte; Altersklassen-Auswertung unter 5 Spielern ohne Zahlen; Testprogramm-Vorschlag passend zum Team.
- E2E: Richtwerte-Raster ausfüllen, Testtag mit Programm anlegen, Soll-Ist-Ansicht zeigt „Ziel erreicht“.
- i18n: alle neuen Texte in `de.json` und `en.json`.

## 7. Reihenfolge

Ein PR je Teil, nacheinander: **A** Richtwerte (4.1–4.3) → **B** Werte und Programme (4.4–4.6) → **C** Soll-Ist (4.7) → `/qa`, Doku
(Datenschutzhinweise, Verarbeitungsverzeichnis, Löschkonzept, Prüfliste Vitalwerte), `/gstack-ship`.

## 8. Entscheidungen

- **D1 Damen und Herren:** ENTSCHIEDEN (Nico 21.12. 17:33 UTC): Richtwerte optional je Bereich (z. B. Damen), kein Geschlechtsfeld im Profil.
- **D2 Altersbezug:** technisch entschieden: Jahrgang (Altersklasse) als Standard, Alter am Testtag als Vereinseinstellung.
- **D3 Vitalwerte bei Kindern:** ENTSCHIEDEN (Nico 21.12. 17:34 UTC): ab 14 Jahren, nur mit Einwilligung (bis 18 durch die Eltern); unter 14 nur Größe, Sitzhöhe, Gewicht.
- **D4 Mitgelieferte Sollwerte:** ENTSCHIEDEN (Nico 21.12. 17:34 UTC): keine Zahlen mitliefern, der Verein trägt selbst ein; leeres Raster je Altersklasse.

## 9. Nicht im Umfang

Laktat- und Spiroergometrie-Werte, Reifestatus-Schätzung aus Sitzhöhe (später, braucht geprüfte Formel), Anbindung von Messgeräten,
mitgelieferte Normwerte (D4).
