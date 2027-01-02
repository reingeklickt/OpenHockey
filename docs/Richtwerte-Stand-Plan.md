# Richtwerte mit ihrem damaligen Stand (#321)

Entscheidung Nico, 01.01.2027: Die ursprüngliche Bewertung eines Testtags bleibt. Eine Neubewertung mit dem heutigen Maßstab gibt es
getrennt davon und als solche beschriftet.

## Heute

`judge()` in `apps/api/src/test-results.controller.ts` rechnet jedes Urteil beim Lesen mit den Richtwerten, der Altersregel, der Position
und dem Bereich von heute. Ändert der Verein einen Richtwert von 10 auf 12, war ein Testtag mit 11 rückwirkend „nicht erreicht“.
`putTargets` löscht und ersetzt die Zeilen in `metric_targets`, ein früherer Stand ist danach nicht mehr bekannt.

## Was festgehalten wird

Zwei Tabellen, Migration 0075:

- `test_target_versions`: unveränderlicher Stand aller Richtwerte eines Tests (Alter, Position, Bereich, Ziel, Mindestwert, Name). Gleicher
  Inhalt wird nur einmal gespeichert (Prüfsumme je Verein und Test). Keine Personendaten.
- `test_ratings`: je Testtag, Athlet und Test der Maßstab als Version 1, 2, …: Verweis auf den Stand der Richtwerte, Altersregel,
  Saisonbeginn, Alter, Position, Bereich, Auswertung (welcher Versuch zählt, welche Richtung besser ist) und der getroffene Richtwert.
  Eine Zeile ohne Ziel heißt eindeutig „damals kein Richtwert“.

Gespeichert wird der **Maßstab**, nicht der Messwert. Ein Messwert steht weiter nur in `measurements`; das Urteil ergibt sich aus beiden.
So gibt es keine zweite Kopie von Leistungsdaten, die beim Löschen übersehen werden könnte.

```
Testtag abschließen (Sperre auf dem Testtag)
  ├─ Testtag war schon vor 0075 einmal abgeschlossen ── nichts festhalten, bleibt „unbekannt“
  └─ je Athlet und Test mit Wert
       ├─ Maßstab schon da ── bleibt unverändert
       ├─ Test hat an diesem Tag schon einen Maßstab ── derselbe Stand, Altersregel und Bereich des Testtags
       └─ sonst ── Maßstab von jetzt als Version 1
```

| Zustand eines Werts | Anzeige |
|---|---|
| festgehalten | Urteil nach dem Maßstab des Testtags, oder „damals kein Richtwert“ |
| Testtag noch offen, nichts festgehalten | vorläufig, nach dem heutigen Maßstab |
| wieder geöffneter Testtag, Wert nachgetragen | vorläufig, nach dem Maßstab des Testtags |
| abgeschlossen ohne Maßstab (Altbestand), auch wieder geöffnet | „Ursprüngliche Bewertung unbekannt“, kein Urteil |

Zu jedem Wert liefert der Server außerdem die Bewertung mit dem heutigen Maßstab und die verwendeten Angaben (Alter und Altersregel,
Position, Bereich). Profil, Teamvergleich und Soll-Ist schalten zwischen beiden um, Standard ist „am Testtag“. Die CSV enthält beide.

## Korrektur

Eine Änderung im Verein gilt ab dem nächsten Abschluss. War eine Angabe am Testtag **falsch**, berichtigt sie der Trainerstab mit
`test:manage` am abgeschlossenen Testtag: auswählen, was falsch war (Richtwerte, Altersangaben, Position, Bereich), Vorschau je Athlet
ansehen, Athleten auswählen, Grund eintragen. Nur das Gewählte kommt von heute, der Rest bleibt auf dem damaligen Stand. Sonst würde die
Berichtigung einer Position nebenbei ein neues Richtwertraster rückwirkend einführen. Es entsteht eine neue Version; die erste bleibt und
wird im Profil genannt. Das Speichern trägt die Prüfsumme der Vorschau; hat sich inzwischen etwas geändert, kommt 409.

## Entscheidungen

| Frage | Festlegung | Grund |
|---|---|---|
| Wert nach dem Wieder-Öffnen berichtigt | neuer Wert, Maßstab des Testtags | der Maßstab war nicht falsch |
| Altbestand | `test_days.rating_unknown`, gesetzt für abgeschlossene und laut Protokoll früher schon abgeschlossene Testtage | erneutes Abschließen darf keinen Stand erfinden |
| Korrektur für Altbestand | nicht möglich, nur heutige Bewertung | es gibt keinen Ausgangsstand |
| Sichtbarkeit | wie bisher: eigene Werte und Trainerstab; der Grund einer Korrektur beim Testtag für den Trainerstab und in der Auskunft der Person | Freitext kann andere nennen |
| Anonymisieren | Maßstäbe werden mit den Testwerten gelöscht, der Name verschwindet auch aus Gründen bei anderen | Alter und Position gehören zur Person |
| Wert geleert | sein Maßstab entfällt beim nächsten Abschließen oder Verschieben, bis dahin gilt er für eine neue Eingabe | ohne Wert kein Zweck |
| Teamwechsel, Vereinswechsel | Maßstab hängt am Testtag und dessen Team | spätere Zugehörigkeit ändert ihn nicht |
| Vereinsdatei | nicht enthalten; beim Einlesen eines Testvereins wird er für abgeschlossene Testtage festgehalten | Bereichskennungen in den Ständen wären sonst falsch |

## Nicht enthalten

- Messverfahren, Gerät und Bedingungen je Test (#322). `test_ratings` lässt sich um weitere Spalten erweitern, ein zweites Modell braucht es nicht.
- Mitgelieferte Normwerte.
- Nachträgliches Festlegen eines Maßstabs für den Altbestand.

## Was es schon gibt und genutzt wird

`targetFor`, `testAge`, `targetPositionOf`, `targetVerdict`, `targetGapPct` (shared), `targetsOf`, `testClubSettings`, `teamContext`
(ziehen nach `packages/db`, damit Abschluss, Beispieldaten und Vereinsdatei dieselbe Stelle nutzen), `writeWithAudit`, das Muster
Vorschau mit Prüfsumme aus dem CSV-Import, `deleteTestAndBodyMeasurements`.

## Tests (müssen ohne die Änderung scheitern)

API (`richtwerte-stand.test.ts`): 11 gegen Ziel 10, danach Ziel 12: erste Bewertung bleibt, heutige ist darunter · Position, Bereich und
Altersregel je einzeln geändert · damals kein Richtwert · wieder öffnen, Wert berichtigen, abschließen · Nachzügler bekommt den Maßstab
des Testtags · zwei gleichzeitige Abschlüsse · Korrektur einzelner Angaben, fehlende Richtwerte nachtragen, veraltete Vorschau 409 ·
Rechte (Elternteil, fremdes Team, nur Erfassen) · Teamwechsel · Auskunft und Anonymisieren · Profil, Team und CSV gleich je Bewertungsart.
Migration: Altbestand offen, abgeschlossen, wieder geöffnet. Web: Umschalter, Diagramm, Zustände. E2E: `zwei-saisons.spec.ts` und Korrektur.

## Fehlerbilder

| Was schiefgeht | Folge und Schutz |
|---|---|
| Wert kommt während des Abschließens dazu | Abschluss und Eingabe sperren beide den Testtag |
| Bereich wird später gelöscht | Name steht in der Zeile, der Stand bleibt |
| Update wird zurückgenommen | alte Version ignoriert die Tabellen und rechnet wie früher |

## Prüfung nach /plan-eng-review

Geprüfte Annahmen: Urteile entstehen nur in `judge()` (`test-results.controller.ts`), `metric_targets` wird ersetzt statt fortgeschrieben
(`tests.controller.ts`, `putTargets`), Richtung und Auswertung eines Tests sind über den Katalog nicht änderbar (`PATCH tests/catalog/:key`),
Testwerte werden beim Anonymisieren gelöscht (`body-metrics.ts`). Alle am Code belegt.

1. [CRITICAL] (9/10) Erneutes Abschließen eines Testtags aus dem Altbestand hätte den heutigen Maßstab als ursprünglichen ausgegeben. Lösung: `rating_unknown`, auch für wieder geöffnete Testtage aus dem Protokoll.
2. [INFORMATIONAL] (9/10) `PATCH test-days/:id` las den Testtag ohne Sperre, solange das Datum gleich blieb. Ein gleichzeitig gespeicherter Wert wäre ohne Maßstab geblieben. Lösung: immer sperren.
3. [INFORMATIONAL] (9/10) Eine Korrektur mit allen heutigen Einstellungen hätte spätere echte Änderungen mit eingeführt. Lösung: je Angabe einzeln.
4. [INFORMATIONAL] (8/10) Ein nachgetragener Athlet hätte am selben Testtag einen anderen Maßstab bekommen. Lösung: Stand des Testtags.

- Umfang: angenommen wie im Issue; mehr als acht Dateien, weil Server, vier Ansichten, Export und Datenschutz dieselbe Bewertung zeigen müssen.
- Architektur: 3 Funde, Codequalität: 0, Tests: 1 Lücke (Migration des Altbestands), Leistung: 0 (eine Abfrage mehr je Aufruf, über den Primärschlüssel)
- Fehlerfälle: 0 offene kritische Lücken
- TODOS.md: nicht vorhanden

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | CLEAR (PLAN) | 4 Funde, alle eingearbeitet, 0 kritische Lücken |
| Outside Review | in `/plan-eng-review` | unabhängige zweite Sicht | 0 | übersprungen | — |

**OUTSIDE COVERAGE:** Ein anderes KI-System ist hier nicht verfügbar. Der fertige Stand bekommt in `/review` einen zweiten Leser.

**VERDICT:** Baureif.

NO UNRESOLVED DECISIONS
