# Changelog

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
