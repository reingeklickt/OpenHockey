# Changelog

## [Unveröffentlicht]

### Neu (M4 „Vereinsbetrieb“)
- Stammdaten in der Oberfläche: Saisons, Teams (archivieren, Trainerstab), Spieler anlegen, Teams zuordnen und austragen
- CSV-Import von Spielern mit Vorschau, Fehlern je Zeile und Eltern-Einladungen (Bibliothek papaparse, MIT)
- Saisonwechsel-Assistent: Kader übernehmen, Aufrücken und Austritte, offene Teamwechsel-Anträge werden erledigt
- Datenschutz: Auskunft als JSON (Spieler und Konto), Anonymisieren von Spielern, Löschantrag der Eltern, Konto selbst löschen, Einwilligung mit versioniertem Text
- Einladungsmails laufen über die Outbox (Link wird erst beim Versand erzeugt), versendete Benachrichtigungen werden nach 30 Tagen gelöscht

### Geändert
- Sicherheit: Schreibende API-Aufrufe mit fremdem Origin-Header werden abgelehnt (zusätzlich zu SameSite=Lax), Content-Security-Policy im Web-Server (mit `unsafe-inline` für Skripte wegen Next.js, schützt also vor Fremd-Quellen, nicht vor eingeschleusten Inline-Skripten). `WEB_URL` muss genau die öffentliche Adresse sein
- Sicherheit: Die Passwortabfrage beim Konto löschen erlaubt höchstens 5 Versuche je Konto in 15 Minuten (Bibliothek @nestjs/throttler, MIT), danach 429 mit Wartezeit. Better Auths ungenutzter Endpunkt „Passwort ändern“ ist abgeschaltet (war ein zweiter Weg zum Raten, nur per IP begrenzt)
- Löschantrag: Ein erneuter Antrag für dasselbe Kind innerhalb von 7 Tagen schickt keine weitere Mail an die Admins, die Oberfläche meldet „liegt schon vor“
- Oberfläche: Verwaltung und Teamwechsel rufen die API nur noch auf, wenn die Rolle es erlaubt (keine 403 in der Konsole), `/login` leitet auf die Startseite

## [0.1.0] - 2026-12-11

Erste Alpha-Version von OpenHockey (V1, Teamorganisation), getestet mit einem Dummy-Verein.

### Enthalten
- Rechtekern mit Rollen (Admin, Kaderverantwortlicher, Trainer, Spieler, Eltern) und Mandantentrennung zwischen Vereinen (M0)
- Login per E-Mail und Passwort, Kontobestätigung, Passwort zurücksetzen, Einladungslinks (M1)
- Termine inklusive Serien, Zusagen und Absagen, Ausfallmeldungen, Helferdienste, Fahrgemeinschaften (M2)
- Eltern-Stellvertretung für Minderjährige, Teamwechsel mit Antrag und Genehmigung
- Web-Push-Benachrichtigungen und installierbare PWA (M3)
- Docker Compose, Playwright-E2E-Tests und Compose-Smoke-Test in der CI
- Lizenz AGPL-3.0

### Bekannte Einschränkungen
- Push-Benachrichtigungen sind noch nicht auf echten Geräten getestet.
- Vor dem Einsatz bei einem echten Verein ist eine Datenschutzprüfung nötig.
- Anbindung an hockey.web, Leistungsdaten und Fitness-Sync folgen später.
