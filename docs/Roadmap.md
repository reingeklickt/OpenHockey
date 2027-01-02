# Fahrplan

Stand: 02.01.2027, Version 0.14.1.

Dieser Fahrplan zeigt, was fertig ist und was als Nächstes geplant ist. Die einzelnen Aufgaben stehen als Issues in den [Milestones](https://github.com/reingeklickt/OpenHockey/milestones) auf GitHub; jeder erledigte Milestone enthält die zugehörigen Pull Requests. Vor jedem neuen Meilenstein wird der Umfang in einem eigenen Plan (`docs/M<n>-Plan.md`) geschärft. Alle vorhandenen Funktionen bleiben dabei erhalten.

## Erledigt

| Meilenstein | Inhalt | Version | Plan |
| --- | --- | --- | --- |
| M0 Fundament | Monorepo, Datenmodell, Rechtekern mit Mandantentrennung, Anmeldung per E-Mail und Passwort, Dummy-Verein | | [M0-Plan](M0-Plan.md) |
| M1 Spieltag | Termine und Serien, Zu- und Absagen, E-Mail, Konten durch den Admin, Kontoverknüpfung nach Bestätigung | | [M1-Plan](M1-Plan.md) |
| M2 Teamalltag | Helferdienste, Fahrgemeinschaften, Ausfallmeldung, Teamwechsel, Vereins-Umschalter | | [M2-Plan](M2-Plan.md) |
| M3 Push und PWA | Web Push, installierbare Web-App | 0.1.0 | [M3-Plan](M3-Plan.md) |
| M4 Vereinsbetrieb | Stammdaten, CSV-Import, Saisonwechsel, Auskunft, Löschung, Einwilligung | 0.2.0 | [M4-Plan](M4-Plan.md) |
| M5 Erinnerungen und Dienste | Erinnerungen, Änderungsmails, offene Dienste, Diensttausch | 0.2.0 | [M5-Plan](M5-Plan.md) |
| M6 Kalender-Abo | Kalender-Abo per iCal mit Vereinsschalter | 0.2.0 | [M6-Plan](M6-Plan.md) |
| M7 Athletenkonten ab 14 | Eigene Konten für Jugendliche, Eltern-Zugriff per Zustimmung | 0.2.0 | [M7-Plan](M7-Plan.md) |
| M8 Pilotbetrieb | Verein per CLI anlegen, Sicherung, Wiederherstellung, Update, Health, Datenschutzunterlagen, Versionsanzeige | 0.2.0, 0.2.1 | [M8-Plan](M8-Plan.md) |
| M9 Arbeitsplatz | Neue Oberfläche nach [DESIGN.md](../DESIGN.md), Vereinsfarbe, Start, Kalender, Kader, Athletenprofil, Rollenverwaltung für große Vereine | 0.3.0 | [M9-Plan](M9-Plan.md), [Rollen](Rollen-Plan.md), [Rollen-Skalierung](Rollen-Skalierung-Plan.md) |
| M10 Kader und Profile | Sportliche Angaben im Athletenprofil, Trainerstab mit Funktion und Lizenzen, Kontakte mit Freigabe, Ehemalige und Leihe, Hallen und Eiszeit-Kontingente | 0.4.0 | [M10-Plan](M10-Plan.md) |
| M11 Module und Gruppen | Bereiche je Verein ein- und ausschalten, Gruppen mit Funktionen, Amtszeiten und Rechten aus dem festen Katalog, „Wer ist wer“, Betreuer im Trainerstab | 0.4.0 | [M11-Plan](M11-Plan.md) |
| M12 Mitteilungen und Abstimmungen | Mitteilungen an Teams, Gruppen oder den Verein mit Gelesen-Status, Abstimmungen mit Frist (auch anonym), Dienste für Gruppen, Suche; ein Chat kommt bewusst später | 0.5.0 | [M12-Plan](M12-Plan.md) |
| M13 Training | Übungskatalog mit Skizzen, Trainingspläne für Team, Teilgruppe oder Einzelne mit Vorlagen, Anwesenheit aus den Zusagen, Bericht mit Druckansicht | 0.6.0, 0.6.1 | [M13-Plan](M13-Plan.md) |
| M14 Teams und Kader | Abteilungen über den Teams mit eigenen Gruppen, Stammteam, Zweitteam und Gast mit Position je Team, Nominierung zu Terminen, Trainerstab mit Zeitraum, Teilgruppen als Ziel für Training, Termine und Mitteilungen | 0.6.0 | [M14-Plan](M14-Plan.md) |
| M15 Spiel und Statistik | Wettbewerbe und Spiele, Aufstellung mit Reihen, Live-Erfassung an der Bande (auch ohne Netz), Spielbericht, Statistik nach den im Eishockey üblichen Werten (Feldspieler, Torhüter, Team), gemeinsamer Wertekatalog, Spielplan per CSV über einen austauschbaren Adapter; Anbieter-Adapter für Verbandsdaten folgen, sobald ein Verein einen Zugang hat | 0.7.0, 0.7.1 | [M15-Plan](M15-Plan.md) |
| M16 Leistungstests | Testkatalog mit Vorlagen, Testtage mit Erfassen am Handy (auch ohne Netz) und CSV, Verlauf im Profil, Teamvergleich, Sicht für Athleten und Eltern per Schalter je Team, eigene Richtwerte des Vereins, Größe und Gewicht als Messverlauf | 0.8.0 | [M16-Plan](M16-Plan.md) |
| Mehrsprachigkeit | Deutsch und Englisch für alle Seiten, Fehlermeldungen der API, Mails, Push und das Kalender-Abo, Sprache je Konto | 0.8.0, 0.9.0 | [Mehrsprachigkeit-Plan](Mehrsprachigkeit-Plan.md), [Plan bis 0.9.0](v0.9.0-Plan.md) |
| M17 Video I | Videos hochladen (fortsetzbar), umwandeln und abspielen, Markieren mit Knopfleiste, Ausschnitte und Wiedergabelisten, Kommentare, Teilen mit Team, Gruppen und Athleten; Standard aus | 0.9.0 | [Plan bis 0.9.0](v0.9.0-Plan.md) |
| M18 Umfragen und Wellness | Fragebögen mit Zeitplan (auch anonym), täglicher Wellness-Check-in mit Einwilligung, Auswertung für Athleten und Trainerstab; Wellness Standard aus | 0.9.0 | [Plan bis 0.9.0](v0.9.0-Plan.md) |
| M19 Belastung und Fitnessdaten | Belastung aus Anstrengung und Minuten, Verhältnis akut zu chronisch, Fitnessdaten per Datei mit Einwilligung je Quelle; Standard aus | 0.9.0 | [Plan bis 0.9.0](v0.9.0-Plan.md) |
| M20 Gesundheit | Verletzungen, Behandlungen und Spielfähigkeit mit getrennten Rechten und Protokoll der Lesezugriffe; Standard aus, vor dem Einschalten rechtlich prüfen | 0.9.0 | [Plan bis 0.9.0](v0.9.0-Plan.md) |
| M21 Leistungsdiagnostik | Richtwerte mit Ziel- und Mindestwert je Altersklasse, Testprogramme, Soll-Ist je Team, Körper- und Vitalwerte mit Einwilligung (Standard aus) | 0.9.1 | [M21-Plan](M21-Plan.md) |
| Vereinfachte Oberfläche | Navigation je Rolle, Terminliste mit „Für dich zu tun“, Zusagen ohne Netz, Darstellung hell, dunkel und mit hohem Kontrast | 0.9.1 | [DESIGN.md](../DESIGN.md) |
| Einzelne Erweiterungen | Maßnahmen über mehrere Teams, Kaderplanung, Kaderliste als CSV, Video II (Zeichnen, Zeitlupe, Vergleich), S3-Speicher für Videos, Mailversand über Microsoft 365 ohne Passwort | 0.9.1 | |
| Ersteinrichtung und Testpakete | Start ohne Testdaten mit Einrichtung im Browser, Testverein aus einer Datei, Tests und Testsets als Vorgabe des Verbands je Altersklasse, Testpakete mit Richtwerten einlesen, Widerruf der eigenen Einwilligung durch Eltern auch ab der Altersgrenze | 0.10.0 | [Testpakete](Testpakete.md), [Testverein](Testverein-Datei.md) |
| Anbindungen | Fitnessdaten vom Konto beim Anbieter (zuerst Polar Flow), Erweiterungen von außen als eigene Dienste | 0.11.0 | [Erweiterungen](Erweiterungen.md) |
| Video III | Personen im Bild automatisch erkennen, eigener Dienst über einen Adapter, Standard aus | 0.11.0 | [Erkennung](Video-Analyse.md) |
| Trainerstab | Einschätzungen mit eigenen Kriterien (Standard aus), Spielvorbereitung mit früheren Spielen gegen den Gegner, „Heute im Team“ | 0.11.0 | |
| Datenimport | Saisons, Teams, Hallen, Athleten, Trainerstab, Trainings, Spielplan, Dienste, Trainingspläne und Leistungstests aus CSV-Dateien, Vereinswechsel und Wechselfrist, Testverein über zwei Saisons | 0.11.0 | [Datenimport](Datenimport.md) |
| Belastung | Ruhetage statt Lücken, Mindestzahl erfasster Tage je Team, Ruhepuls ohne Wertung | 0.11.0 | [Belastung](Belastung.md) |
| Schutz sensibler Daten, Paket 1 | HTTPS als Zusatzdienst, Mail nur verschlüsselt, Löschungen überstehen eine Wiederherstellung, Fassung der Einwilligungstexte | 0.11.0 | [Plan](Sensible-Daten-Plan.md) |
| M22 Partner | Partner des Vereins mit Ansprechpersonen und Absprachen, verknüpft mit Gruppen und Hallen; Standard aus | 0.12.0 | [M22-Plan](M22-Plan.md) |
| Kader für Spiele und Turniere | Termine nur für nominierte Athleten | 0.12.0 | |
| Schutz sensibler Daten, Paket 2 | Zweiter Faktor, Protokoll der Lesezugriffe auf Wellness, Belastung und Fitnessdaten, Auskunft für Admins ohne sensible Daten, verschlüsselte Sicherungen | 0.12.0 | [Plan](Sensible-Daten-Plan.md) |
| Vereinslogo und Farben | Vereinslogo, bis zu drei Vereinsfarben, beides auch auf Ausdrucken | 0.13.0 | [Plan](Vereinsauftritt-Plan.md) |
| M23 Spielerpass und Anschluss-Kern | Spielerpass mit Gültigkeit, austauschbare Anschlüsse an Verbandssysteme mit Vorschlägen für den Trainerstab; noch ohne eingebautes Verbandssystem | 0.13.0 | [M23-Plan](M23-Plan.md) |
| M24 Athletenkarriere | Stationen und Erfolge, Karrieredatei zum Mitnehmen beim Vereinswechsel, Erinnerung vor dem Anonymisieren | 0.13.0 | [M24-Plan](M24-Plan.md), [Karrieredatei](Karrieredatei.md) |
| Verwaltung | Eigener Bereich mit Aufgaben, Modulen und Untermodulen, Protokoll und Seite je Person; Helferdienste, Fahrgemeinschaften und Teamwechsel abschaltbar | 0.14.0 | [Plan](Verwaltung-Plan.md), [Grundmodule](Grundmodule.md) |
| M26 Vereinskonto | Anmeldung mit Google Workspace oder Microsoft 365, Termine aller Teams im Vereinskalender; einzeln einschaltbar, Standard aus; mit echten Konten noch nicht erprobt | 0.14.0 | [M26-Plan](M26-Plan.md), [Anleitung](Vereinskonto.md) |
| M27 Mitglieder und Adressen | Kartei mit Anschrift, Familien und Zeiträumen, Import und Export, Mitgliederbereich, Online-Aufnahmeantrag, Mitgliederzahlen und Bestandsmeldung; Standard aus | 0.14.0 | [Plan](Mitglieder-Plan.md) |
| M29 Finanzen, Teil A | Rechnungen mit Nummernkreis, PDF und Storno, Zahlungen von Hand; Standard aus | 0.14.0 | [Plan](Finanzen-Plan.md) |
| Testbewertung | Leistungstests behalten den Richtwert, nach dem sie bewertet wurden; Berichtigung mit Grund, heutiger Maßstab getrennt | 0.14.0 | [Plan](Richtwerte-Stand-Plan.md) |

## Version 0.9.0

Mit 0.9.0 ist der [Plan bis 0.9.0](v0.9.0-Plan.md) umgesetzt: Mehrsprachigkeit, M17 Video I, M18 Umfragen und Wellness, M19 Belastung und Fitnessdaten und M20 Gesundheit. Fragebögen sind im Verein gleich eingeschaltet, alle übrigen neuen Bereiche Standard aus. Wellness, Belastung, Fitnessdaten, Gesundheit und Video werden bei einem echten Verein erst nach ihrer rechtlichen Prüfung und einer Datenschutz-Folgenabschätzung eingeschaltet.

## Als Nächstes: Pilotstart

Bevor der erste echte Verein OpenHockey nutzt:

- rechtliche Prüfung der Unterlagen in [`datenschutz/`](datenschutz/), dabei die drei offenen Fragen für eine Anwältin oder einen Anwalt (#282), für die neuen Bereiche mit den Prüflisten zu [Gesundheit](datenschutz/Pruefliste-Gesundheit.md), [Video](datenschutz/Pruefliste-Video.md) und [Vitalwerten](datenschutz/Pruefliste-Vitalwerte.md) und einer vollen DSFA vor dem Einschalten
- Checkliste in [Betrieb.md](Betrieb.md) auf einem echten Server
- Push und Kalender-Abo auf echten Geräten testen
- bekannte Restfehler aus dem [CHANGELOG](../CHANGELOG.md) beheben

## Geplant

Die bisherige Reihenfolge folgte dem [Design-Dokument](V1-Design-Dokument.md) (V2 Training, Wellness, Spielberichte; V3 Tests, Belastung, Gesundheit) und dem [Ausbau-Plan](Ausbau-Plan.md) (Module, Gruppen, Leistungstests, Statistik je Position, Video). Inhalte und Reihenfolge sind ein Vorschlag und werden je Meilenstein mit einem eigenen Plan festgelegt.

| Meilenstein | Inhalt |
| --- | --- |
| M23, letzter Teil | erstes eingebautes Verbandssystem (hockeydata), sobald Zugang und Zustimmung der Liga vorliegen ([Plan](M23-Plan.md)) |
| M28 | Saisonplanung: Trainingsart und Minuten je Termin, Soll und Ist je Altersklasse, Phasen und Wochenziele, Nachweis des Trainingsumfangs, Trainereinsatz ([Plan](Saisonplanung-Plan.md)) |
| M29, weitere Teile | Finanzen: Beiträge mit Lastschrift, Kontoauszug, Mahnungen, doppelte Buchführung mit importiertem Kontenrahmen, Belegen und Jahresabschluss ([Plan](Finanzen-Plan.md)) |
| später | Puck-Erkennung mit eigenem Modell, Medienablage, Auswertungen und Export, Nachwuchs-Sichtung, Ernährung |
