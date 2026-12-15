# Fahrplan

Stand: 15.12.2026, Version 0.3.0.

Dieser Fahrplan zeigt, was fertig ist und was als Nächstes geplant ist. Die einzelnen Aufgaben stehen als Issues in den [Milestones](https://github.com/reingeklickt/OpenHoecky/milestones) auf GitHub; jeder erledigte Milestone enthält die zugehörigen Pull Requests. Vor jedem neuen Meilenstein wird der Umfang in einem eigenen Plan (`docs/M<n>-Plan.md`) geschärft. Alle vorhandenen Funktionen bleiben dabei erhalten.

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

## Als Nächstes: Pilotstart

Bevor der erste echte Verein OpenHockey nutzt:

- rechtliche Prüfung der Unterlagen in [`datenschutz/`](datenschutz/)
- Checkliste in [Betrieb.md](Betrieb.md) auf einem echten Server
- Push und Kalender-Abo auf echten Geräten testen
- bekannte Restfehler aus dem [CHANGELOG](../CHANGELOG.md) beheben

## Geplant

Die Reihenfolge folgt dem [Design-Dokument](V1-Design-Dokument.md) (V2 Training, Wellness, Spielberichte; V3 Tests, Belastung, Gesundheit). Inhalte und Reihenfolge sind ein Vorschlag und werden je Meilenstein mit einem eigenen Plan festgelegt.

| Meilenstein | Inhalt |
| --- | --- |
| M10 Kader und Profile | Sportliche Angaben im Spielerprofil (Größe und Gewicht nur optional und abschaltbar), Profile für den Trainerstab, Ehemalige und Leihspieler, Selbstpflege eigener Angaben, Kontaktliste je Team, Hallen, Eiszeiten und Material |
| M11 Ankündigungen und Abstimmungen | Ankündigungen an Teams, Abstimmungen mit Frist (auch anonym), globale Suche; ein Chat kommt bewusst später |
| M12 Training | Übungskatalog, Trainingspläne für Team, Gruppe oder Einzelne, Anwesenheit aus den Zusagen, Berichte und PDF |
| M13 Spiel und Statistik | Wettbewerbe und Spiele, Aufstellung mit Reihen, Spielbericht und Statistik, Verbandsdaten über einen austauschbaren Adapter mit Schlüssel je Verein |
| M14 Umfragen und Wellness | Geplante Umfragen, täglicher Wellness-Check-in, Auswertung für Spieler und Trainerstab |
| M15 Leistung und Belastung | Testtage und Trends, Belastungswert (ACWR), Fitnessdaten über Adapter mit Zustimmung je Spieler |
| M16 Gesundheit | Verletzungen und Spielfähigkeit mit strikt getrennten Rechten und Protokoll der Lesezugriffe, erst nach rechtlicher Prüfung |
| später | Medienablage, einfache Auswertungen und Export, Videoanalyse über freie Werkzeuge, Nachwuchs-Sichtung, Ernährung |
