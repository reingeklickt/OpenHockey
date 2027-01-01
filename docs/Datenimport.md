# Daten importieren

Unter **Verein → Daten importieren** lesen Admins die Daten eines Vereins aus CSV-Dateien ein, eine Datei je Bereich. Das hilft beim Umstieg
von Tabellen, beim Nachtragen vergangener Saisons und beim Ausprobieren.

1. Bereich wählen und die Vorlage herunterladen. Sie enthält alle Spalten und Beispielzeilen, die du ersetzt.
2. Datei auswählen. Die Vorschau zeigt, was neu ist, was ergänzt wird und welche Zeile einen Fehler hat. Gespeichert ist noch nichts.
3. „Übernehmen“. Entweder klappt die ganze Datei oder es ändert sich nichts.

## Regeln

- **Reihenfolge:** wie in der Liste. Kader brauchen Teams, Dienste brauchen Spiele, Testwerte brauchen Athleten.
- **Nichts wird überschrieben:** Was es schon gibt, bleibt. Dieselbe Datei zweimal einzulesen legt nichts doppelt an. Ergänzt werden nur
  fehlende Angaben, zum Beispiel ein Ergebnis zu einem angesetzten Spiel, die Zahl der Anwesenden oder ein weiteres Team eines Athleten.
  Drei Ausnahmen, bei denen die Datei gilt: das Ablaufdatum einer Lizenz, die Gültigkeit eines Spielerpasses und die Wechselfrist einer Saison.
- **Saison:** Spalte `saison`, sonst die Saison zum Datum, sonst die laufende. Teams einer abgelaufenen Saison sind gleich archiviert.
- **Einladungen:** Nur neue Personen mit E-Mail bekommen Post, je Person eine Mail mit dem Link zum Passwort. Die Vorschau nennt die Zahl.
  Wer schon ein Konto in einem anderen Verein hat, muss die Einladung erst bestätigen; Aufgaben (mit Zeitraum) und Lizenzen gelten ab dann.
  Vorschau und Ergebnis unterscheiden das bewusst nicht, damit niemand über den Import herausfindet, wer anderswo ein Konto hat. Zu Terminen verschickt der Import nichts.
- **Datei:** CSV in UTF-8 mit Kopfzeile, Trennzeichen Semikolon, Komma oder Tab, höchstens 1 MB und 5000 Zeilen. Datum `05.10.2026`, Uhrzeit
  `17:30` in der Zeitzone des Vereins. Zellen dürfen nicht mit `=`, `+`, `-` oder `@` beginnen.
  Hat eine Zeile mehr Einträge als die Kopfzeile Spalten, ist das ein Fehler. Text mit dem Trennzeichen gehört in Anführungszeichen: `"Weg 1; Hof"`.
- Im Protokoll steht, wer wann welchen Bereich mit wie vielen Zeilen eingelesen hat, nicht der Inhalt.

## Bereiche

Spalten mit * sind Pflicht.

| Bereich | Spalten | Hinweise |
|---|---|---|
| Saisons und Teams (`teams`) | `saison`*, `saison_beginn`, `saison_ende`, `wechselfrist_von`, `wechselfrist_bis`, `team`, `altersklasse`, `abteilung` | Beginn und Ende nur für eine neue Saison nötig. Die Wechselfrist trägt der Verein selbst ein. |
| Hallen (`venues`) | `halle`*, `art`, `adresse` | `art`: eis, halle, sonstige |
| Eiszeiten (`ice-times`) | `halle`*, `team`*, `saison`, `wochentag`*, `beginn`*, `ende`*, `gueltig_ab`, `gueltig_bis`, `hinweis` | Ohne Zeitraum gilt die ganze Saison. |
| Athleten, Kader und Eltern (`players`) | `vorname`*, `nachname`*, `geburtsdatum`*, `saison`, `team`, `nummer`, `position`, `schusshand`, `kaderart`, `von`, `bis`, `email`, `eltern_name_1`, `eltern_email_1`, `eltern_name_2`, `eltern_email_2` | Eine Zeile je Athlet und Team. `position`: Torhüter, Verteidigung, Sturm. `kaderart`: stamm, zweitteam, gast. `email` ist das eigene Konto ab 14 Jahren. |
| Trainerstab und Lizenzen (`staff`) | `name`*, `email`*, `saison`, `team`, `aufgabe`, `funktion`, `von`, `bis`, `lizenz_1`, `lizenz_1_bis` … `lizenz_3_bis` | `aufgabe`: Cheftrainer, Co-Trainer, Mannschaftsleitung, Betreuung. `funktion` ist frei, z. B. Torwarttrainer. |
| Vereinswechsel (`transfers`) | `vorname`*, `nachname`*, `geburtsdatum`*, `richtung`*, `verein`*, `datum`*, `hinweis` | `richtung`: Zugang, Abgang. Ein Abgang beendet den Kader zum Datum und gibt künftige Zusagen, Dienste und Fahrten frei; Vergangenes bleibt. Die Vorschau nennt die betroffenen Teams. Außerhalb der Wechselfrist kommt ein Hinweis, kein Fehler. |
| Spielerpässe (`passes`) | `vorname`*, `nachname`*, `geburtsdatum`*, `verband`*, `nummer`*, `von`, `bis` | Ohne `bis` ist ein neuer Pass unbefristet. Gleicher Verband und gleiche Nummer beim selben Athleten: die Datei verlängert den Pass, eine leere Zelle lässt das alte Datum stehen. Steht die Nummer bei einem anderen Athleten, ist das ein Fehler. Führende Nullen bleiben; in der Tabellenkalkulation die Spalte vorher als Text formatieren. |
| Trainings (`trainings`) | `saison`, `team`*, `datum`*, `beginn`*, `ende`*, `halle`*, `hinweis`, `anwesend`, `eingeladen` | Anwesenheit nur als Zahlen und nur für vergangene Trainings. |
| Spielplan und Ergebnisse (`games`) | `saison`, `team`*, `datum`*, `uhrzeit`*, `ende`, `gegner`*, `heim`, `halle`, `wettbewerb`, `art`, `tore`, `gegentore`, `entscheidung`, `spielnummer` | `heim`: heim, auswärts, neutral. `art`: Liga, Pokal, Turnier, Freundschaftsspiel. `entscheidung`: Verlängerung, Penaltyschießen. |
| Dienste bei Spielen (`duties`) | `saison`, `team`*, `datum`*, `uhrzeit`, `dienst`*, `plaetze`, `hinweis`, `uebernommen_von` | `uebernommen_von`: E-Mails, getrennt mit `\|` |
| Übungen (`exercises`) | `uebung`*, `beschreibung`, `dauer`, `schlagworte` | Schlagworte mit `\|` trennen |
| Trainingspläne (`plans`) | `plan`*, `saison`, `team`, `datum`, `uhrzeit`, `spieler`, `hinweis`, `sichtbar`, `uebung`*, `dauer`, `notiz` | Eine Zeile je Übung. Ohne Team und Datum: Vorlage des Vereins. Mit `datum`: hängt am Training. Mit `spieler` (Namen mit `\|`, bei Namensgleichheit Geburtsdatum in Klammern): individueller Plan. Athleten und Eltern sehen einen Plan nur mit Datum und `sichtbar` = ja. |
| Leistungstests (`tests`) | `saison`, `team`*, `datum`*, `testtag`, `vorname`*, `nachname`*, `geburtsdatum`, `test`*, `versuch`, `wert`* | `test`: Name oder Schlüssel aus dem Testkatalog. Der Athlet muss an dem Tag zum Team gehören. Einen abgeschlossenen Testtag ergänzt der Import nicht. |
| Mitglieder und Adressen (`members`) | `mitgliedsnummer`, `vorname`*, `nachname`*, `geburtsdatum`, `geschlecht`, `strasse`, `plz`, `ort`, `land`, `email`, `telefon`, `mitgliedsart`, `eintritt`, `austritt`, `abteilungen`, `familie`, `kennzeichen`, `feld:<Name>` | Eine Zeile je Person. `mitgliedsart`, `abteilungen`, `kennzeichen` und eigene Felder müssen schon angelegt sein; mehrere mit `\|` trennen. Gleicher Text bei `familie` heißt gleiche Familie. |

**Zu Mitgliedern:** Jede Zeile braucht eine Mitgliedschaft (`mitgliedsart` und `eintritt`) oder ein Kennzeichen, sonst gäbe es keinen Grund, die Adresse zu speichern. Erkannt
wird eine Person über die Mitgliedsnummer, sonst über Name und Geburtsdatum. Gefüllt werden nur leere Angaben, die Anschrift nur als Ganzes. Gibt es den Namen schon und fehlen
in der Zeile Geburtsdatum und Nummer, bleibt alles, wie es ist, mit Hinweis. Wer vor mehr als 365 Tagen ausgetreten ist und kein Kennzeichen hat, wird übersprungen. Telefonnummern dürfen mit `+` beginnen. Fehlt die
Nummer, vergibt OpenHockey die nächste freie. Niemand bekommt eine Einladung. Steht die Person auch im Kader, sagt das ein Hinweis; verknüpft wird danach unter „Mitglieder“ → „Aus dem Kader übernehmen“.

Bereiche ausgeschalteter Module (Spiele, Training, Tests, Mitglieder) fehlen in der Liste.

## Beispieldaten

In [testdaten/csv](../testdaten/csv) liegt der erfundene Testverein „EC Talsee Falken“ in dreizehn Dateien, nummeriert in der richtigen Reihenfolge.
Am besten in einem leeren Verein ausprobieren, in dem niemand echte Post bekommt.

Beim Weg über CSV entstehen die Konten durch Einladungen, also ohne Passwort. Die bekannten Logins (`admin@testverein.test` und weitere) mit
einem gemeinsamen Passwort gibt es nur über die Datei [testverein.json](Testverein-Datei.md). Beide Wege vertragen sich nicht im selben
System: Die Adressen sind dieselben.

## Schnittstelle

- `GET /imports`: Bereiche und Spalten
- `GET /imports/<bereich>/template`: Vorlage als CSV
- `POST /imports/<bereich>` mit `csv` und `apply` (`false` = nur Vorschau)

Alle brauchen das Recht `club:settings` (Admin). Das Einlesen (auch als Vorschau) ist auf 60 Aufrufe je Konto in 15 Minuten begrenzt, Vorlagen nicht. Ein weiterer Bereich ist ein weiterer Eintrag in
`apps/api/src/data-import/kinds.ts` mit Beispielzeilen in `samples.ts` und Texten unter `datenimport.arten`.
