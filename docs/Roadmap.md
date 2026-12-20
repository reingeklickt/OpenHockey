# Fahrplan

Stand: 20.12.2026, Version 0.9.0.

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
| M7 Spielerkonten ab 14 | Eigene Konten für Jugendliche, Eltern-Zugriff per Zustimmung | 0.2.0 | [M7-Plan](M7-Plan.md) |
| M8 Pilotbetrieb | Verein per CLI anlegen, Sicherung, Wiederherstellung, Update, Health, Datenschutzunterlagen, Versionsanzeige | 0.2.0, 0.2.1 | [M8-Plan](M8-Plan.md) |
| M9 Arbeitsplatz | Neue Oberfläche nach [DESIGN.md](../DESIGN.md), Vereinsfarbe, Start, Kalender, Kader, Spielerprofil, Rollenverwaltung für große Vereine | 0.3.0 | [M9-Plan](M9-Plan.md), [Rollen](Rollen-Plan.md), [Rollen-Skalierung](Rollen-Skalierung-Plan.md) |
| M10 Kader und Profile | Sportliche Angaben im Spielerprofil, Trainerstab mit Funktion und Lizenzen, Kontakte mit Freigabe, Ehemalige und Leihe, Hallen und Eiszeit-Kontingente | 0.4.0 | [M10-Plan](M10-Plan.md) |
| M11 Module und Gruppen | Bereiche je Verein ein- und ausschalten, Gruppen mit Funktionen, Amtszeiten und Rechten aus dem festen Katalog, „Wer ist wer“, Betreuer im Trainerstab | 0.4.0 | [M11-Plan](M11-Plan.md) |
| M12 Mitteilungen und Abstimmungen | Mitteilungen an Teams, Gruppen oder den Verein mit Gelesen-Status, Abstimmungen mit Frist (auch anonym), Dienste für Gruppen, Suche; ein Chat kommt bewusst später | 0.5.0 | [M12-Plan](M12-Plan.md) |
| M13 Training | Übungskatalog mit Skizzen, Trainingspläne für Team, Teilgruppe oder Einzelne mit Vorlagen, Anwesenheit aus den Zusagen, Bericht mit Druckansicht | 0.6.0, 0.6.1 | [M13-Plan](M13-Plan.md) |
| M14 Teams und Kader | Abteilungen über den Teams mit eigenen Gruppen, Stammteam, Zweitteam und Gast mit Position je Team, Nominierung zu Terminen, Trainerstab mit Zeitraum, Teilgruppen als Ziel für Training, Termine und Mitteilungen | 0.6.0 | [M14-Plan](M14-Plan.md) |
| M15 Spiel und Statistik | Wettbewerbe und Spiele, Aufstellung mit Reihen, Live-Erfassung an der Bande (auch ohne Netz), Spielbericht, Statistik nach den im Eishockey üblichen Werten (Feldspieler, Torhüter, Team), gemeinsamer Wertekatalog, Spielplan per CSV über einen austauschbaren Adapter; Anbieter-Adapter für Verbandsdaten folgen, sobald ein Verein einen Zugang hat | 0.7.0, 0.7.1 | [M15-Plan](M15-Plan.md) |
| M16 Leistungstests | Testkatalog mit Vorlagen, Testtage mit Erfassen am Handy (auch ohne Netz) und CSV, Verlauf im Profil, Teamvergleich, Sicht für Spieler und Eltern per Schalter je Team, eigene Richtwerte des Vereins, Größe und Gewicht als Messverlauf | 0.8.0 | [M16-Plan](M16-Plan.md) |

## Version 0.9.0

Der [Plan bis 0.9.0](v0.9.0-Plan.md) fasst die nächsten Schritte zusammen: Mehrsprachigkeit fertigstellen, M17 Video I, M18 Umfragen und Wellness, M19 Belastung und Fitnessdaten, M20 Gesundheit und bekannte Restfehler. Video und Gesundheit sind Standard aus und werden erst nach ihrer rechtlichen Prüfung bei einem echten Verein eingeschaltet.

## Als Nächstes: Pilotstart

Bevor der erste echte Verein OpenHockey nutzt:

- rechtliche Prüfung der Unterlagen in [`datenschutz/`](datenschutz/)
- Checkliste in [Betrieb.md](Betrieb.md) auf einem echten Server
- Push und Kalender-Abo auf echten Geräten testen
- bekannte Restfehler aus dem [CHANGELOG](../CHANGELOG.md) beheben

## Geplant

Die Reihenfolge folgt dem [Design-Dokument](V1-Design-Dokument.md) (V2 Training, Wellness, Spielberichte; V3 Tests, Belastung, Gesundheit) und dem [Ausbau-Plan](Ausbau-Plan.md) (Module, Gruppen, Leistungstests, Statistik je Position, Video). Inhalte und Reihenfolge sind ein Vorschlag und werden je Meilenstein mit einem eigenen Plan festgelegt.

| Meilenstein | Inhalt |
| --- | --- |
| Mehrsprachigkeit | Deutsch und Englisch, Sprache je Konto; Anmeldung, Navigation, Kontoübersicht und Teile der Leistungstests seit 0.8.0, übrige Seiten, Mails und Server-Texte folgen ([Plan](Mehrsprachigkeit-Plan.md)) |
| M17 Video I | Videos hochladen, umwandeln und abspielen, Markieren mit Knopfleiste, Clips und Playlists, Teilen mit Team und Spielern |
| M18 Umfragen und Wellness | Geplante Umfragen, täglicher Wellness-Check-in, Auswertung für Spieler und Trainerstab |
| M19 Belastung und Fitnessdaten | Belastungswert (ACWR), Fitnessdaten über Adapter mit Zustimmung je Spieler |
| M20 Gesundheit | Verletzungen und Spielfähigkeit mit strikt getrennten Rechten und Protokoll der Lesezugriffe, erst nach rechtlicher Prüfung |
| später | Maßnahmen über mehrere Teams, Kaderplanung für die nächste Saison, Kader-Export, Video II (Zeichnen, Zeitlupe) und III (automatische Erkennung), Erweiterungen von außen, Medienablage, Auswertungen und Export, Nachwuchs-Sichtung, Ernährung |
