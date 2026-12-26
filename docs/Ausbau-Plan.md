# Ausbau-Plan: Module, Gruppen, Leistungstests, Statistik, Video

Stand: 15.12.2026, Basis Version 0.3.0 plus M10 (Kader und Profile, PR 107).
Status: **Vorschlag**. Jeder Meilenstein bekommt vor dem Bau einen eigenen Plan (`/plan-eng-review`). Alle vorhandenen Funktionen bleiben erhalten.

Dieser Plan nimmt fünf Wünsche auf und ordnet sie in den [Fahrplan](Roadmap.md) ein:

1. Alles modular, damit sich jederzeit etwas hinzufügen lässt.
2. Offene Gruppenverwaltung durch den Admin (z. B. Vorstand mit Ämtern, Teammanager, Betreuer).
3. Leistungstests mit Ergebnissen, dazu Größe und Gewicht.
4. Statistik, die im Eishockey je Position wichtig ist.
5. Videoanalyse.

## 1. Modulsystem

**Heute:** Die Fachbereiche sind NestJS-Module und Seiten, aber fest eingebaut. Die Navigation (`apps/web/lib/shell/nav.ts`) zeigt künftige Bereiche als „bald“. Rechte stehen an einer Stelle (`ROLE_PERMISSIONS` in `packages/shared/src/permissions.ts`).

**Ziel:** Jeder Fachbereich ist ein Modul mit klarer Hülle. Ein Verein schaltet Module in den Einstellungen ein und aus. Ein neues Modul braucht keine Änderung am Kern außer einer Zeile im Modulkatalog.

Ein Modul beschreibt sich selbst (`packages/shared/src/modules.ts`):

| Angabe | Zweck |
| --- | --- |
| `id`, Name, Beschreibung | Anzeige in Einstellungen |
| Abhängigkeiten | z. B. Video braucht Spiele |
| Aktionen | eigene Rechte mit Präfix (`test:record`, `video:tag`), landen im Rechtekatalog und in der Rechte-Matrix |
| Navigationseinträge | ersetzen die „bald“-Einträge, erscheinen nur, wenn das Modul an ist |
| Vereinseinstellungen | eigener Abschnitt unter Einstellungen |
| Datenschutz-Haken | Auskunft, Anonymisieren und Löschkonzept müssen jedes Modul kennen (Test prüft das) |
| Standard an/aus | Kernmodule (Termine, Zusagen, Dienste, Fahrten) immer an |

Technik:
- Tabelle `club_modules (club_id, module_id, enabled, enabled_at)`. `GET /me` liefert die aktiven Module.
- Server: ein Guard prüft je Endpunkt das Modul (`@Module("video")`); ist es aus, antwortet die API mit 404.
- Daten bleiben beim Ausschalten erhalten; Löschen nur ausdrücklich mit Dialog (wie beim Schalter Größe/Gewicht in M10).
- Migrationen bleiben eine gemeinsame Reihe (Drizzle). Tabellen eines Moduls bekommen ein Präfix, damit sie erkennbar bleiben.
- Erweiterungen von außen (eigene Pakete Dritter) erst später; zuerst nur Module im Repo.

## 2. Gruppen und Funktionen

**Heute:** Fester Rollenkatalog (Admin, Kaderverantwortliche, Trainerstab je Team, Eltern, Spieler). Am 14.12. bewusst so entschieden (Rollen-Skalierung D1). Ämter wie Vorsitz oder Kassenwart gibt es nicht, Betreuer nur als Trainerstab.

**Ziel:** Admins legen eigene Gruppen an, mit Funktionen (Ämtern) und Mitgliedern, ohne dass der Rechtekern unsicher wird.

- **Gruppe:** frei benannt, gehört zum Verein oder zu einem Team. Beispiele: Vorstand, Jugendleitung, Betreuer U13, Elternrat, Kampfgericht, Materialwart-Team.
- **Funktion in der Gruppe:** frei benannt, optional mit Reihenfolge, z. B. 1. Vorsitz, 2. Vorsitz, Kasse, Schriftführung, Teammanager, Betreuer.
- **Mitgliedschaft:** Person, Funktion, gültig von/bis (Amtszeiten, Historie bleibt).
- **Rechte:** Eine Gruppe oder Funktion bekommt ein **Rechtebündel aus dem festen Aktionskatalog**. Admins wählen Häkchen, sie erfinden keine neuen Rechte. Heikle Aktionen (`role:manage`, `privacy:erase`, `club:settings`) bleiben Admins vorbehalten und sind im Bündel nicht wählbar. Rechte aus Gruppen gelten nur im Bereich der Gruppe (Verein oder Team).
- **Nutzen außerhalb der Rechte:** Gruppen sind Empfänger für Ankündigungen und Abstimmungen, Ziel für Dienste, und erscheinen im Organigramm „Wer ist wer“ des Vereins (Sichtbarkeit je Gruppe einstellbar).
- **Vorlagen:** Beim Anlegen kann der Admin eine Vorlage wählen (Vorstand, Betreuer eines Teams, Teammanager), damit wenig Arbeit bleibt.
- `can()` prüft künftig Rollen **und** Gruppenrechte. Die Rechte-Matrix im Test bekommt Fälle für Gruppen; die Rechte-Übersicht in der Verwaltung zeigt Gruppen mit.

Das ändert die Entscheidung D1 vom 14.12. (keine eigenen Rollen je Verein) nur insoweit, als Admins Bündel aus vorhandenen Rechten vergeben. Neue Rechte entstehen weiterhin nur im Code.

## 3. Leistungstests, Größe und Gewicht

**Heute:** Größe und Gewicht gibt es ab M10 als aktuellen Wert im Spielerprofil, nur mit Vereinsschalter (Standard aus).

**Ziel:**
- **Testkatalog** je Verein: Name, Einheit, besser ist höher oder niedriger, Anzahl Versuche, welcher Versuch zählt (bester, Mittel), Kategorie (Eis, Athletik, Ausdauer, Körpermaße). Vorlagen für typische Eishockey-Tests (Sprint auf dem Eis, Wendigkeitsparcours, rückwärts laufen, Standweitsprung, Liegestütze, Pendellauf), jeder Verein passt sie an.
- **Testtage:** Datum, Team oder Gruppe, Tests; Erfassung am Handy an der Bande oder per CSV.
- **Ergebnisse:** je Spieler und Versuch; Verlauf und Trend im Spielerprofil, Vergleich im Team, optional Richtwerte je Altersklasse.
- **Größe und Gewicht als Verlauf:** Als Messwerte der Kategorie Körpermaße mit Datum; das Profil zeigt den letzten Wert. Es gilt weiter der Vereinsschalter, Ausschalten löscht.
- **Sichtbarkeit:** Spieler sehen eigene Werte, Trainerstab ihr Team; Ranglisten im Team nur, wenn der Verein es einschaltet (bei Kindern standardmäßig aus).
- Grundlage für Belastung (ACWR) und Fitnessdaten in einem späteren Meilenstein.

## 4. Spiel und Statistik je Position

**Heute:** Positionen Torhüter, Verteidigung, Sturm ab M10. Spiele sind Termine ohne Ergebnis.

**Erfassung:** Live am Handy an der Bande (große Knöpfe je Ereignis), nachträglich im Spielbericht oder per Import über einen austauschbaren Adapter für Verbandsdaten (Schlüssel je Verein). Aus Ereignissen mit Zeit und Beteiligten rechnet der Server alle Werte, nichts wird doppelt gepflegt.

| Für | Werte |
| --- | --- |
| Alle Feldspieler | Spiele, Tore, Vorlagen, Punkte, Plus/Minus, Strafminuten, Schüsse aufs Tor, Schussquote, Tore in Überzahl, Unterzahl und Siegtreffer, Eiszeit (wenn erfasst) |
| Sturm, vor allem Mittelstürmer | Bullys gewonnen und verloren, Bullyquote |
| Verteidigung | geblockte Schüsse, Plus/Minus, Vorlagen, Eiszeit |
| Torhüter | Einsätze, Minuten, Schüsse gegen, Paraden, Gegentore, Fangquote, Gegentorschnitt je 60 Minuten, Spiele ohne Gegentor, Siege und Niederlagen |
| Team | Ergebnis je Drittel, Schüsse, Überzahl- und Unterzahlquote, Strafminuten, Reihen |

Ansichten: Spielerprofil zeigt die Werte passend zur Position; Teamstatistik mit Sortierung; Saisonvergleich. Welche Werte erfasst werden, legt der Verein je Team fest (Nachwuchs braucht weniger).

## 5. Video

Recherche: Es gibt freie Desktop-Werkzeuge für Bewegungsanalyse und erste freie Web-Werkzeuge zum Markieren von Spielszenen, aber nichts Reifes, das sich als Ganzes einbinden lässt und zur AGPL-3.0 passt. Freie Modelle zur Erkennung von Spielern und Puck im Eishockey sind Forschungsstand und brauchen Grafikkarten. Deshalb in Stufen, mit bewährten Bausteinen:

| Stufe | Inhalt |
| --- | --- |
| Video I | Hochladen (fortsetzbar, auch große Spielvideos), Umwandeln in Streaming-Qualitäten mit Vorschaubildern, Abspielen am Handy und Rechner. Markieren mit frei belegbarer Knopfleiste (Tor, Schuss, Bully, Strafe, Überzahl), Zeitleiste, Clips und Playlists, Kommentare, Teilen mit Team, Gruppe oder einzelnen Spielern. Ereignisse aus dem Spielbericht werden zu Markern. |
| Video II | Zeichnen im Standbild (Pfeile, Kreise, Laufwege), Zeitlupe, Bild für Bild, zwei Videos nebeneinander |
| Video III (optional) | Automatische Erkennung als eigener Analyse-Dienst über einen Adapter, nur wenn ein Verein Rechenleistung bereitstellt |

Bausteine (Lizenzen geprüft, alle AGPL-3.0-kompatibel):
- Upload: tus-Protokoll mit `@tus/server` (MIT) und Uppy (MIT)
- Speicher: Dateisystem als Standard, S3-kompatibler Speicher über Adapter, selbst betreibbar z. B. mit Garage (AGPL-3.0) oder SeaweedFS (Apache-2.0)
- Umwandlung: FFmpeg (LGPL-2.1 oder später) in einem eigenen Worker-Container, Ausgabe HLS
- Abspielen: hls.js (Apache-2.0) oder Video.js (Apache-2.0)
- Zeichnen: Konva (MIT)
- Erkennung (nur Stufe III): YOLOX (Apache-2.0) als getrennter Dienst, siehe [Video-Analyse.md](Video-Analyse.md) mit Lizenzprüfung

Datenschutz und Betrieb:
- Videos zeigen oft Minderjährige: eigene Einwilligung für Bild und Video, sichtbar nur für Team, Stab und freigegebene Gruppen, keine öffentlichen Links, Löschfrist je Verein, Protokoll der Freigaben. Rechtliche Prüfung vor Video I.
- Speicherbedarf: ein Spiel in HD hat mehrere Gigabyte. Kontingent je Verein, Anzeige in den Einstellungen, Sicherung der Videos getrennt von der Datenbank (`docs/Betrieb.md`).

## 6. Vorschlag für die Reihenfolge

| Meilenstein | Inhalt |
| --- | --- |
| M10 Kader und Profile | läuft (PR 107) |
| M11 Module und Gruppen | Modulsystem, Gruppen und Funktionen, Organigramm |
| M12 Ankündigungen und Abstimmungen | nutzt Gruppen als Empfänger |
| M13 Training | Modul Training |
| M14 Teams und Kader | Bereiche, Kaderart, Trainerstab mit Zeitraum, Teilgruppen |
| M15 Spiel und Statistik | Spiele, Aufstellung, Live-Erfassung, Statistik je Position |
| M16 Leistungstests | Testkatalog, Testtage, Ergebnisse, Körpermaße als Verlauf |
| M17 Video I | Hochladen, Abspielen, Markieren, Clips, Teilen |
| M18 Umfragen und Wellness | |
| M19 Belastung und Fitnessdaten | ACWR, Tracker über Adapter |
| M20 Gesundheit | erst nach rechtlicher Prüfung |
| später | Video II und III, Medienablage, Auswertungen und Export, Ernährung |

## 7. Werte und Auswertungen variabel halten (Grundsatz ab M15)

**Anlass (16.12.):** Statistik und Leistungsdiagnostik sollen nicht fest verdrahtet sein. Welche Werte ein Verein erfasst und wie er sie auswertet, muss er selbst festlegen und später erweitern können, ohne dass alte Daten verloren gehen.

**Befund M13 (auf main):** M13 legt keine Leistungswerte fest. Fest sind nur die Anwesenheitsstatus (anwesend, entschuldigt, unentschuldigt) und die Dauer der Planpunkte. Beides bleibt als Rohdaten stehen; Anwesenheit kann später als ein Wert im gemeinsamen Modell gelesen werden (Quote je Spieler und Zeitraum). Kein Umbau von M13 nötig.

**Gemeinsames Modell für M15, M16, M18 und M19:**

| Baustein | Inhalt |
| --- | --- |
| Wertekatalog je Verein | Name, Einheit, Werttyp (Zahl, Zeit, Anzahl, Skala, Ja/Nein), besser ist höher oder niedriger, Kategorie (Spiel, Test, Körpermaße, Wellness, Belastung), Herkunft (erfasst, berechnet, Adapter), gilt für Positionen und Teams. Mitgelieferte Vorlagen, jeder Verein ändert, ergänzt oder blendet aus. Ein Wert wird nie gelöscht, nur archiviert, damit alte Messungen lesbar bleiben. |
| Messungen | je Spieler: Wert aus dem Katalog, Zeitpunkt, Zahl, optional Bezug (Termin, Planpunkt, Testtag, Spielereignis), Quelle und wer erfasst hat. Eine Tabelle für alle Bereiche statt je Bereich eigener Spalten. |
| Berechnete Werte | Formeln aus anderen Werten (z. B. Punkte = Tore + Vorlagen, Fangquote, ACWR) als Definition im Katalog, gerechnet vom Server. Neue Formel = neuer Katalogeintrag, kein neuer Code je Wert. |
| Auswertungen | gespeicherte Ansichten statt fester Seiten: Werte, Zeitraum, Gruppierung (Spieler, Position, Team, Saison), Verdichtung (Summe, Mittel, bester, letzter, Trend), Darstellung (Tabelle, Verlauf). Vorlagen je Bereich, Verein und Trainer können eigene speichern. Export als CSV. |
| Spieleransicht | eine Seite je Spieler mit allen freigegebenen Werten aus allen Bereichen im Verlauf (Training, Spiel, Tests, später Wellness und Belastung), sichtbar nach den bestehenden Rechten (Spieler und Eltern eigene, Trainerstab ihr Team). |

**Was das für die Pläne heißt:**
- M15: Die Tabelle in Abschnitt 4 wird Inhalt des Katalogs (Vorlage Eishockey), nicht Datenbankspalten. Spielereignisse bleiben Rohdaten, die Werte daraus sind berechnete Katalogeinträge.
- M16: Testkatalog = Wertekatalog mit Kategorie Test; Größe und Gewicht als Messungen der Kategorie Körpermaße.
- M18/M19: Wellness-Fragen und Belastungswerte (auch aus Trackern über Adapter) landen als Messungen im selben Modell; ACWR ist ein berechneter Wert.
- Rechte: neue Aktionen zum Erfassen und Sehen von Werten je Kategorie, vergebbar wie bei M13. Gesundheitsnahe Kategorien (Wellness, Belastung, Gesundheit) nur mit eigener Einwilligung (DSGVO Art. 9) und eigener Löschfrist.
- Das Modell wird vor M15 mit `/plan-eng-review` festgelegt und mit M15 gebaut, damit Statistik nicht erst fest und dann umgebaut wird.
