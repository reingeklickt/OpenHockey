---
name: OpenHockey V1 Architektur-Konzept
status: Freigegeben von Nico (2026-12-08)
date: 2026-12-08
---

# Architektur-Konzept V1 plus Rechtekern

Grundlage: V1-Design-Dokument.md. Kein Anwendungscode. Start mit Dummy-Verein.

## 1. Tech-Stack (Vorschlag, zu bestätigen)
- Monorepo (pnpm): `apps/web` (Next.js + TypeScript, PWA mit Coach-Ansicht und Eltern/Spieler-Ansicht), `apps/api` (NestJS), `packages/shared` (Typen, Berechtigungsregeln).
- PostgreSQL, ORM Drizzle, Migrationen im Repo.
- Push: Web Push (VAPID) für die PWA, E-Mail über SMTP (selbst konfigurierbar). Keine Abhängigkeit von Google/Apple-Diensten außer dem Browser-Push-Dienst.
- Docker Compose für Self-Hosting (web, api, db, optional Mailpit für Tests).
- API-first: REST mit OpenAPI-Beschreibung.
- Seed-Skript für den Dummy-Verein.

## 2. Datenmodell (Entwurf, Kernauszug)
```sql
users(id, email, name, locale, created_at)
clubs(id, name)
club_settings(club_id, parent_proxy_age_limit, hockeydata_api_key_encrypted NULL, hockeydata_enabled)  -- API-Key pro Verein, verschlüsselt, optional
club_roles(user_id, club_id, role)  -- admin | squad_manager (Kaderverantwortlicher) | team_manager
seasons(id, club_id, name, start_date, end_date)
teams(id, club_id, season_id, name, age_group)       -- z. B. U11 A
players(id, club_id, first_name, last_name, birth_date, user_id NULL)  -- eigenes Login erst ab Alter X
team_memberships(id, player_id, team_id, role_in_team, valid_from, valid_to NULL)
staff_assignments(user_id, team_id, role)            -- head_coach | assistant_coach
parent_player_links(id, parent_user_id, player_id, relation,
                    can_view_schedule, can_rsvp, can_view_helper_tasks,
                    can_view_injury_notice, valid_from, valid_to NULL)
transfer_requests(id, player_id, from_team_id, to_team_id, requested_by, status, decided_by, decided_at)
events(id, team_id, type, starts_at, ends_at, location, status, note)  -- training | game | tournament
rsvps(event_id, player_id, status, answered_by_user_id, answered_at)
helper_tasks(id, event_id, kind, slots, note)        -- Zeitnahme, Strafbank, Kabine, Catering ...
helper_signups(task_id, user_id, status)
carpools(id, event_id, driver_user_id, seats, departure_place, departs_at)
carpool_riders(carpool_id, player_id)
availability_notices(id, player_id, kind, visible_text, created_by)  -- Verletzung/Ausfall ohne Medizindetails
notifications(id, user_id, kind, payload, channel, sent_at, read_at)
push_subscriptions(user_id, endpoint, keys)
consents(id, player_id, guardian_user_id, purpose, granted_at, revoked_at)
audit_log(id, actor_id, action, subject, at)
```
Wichtig: Zugehörigkeit hat `valid_from/valid_to`. Historie hängt am Spieler. Spätere Module (Tests, Wellness, Ernährung, Spielberichte) hängen ebenfalls an `player_id`, nicht am Team.

## 3. Berechtigungslogik
Eine Prüfung pro Anfrage: `can(user, action, resource)`.
1. Rolle im Verein oder Team (Staff-Zuordnung) gibt Rechte für das jeweilige Team.
2. Beziehung: Elternteil sieht und handelt nur für Spieler, mit denen ein gültiger `parent_player_link` besteht, und nur im Rahmen der Flags.
3. Alter: Unter der konfigurierbaren Grenze (Vorschlag 16/18) handeln Eltern stellvertretend. Ab Volljährigkeit sind Flags Opt-in durch den Spieler (Datenmodell jetzt, Oberfläche später).
4. Sensible Daten: In V1 nur `visible_text` der Ausfallmeldung. Medizinische Details kommen erst in V3 mit eigener Rolle.
5. Jede Entscheidung für Schreibzugriffe landet im `audit_log`.
Umsetzung als reine Funktionen in `packages/shared`, mit Tests gegen den Dummy-Verein (z. B. Elternteil mit zwei Kindern in zwei Teams sieht beide Terminpläne, aber kein fremdes Kind).

Rollenkatalog (seit Dezember 2026, `docs/Rollen-Skalierung-Plan.md`): Punkt 1 steht als Tabelle `ROLE_PERMISSIONS` in `packages/shared/src/permissions.ts`. Eine Rolle ist ein benanntes Bündel von Aktionen mit Geltungsbereich (Verein: Admin, Kaderverantwortlich; Team: Trainer, Co-Trainer, Teammanager). `can()` prüft der Reihe nach Vereinsgrenze, passende Ressource, Rolle aus dem Katalog, danach die Sonderregeln für Eltern und Spieler (Punkte 2 und 3, keine Rollen). Eine neue Rolle ist eine Zeile im Katalog plus Tests. Die Rechte-Matrix `packages/shared/src/__snapshots__/rechte-matrix.txt` hält alle Rechte fest; jede Änderung daran fällt im Test auf. Die Rechte-Übersicht für Admins (`GET /admin/permissions`) entsteht aus demselben Katalog.

## 4. API-Struktur (Auszug)
- `GET /me` (Rollen, verknüpfte Kinder), `GET /me/children`
- `GET /players/:id/events?from&to` (Team-Wechsel für Eltern: ein Kind auswählen, Kalender zeigt dessen Teams)
- `GET/POST /teams/:id/events`, `PATCH /events/:id`
- `PUT /events/:id/rsvp?player=:id`
- `GET/POST /events/:id/helpers`, `PUT/DELETE /helpers/:taskId/signup`, Tausch (M5): `POST/DELETE /helpers/:taskId/offer`, `POST /helpers/:taskId/take?from=&player=`
- `GET/POST /events/:id/carpools`
- `POST /transfer-requests`, `POST /transfer-requests/:id/decide` (nur Kaderverantwortlicher)
- `POST /seasons/:id/rollover` (Kader übernehmen, aufrücken)
- `POST /players/:id/availability-notice`
- `GET /notifications`, `POST /push-subscriptions`, `GET/PUT /club/reminders` (Vorlaufzeiten der Erinnerungen, M5)
- `GET /players/:id/export`, `DELETE /players/:id` (DSGVO)

## 5. Roadmap
- **M0 Fundament:** Monorepo, Docker Compose, Auth, Datenmodell, Rechte-Funktionen mit Tests, Seed Dummy-Verein.
- **M1 Spieltag:** Termine, Zu-/Absagen, Benachrichtigungen, Elternansicht mit Kinder-Wechsel. Erfolgstest: Dummy-Spieltag durchspielbar.
- **M2 Helfer und Teamwechsel:** Helferdienste, Fahrgemeinschaften, Ausfallmeldung, Kaderwechsel und Saison-Rollover.
- **M3 (V2) Training und Spielberichte:** Trainingspläne, Wellness-Check-in, hockey.web-Spielberichte (nach Klärung der Schnittstelle).
- **V3:** Tests, ACWR, medizinische Daten. **V4:** Ernährung, Volljährigkeits-Opt-in-Oberfläche, Vereinsverwaltung.
- **Smartphone-App (eigener Roadmap-Punkt, ab V2, vor Tracker-Sync):** Native App (iOS/Android) als Hülle um dieselbe REST-API. Zweck zuerst: Push zuverlässig, Zugriff auf Apple Health und Health Connect. Entscheidung zu Technik (z. B. React Native/Expo, gemeinsame Typen aus `packages/shared`) in einem eigenen Plan mit /plan-eng-review. Bis dahin bleibt die PWA der einzige Client.
- **V2+ Fitnessdaten-Sync:** siehe 5c. Baut auf Wellness (V2) und ACWR (V3) auf, nicht auf V1.

## 5a. Konfiguration pro Verein
Externe Datenquellen (hockeydata-API) sind optional und gehören dem Verein: Jeder Verein beantragt seinen eigenen API-Schlüssel und hinterlegt ihn in den Vereins-Einstellungen (verschlüsselt gespeichert, nur Admin sichtbar). Ohne Schlüssel läuft OpenHockey vollständig, nur der Spielbericht-Import ist aus. Das Projekt selbst hält keinen zentralen Schlüssel.

## 5b. Grundsatz: Fremddienste nur über Adapter
Fremddienste werden ausschließlich über austauschbare Adapter angebunden, auch proprietäre Bezahl-APIs (zum Beispiel hockeydata). Der Kern kennt nur eine eigene, offene Schnittstelle (REST/OpenAPI) und hängt von keinem Hersteller ab. Zugangsdaten und API-Schlüssel gehören immer dem Verein und liegen in dessen Konfiguration. OpenHockey selbst hält keine Zugänge und keine zentralen Schlüssel. Bietet ein Hersteller seine Daten nur gegen Geld oder in proprietärer Form an, bleibt das Sache des Vereins, und OpenHockey läuft ohne den Adapter vollständig weiter. Der Import von Hand (CSV oder Eingabe) ist der Ersatzweg.

## 5c. Fitnessdaten aus Trackern (ab V2, nur Konzept)
Idee (Nico, 08.12.): Fitnessdaten von Trackern und Gesundheits-Apps synchronisieren (Apple Health, Google Health Connect, Garmin, Fitbit u. ä.), als Eingang für Wellness-Check-in und ACWR (Belastungssteuerung). Kein V1-Umfang, keine Änderung am V1-Code.

**Zwei Wege, beide über Adapter (5b):**
1. **Über die Smartphone-App (Gerät als Quelle).** Apple Health (HealthKit) und Android Health Connect haben keine Server-Schnittstelle. Die Daten liegen auf dem Gerät und können nur von einer nativen App gelesen werden, jeweils nach ausdrücklicher Freigabe pro Datentyp durch die Person. Die App liest, bildet auf das OpenHockey-Format ab und schickt über die REST-API. Damit sind indirekt auch Garmin, Fitbit, Oura u. a. abgedeckt, soweit sie nach Health Connect/Apple Health schreiben. Das ist der Standardweg und braucht keine Herstellerverträge.
2. **Serverseitig über Cloud-APIs (optional, pro Spieler verknüpft).** Garmin und Fitbit/Google bieten Cloud-Schnittstellen mit OAuth pro Nutzer. Je ein Adapter pro Anbieter, Server holt oder empfängt die Daten.

**Stand der Anbieter (Web-Recherche 08.12.2026, vor Umsetzung neu prüfen):**
- Garmin: Garmin Connect Developer Program, Geschäftskunden müssen sich bewerben und werden freigeschaltet. Einstiegsstufe (Starter) derzeit gebührenfrei, aber Push-Modell ohne Historie und ohne Backfill, Daten kommen erst nach Sync des Geräts mit Garmin Connect. Höhere Stufen nach Einzelvereinbarung. Quelle: [Überblick zur Garmin-API](https://nirmitee.io/blog/garmin-api-integration-guide/).
- Fitbit/Google: Die Fitbit Web API wird laut [Überblick zur neuen Google Health API](https://tryterra.co/blog/everything-you-need-to-know-about-google-health-new-api) durch die Google Health API (health.googleapis.com/v4) ersetzt, Abschaltung der alten API im September 2026 angekündigt. Alle Bereiche gelten als eingeschränkt (Restricted) und brauchen eine Datenschutz- und Sicherheitsprüfung durch Google, ohne feste Bearbeitungszeit. Bestehende Tokens gelten nicht weiter, Nutzer müssen neu zustimmen.
- Konsequenz: Server-Adapter für Garmin und Google Health sind mit Hürden verbunden (Antrag, Prüfung, ggf. Gebühren). Der Weg über die App (Health Connect/Apple Health) hat diese Hürden nicht und kommt zuerst. Server-Adapter sind optional und liegen beim Verein bzw. Spieler: Zugangsdaten (Client-ID/Secret) trägt der Verein in seiner Konfiguration ein, Tokens gehören dem Spieler und sind verschlüsselt gespeichert. Ohne Adapter läuft alles weiter, Ersatz ist manuelle Eingabe oder Datei-Import (FIT/GPX/CSV).

**Datenmodell-Erweiterung (Entwurf, erst ab V2):**
```sql
data_connections(id, player_id, provider, status, scopes, token_encrypted NULL, consent_id, created_at, revoked_at)
-- provider: apple_health | health_connect | garmin | google_health | manual_import
metric_samples(id, player_id, source_connection_id, metric, value, unit, measured_at, imported_at)
-- metric: resting_hr | hrv | sleep_duration | steps | active_minutes | workout_load ...
```
Alles hängt an `player_id`. Rohdaten werden sparsam gehalten (Tageswerte, nur was ACWR und Wellness brauchen), Löschung beim Widerruf.

**Datenschutz (Pflicht):**
- Gesundheitsdaten sind besondere Kategorien nach DSGVO Art. 9. Verarbeitung nur mit ausdrücklicher, freiwilliger Einwilligung pro Spieler und pro Zweck (`consents`), jederzeit widerrufbar, Widerruf stoppt Sync und löscht die Daten.
- Bei Kindern unter der Altersgrenze (Standard 16) willigen die Eltern ein. Bei Jugendlichen darüber entscheidet der Spieler selbst, Eltern bekommen keinen Einblick ohne dessen Opt-in.
- Freiwilligkeit: Kein Nachteil bei Nichtteilnahme. Trainer sehen nur aggregierte Belastungs- und Wellness-Werte, keine Rohdaten und keine Medizindetails, sofern der Spieler nichts anderes freigibt.
- Der Datenschutz-Check (DSFA, Auftragsverarbeitung, Löschkonzept, Anbieterbedingungen von Apple/Google/Garmin) ist Pflicht vor dem ersten echten Verein und vor Aktivierung dieser Funktion. Die App muss die Store-Vorgaben für Gesundheitsdaten erfüllen (Apple HealthKit-Regeln, Google Play Health-Connect-Deklaration).
- Kein Verkauf, keine Werbung, keine Weitergabe an Dritte, Zweckbindung ans Training.

## 6. Entscheidungen und Offenes
- Entschieden: Stack (Drizzle als ORM), Altersgrenze 16 konfigurierbar, Rolle `squad_manager` (Kaderverantwortlicher), Trainer beantragen Wechsel, hockey.web-API für Spielberichte (V2), Datenschutzprüfung vor echtem Verein.
- Entschieden: Offene Zusagen/Helferdienste werden beim Teamwechsel neu verteilt. Entschieden: Ausfallmeldung nur als "nicht verfügbar bis Datum".  Offen: hockeydata-API-Schlüssel beantragen, prüfen ob Spielberichte abrufbar sind, Nutzungsbedingungen, Zuordnung der Berichte zu Spielern.
- Entschieden (Nico, 08.12.): Fitnessdaten-Sync ist Zukunftsplan ab V2/V3 (5c). Apple Health/Health Connect nur über die geplante Smartphone-App, Garmin/Fitbit zusätzlich serverseitig. Offen: App-Technik, Reihenfolge der Anbieter, Antrag bei Garmin und Google erst bei Umsetzung, Datenschutz-Check inkl. Einwilligungstexte.
