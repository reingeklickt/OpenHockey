# Changelog

## [Unveröffentlicht]

### Neu (M5 „Erinnerungen und Dienste“)
- Erinnerungen vor Terminen: „Zusage fehlt“ (Eltern/Spieler, nur Kinder ohne Antwort und ohne Ausfallmeldung), „Dein Dienst“ (Eingetragene), „Offene Dienste“ (Trainerstab, sonst Admins). Vorlaufzeiten je Verein, Versand nur 08 bis 21 Uhr Vereinszeit, genau einmal je Termin und Art (auch mit mehreren API-Instanzen), erneut nur nach wesentlicher Verschiebung (anderer Tag oder ab 2 Stunden)
- Persönlicher Schalter „Erinnerungen“ neben E-Mail und Push
- Nachrichten bei Änderungen, die bisher still passierten: Trainerstab trägt jemanden aus einem Dienst aus, Dienst gestrichen, Fahrgemeinschaft mit Mitfahrern gestrichen, Kind aus einer Fahrt ausgetragen, Dienst kurz vor dem Termin wieder frei
- Diensttausch: Dienst abgeben („sucht Ersatz“), andere übernehmen ihn in einem Schritt; beide Seiten bekommen Bescheid
- Keine neue Bibliothek (Planer im vorhandenen Versand-Worker, `@nestjs/schedule` bräuchte Nest 11)

### Geändert
- Mailtexte stehen als Tabelle je Art in `apps/api/src/mail-texts.ts`
- Empfängerlisten führen die Spieler-IDs mit; zwei Geschwister mit gleichem Vornamen werden nicht mehr zu einem zusammengefasst
- Mails zu einem Termin (Erinnerungen, Dienst- und Fahrthinweise, Terminmails) verlinken direkt die Terminseite im richtigen Verein statt der Startseite; die Fußzeile nennt den Bereich „Benachrichtigungen“; ohne Anmeldung bleibt der Verein über die Anmeldung hinweg erhalten (/qa M5, /review)
- „Offene Dienste“ wird erst entschieden, wenn der Termin Dienste hat: auch kurzfristig angelegte Termine (weniger als 72 h vorher) bekommen die Erinnerung, sobald der Termin Dienste mit offenen Plätzen (oder Tauschangeboten) hat. Frisch angelegte Dienste haben 6 h Schonfrist; ein voller Termin verbraucht die Erinnerung nicht mehr, und nach der Mail „Platz wieder frei“ kommt keine zweite (/qa M5, /review)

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
