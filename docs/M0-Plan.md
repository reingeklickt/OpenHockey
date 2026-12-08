---
name: OpenHockey M0 Plan (Engineering Review)
status: Entscheidungen getroffen (Nico, 2026-12-08), umgesetzt in diesem Branch
date: 2026-12-08
---

# M0 Fundament: Engineering-Review und Plan

Geprüft: `V1-Architektur-Konzept.md` (Abschnitte 1, 2, 3, 5) gegen das Ziel "M0 steht, Dummy-Verein läuft, Rechte sind getestet".
Es gibt noch keinen Code, also ist alles hier Vorschlag.

## 1. Scope-Check

Das Konzept nennt für M0: Monorepo, Docker Compose, Auth, Datenmodell, Rechtefunktionen mit Tests, Seed. Das sind rund 25 neue Dateien und vier Pakete. Das ist viel, aber alles davon trägt M1. Gekürzt werden kann nur das Datenmodell und die Web-App.

**Vorschlag (kleinere Anordnung):**
- Datenmodell in M0 nur für alles, was Rechte und Spieltag-Zusagen brauchen: users, clubs, club_settings, club_roles, seasons, teams, players, team_memberships, staff_assignments, parent_player_links, consents, audit_log, transfer_requests, events, rsvps. Helferdienste, Fahrgemeinschaften, Benachrichtigungen, Push kommen als eigene Migration in M1/M2. Das Konzept bleibt die Zielform, nur die Migrationen kommen später.
- `apps/web` in M0 nur Skeleton: Login-Seite und "Wer bin ich" (`/me`). PWA-Manifest, Service Worker und Push kommen in M1.
- Ein Paket weniger: Drizzle-Schema liegt in `packages/db`, damit API und Seed es teilen. Berechtigungen in `packages/shared`.

## 2. Befunde

[KRITISCH] (Sicherheit 9/10) Rechte-Regeln würden an zwei Stellen leben: als `can()` und als SQL-Filter in Listen ("alle Termine, die ich sehen darf"). Wer nur eine ändert, öffnet ein Datenleck.
Fix: `can()` und `visibleTeamIds()/visiblePlayerIds()` entstehen im selben Modul aus denselben Regeln. Ein Test prüft pro Dummy-Nutzer, dass beide dieselbe Antwort geben.

[KRITISCH] (Sicherheit 9/10) Mandantentrennung fehlt im Konzept. Jede Anfrage muss `club_id` prüfen, sonst sieht ein Admin von Verein A Verein B.
Fix: `ActorContext` trägt `clubId`; `can()` lehnt jede Ressource eines anderen Vereins ab. Seed enthält zwei Vereine, der zweite nur zum Testen der Trennung.

[KRITISCH] (Korrektheit 8/10) "Reine Funktionen" können nicht in die Datenbank schauen. Konkret: Der Kontext (Rollen, Teams, Kinder, Altersgrenze, Stichtag) wird einmal pro Anfrage geladen, `can(actor, action, resource, now)` rechnet nur darauf. `now` ist Parameter, damit Tests Alter und `valid_to` sauber prüfen.

[INFO] (Korrektheit 8/10) Zeiträume (`valid_from/valid_to`) brauchen Datenbankregeln: keine zwei gleichzeitigen Mitgliedschaften desselben Spielers im selben Team (Postgres Exclusion Constraint, Handgeschriebene SQL in der Drizzle-Migration). Doppelspielrecht in zwei Teams bleibt erlaubt.

[INFO] (Korrektheit 8/10) `clubs` braucht `timezone` (Europe/Berlin). Termine als `timestamptz`, sonst springen Spieltage bei Zeitumstellung.

[INFO] (Sicherheit 8/10) hockeydata-Schlüssel: AES-256-GCM, Hauptschlüssel aus Umgebungsvariable `APP_SECRET`, Schlüssel nur schreibbar und in der API maskiert. Ohne `APP_SECRET` startet die API nicht.

[INFO] (Wartbarkeit 8/10) Zwei Wege für Typen (shared Typen und OpenAPI) vermeiden: Zod-Schemas in `packages/shared`, Validierung in NestJS daraus, OpenAPI wird erzeugt, nicht von Hand gepflegt.

[INFO] (Sicherheit 8/10) Audit-Log schreibt in derselben Transaktion wie die Änderung, sonst gibt es Änderungen ohne Spur.

[INFO] (Sicherheit 7/10) Seed enthält nur erfundene Personen und verweigert den Start bei `NODE_ENV=production`, damit nie Testdaten in einen echten Verein laufen.

[OFFEN] (7/10) Löschen (DSGVO) gegen Historie am Spieler: M0 legt nur fest, dass `DELETE /players/:id` anonymisiert statt Zeilen zu entfernen (Name leeren, Zusagen bleiben statistisch). Umsetzung in M2.

## 3. Entscheidungen (Nico, 2026-12-08)

1. **Umfang M0:** kleinere Anordnung wie oben (empfohlen) oder alles aus dem Konzept in M0.
2. **Anmeldung (Auth):** Das Konzept sagt nur "Auth". Vorschlag: E-Mail plus Passwort (argon2), Sitzung per Cookie, "Passwort vergessen" über E-Mail. Kinder ohne eigene E-Mail haben kein Login, Eltern handeln für sie. Alternative: Anmeldelink per E-Mail ohne Passwort.

## 4. Architektur (ASCII)

```
Browser (Next.js)  --REST-->  NestJS api  --Drizzle-->  PostgreSQL
                                 |  \
                                 |   packages/shared: Zod-Schemas, can(), visible*()
                                 packages/db: Schema, Migrationen, Seed
```

Ablauf einer Anfrage: Session -> ActorContext laden (Rollen, Teams, Kinder, Vereinsgrenzen) -> `can()` -> Aktion -> Audit-Eintrag in derselben Transaktion.

## 5. Tests

- Vitest für `packages/shared`: Tabelle aus Dummy-Fall und Erwartung. Kernfälle: Elternteil mit zwei Kindern in zwei Teams sieht beide Pläne und kein fremdes Kind; Trainer sieht nur eigene Teams; Kaderverantwortlicher darf Wechsel genehmigen, Trainer nur beantragen; Eltern von Spielern über 16 verlieren Stellvertretung; abgelaufene Verknüpfung (`valid_to`) greift nicht; fremder Verein wird immer abgelehnt; Altersgrenze pro Verein konfigurierbar.
- Integrationstest gegen echtes Postgres (Docker): Migrationen laufen, Exclusion Constraint greift, Seed ist wiederholbar, `visible*()` stimmt mit `can()` überein.
- CI (GitHub Actions) mit Postgres-Service: Lint, Typen, Tests.

## 6. Nicht in M0

PWA/Push, Helferdienste, Fahrgemeinschaften, Benachrichtigungen, Saison-Rollover, DSGVO-Export und -Löschung, hockeydata-Import, Oberfläche für Rechteverwaltung.

## 7. Ausfallrisiken

- Migration schlägt fehl: Compose-Start bricht ab, Fehler im Log. Test deckt Neuaufbau aus leerer Datenbank ab.
- `APP_SECRET` fehlt: API startet nicht, klare Meldung.
- Rechte-Kontext veraltet (Rolle wurde entzogen): Kontext wird pro Anfrage neu geladen, kein Cache in M0.

## 8. Reihenfolge (sequenziell, ein Entwickler)

1. Monorepo + CI-Grundgerüst
2. `packages/db` Schema, Migrationen, Seed (zwei Vereine, 2 Teams, ca. 20 Spieler)
3. `packages/shared` Rechtekern + Tests
4. `apps/api` Skeleton: Config, Health, Auth, `/me`
5. `apps/web` Skeleton: Login, `/me`
6. Docker Compose + README zum Starten

## 9. Umsetzungsstand und Abweichungen

Entschieden: schlanker M0, Anmeldung per E-Mail und Passwort.
- `staff_assignments.role` kennt zusätzlich `team_manager` (Teamverantwortlicher gilt pro Team, `club_roles` hat kein Team).
- Anmeldung nachträglich auf Better Auth umgestellt (Nicos Wunsch nach fertiger, sicherer Lösung). Passwort-vergessen per Mail ist enthalten, Registrierung gesperrt, Konten legt ein Admin an (Oberfläche M1).
- Docker-Compose-Dateien sind geschrieben, konnten in der Entwicklungsumgebung aber nicht gestartet werden (kein Docker-Dienst). Tests liefen gegen lokales PostgreSQL 16.
- Die API läuft über `tsx`, das keine Decorator-Metadaten erzeugt. Darum steht überall ein explizites `@Inject(...)`.
