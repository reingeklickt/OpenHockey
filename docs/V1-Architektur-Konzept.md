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

## 4. API-Struktur (Auszug)
- `GET /me` (Rollen, verknüpfte Kinder), `GET /me/children`
- `GET /players/:id/events?from&to` (Team-Wechsel für Eltern: ein Kind auswählen, Kalender zeigt dessen Teams)
- `GET/POST /teams/:id/events`, `PATCH /events/:id`
- `PUT /events/:id/rsvp?player=:id`
- `GET/POST /events/:id/helper-tasks`, `POST /helper-tasks/:id/signup`, `POST /helper-tasks/:id/swap`
- `GET/POST /events/:id/carpools`
- `POST /transfer-requests`, `POST /transfer-requests/:id/decide` (nur Kaderverantwortlicher)
- `POST /seasons/:id/rollover` (Kader übernehmen, aufrücken)
- `POST /players/:id/availability-notice`
- `GET /notifications`, `POST /push-subscriptions`
- `GET /players/:id/export`, `DELETE /players/:id` (DSGVO)

## 5. Roadmap
- **M0 Fundament:** Monorepo, Docker Compose, Auth, Datenmodell, Rechte-Funktionen mit Tests, Seed Dummy-Verein.
- **M1 Spieltag:** Termine, Zu-/Absagen, Benachrichtigungen, Elternansicht mit Kinder-Wechsel. Erfolgstest: Dummy-Spieltag durchspielbar.
- **M2 Helfer und Teamwechsel:** Helferdienste, Fahrgemeinschaften, Ausfallmeldung, Kaderwechsel und Saison-Rollover.
- **M3 (V2) Training und Spielberichte:** Trainingspläne, Wellness-Check-in, hockey.web-Spielberichte (nach Klärung der Schnittstelle).
- **V3:** Tests, ACWR, medizinische Daten. **V4:** Ernährung, Volljährigkeits-Opt-in-Oberfläche, Vereinsverwaltung.

## 5a. Konfiguration pro Verein
Externe Datenquellen (hockeydata-API) sind optional und gehören dem Verein: Jeder Verein beantragt seinen eigenen API-Schlüssel und hinterlegt ihn in den Vereins-Einstellungen (verschlüsselt gespeichert, nur Admin sichtbar). Ohne Schlüssel läuft OpenHockey vollständig, nur der Spielbericht-Import ist aus. Das Projekt selbst hält keinen zentralen Schlüssel.

## 5b. Grundsatz: Fremddienste nur über Adapter
Fremddienste werden ausschließlich über austauschbare Adapter angebunden, auch proprietäre Bezahl-APIs (zum Beispiel hockeydata). Der Kern kennt nur eine eigene, offene Schnittstelle (REST/OpenAPI) und hängt von keinem Hersteller ab. Zugangsdaten und API-Schlüssel gehören immer dem Verein und liegen in dessen Konfiguration. OpenHockey selbst hält keine Zugänge und keine zentralen Schlüssel. Bietet ein Hersteller seine Daten nur gegen Geld oder in proprietärer Form an, bleibt das Sache des Vereins, und OpenHockey läuft ohne den Adapter vollständig weiter. Der Import von Hand (CSV oder Eingabe) ist der Ersatzweg.

## 6. Entscheidungen und Offenes
- Entschieden: Stack (Drizzle als ORM), Altersgrenze 16 konfigurierbar, Rolle `squad_manager` (Kaderverantwortlicher), Trainer beantragen Wechsel, hockey.web-API für Spielberichte (V2), Datenschutzprüfung vor echtem Verein.
- Entschieden: Offene Zusagen/Helferdienste werden beim Teamwechsel neu verteilt. Entschieden: Ausfallmeldung nur als "nicht verfügbar bis Datum".  Offen: hockeydata-API-Schlüssel beantragen, prüfen ob Spielberichte abrufbar sind, Nutzungsbedingungen, Zuordnung der Berichte zu Spielern.
