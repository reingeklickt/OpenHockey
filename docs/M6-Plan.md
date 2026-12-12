---
name: OpenHockey M6 Plan (Engineering Review)
status: Freigegeben (Nico, 12.12.: D1 = A, Vereinsschalter, Standard aus)
date: 2026-12-12
---

# M6 Kalender-Abo (iCal): Engineering-Review und Plan

Geprüft: `M5-Plan.md` D3 ("Kalender-Abo je Konto mit geheimem, widerrufbarem Link", kommt in M6), `M4-Plan.md:136` (eigenes Datenschutzthema wegen geheimer Abo-Links), der Code auf `main` 9fb0382 (nach PR 37) plus PR 38 (offen, `eventPath()` in `push.ts`, Migration 0008).
Ziel: Eltern, Spieler und Trainer sehen die Termine ihrer Teams in ihrem eigenen Kalender (Google, Apple, Outlook), ohne die App zu öffnen. Absagen und Verschiebungen kommen dort von selbst an.
Durchgeführt mit GStack `/plan-eng-review` (im Cloud-Thread installiert, `~/.claude/skills/gstack`). Fragen an Nico laufen über eine Entscheidungskarte statt über den interaktiven Fragedialog des Skills. Kein Outside Voice (kein Codex in der Cloud).

## 0. Wichtigste Befunde vorab

[KRITISCH] (Sicherheit 9/10) Kalender-Apps rufen ohne Anmeldung ab. Google Kalender holt die Datei von Google-Servern, ohne Cookie und ohne Header. Die einzige Sicherung ist ein geheimer Teil in der Adresse. Wer den Link hat (weitergeleitet, im Proxy-Log, im geteilten Familienkalender), sieht Ort und Zeit der Termine eines Kindes. Darum: Token mit 256 Bit Zufall, in der DB nur als SHA-256-Hash (wie `club_invitations`, `admin.controller.ts:18`), jederzeit widerrufbar und neu erzeugbar auf `/me`, Inhalt ohne Kindernamen, Rechte bei jedem Abruf neu geprüft.

[KRITISCH] (Korrektheit 9/10) Rechte müssen beim Abruf gelten, nicht beim Anlegen. Ein Elternteil, dessen Kind das Team verlässt, das 16 wird (`parentMayAct`, `permissions.ts`) oder dessen Verknüpfung gelöscht wird, darf ab dann nichts mehr sehen. Deshalb lädt der Abruf jedes Mal `loadActorContext(db, userId, clubId)` (wie `auth.guard.ts:30`) und filtert mit `visibleTeamIds` (`permissions.ts:162`). Kein Zwischenspeicher der Rechte.

[WICHTIG] (Korrektheit 8/10) "Konto löschen" entfernt das Konto nicht, es anonymisiert die Zeile `users` (`privacy.controller.ts:283`). Ein Fremdschlüssel mit `ON DELETE CASCADE` reicht deshalb nicht. `deleteMe` muss die Abos ausdrücklich löschen, wie es `push_subscriptions` schon tut (`privacy.controller.ts:274`).

[WICHTIG] (Wartbarkeit 8/10) Zwei Wege zur selben Terminliste. `GET /me/events` (`events.controller.ts:213-258`) baut die Liste "kommende Termine aller sichtbaren Teams" selbst. Wenn der Feed das nachbaut, weichen beide bei der nächsten Regeländerung auseinander (Red Flag 6). Die Abfrage zieht in eine Funktion `eventsForActor(db, actor, from, to, limit)` in `event-access.ts`, beide Stellen nutzen sie.

## 1. Scope-Check

**M6 (Vorschlag):**
1. Ein Abo-Link je Konto und Verein (`calendar_feeds`), erzeugen, neu erzeugen (alter Link stirbt sofort), widerrufen. Der Link wird nur einmal im Klartext gezeigt.
2. Öffentlicher Abruf `GET /api/calendar/<token>.ics` (über den vorhandenen Next-Rewrite `next.config.mjs:49`), Antwort `text/calendar`. Inhalt: Termine der sichtbaren Teams von heute minus 30 Tage bis heute plus 12 Monate, höchstens 1000.
3. Je Termin: Titel "Training U12", "Spiel U12", "Turnier U12" (abgesagt: "Abgesagt: Training U12" und `STATUS:CANCELLED`), Ort, Notiz und Link zur Terminseite (`eventPath()` aus PR 38 plus `?club=`). Keine Kindernamen, keine Zusagen, keine Helfer- oder Fahrernamen.
4. Bereich "Kalender-Abo" auf `/me`: Link erzeugen, kopieren, als `webcal://` öffnen, kurze Anleitung für Google/Apple/Outlook, "zuletzt abgerufen", widerrufen. Klarer Hinweis: "Wer diesen Link hat, sieht die Termine."
5. Datenschutz: Abos in der Auskunft (`/me/export`, nur Anlagedatum und letzter Abruf, nie der Token), Löschen beim Konto löschen, automatisches Löschen nach 180 Tagen ohne Abruf (im vorhandenen `purgeOld`-Takt).
6. Je nach D1: Schalter "Kalender-Abo erlauben" in den Vereinseinstellungen (`club_settings.calendar_feeds_enabled`).

**Raus (später):** eigene Dienste und Fahrten als eigene Kalendereinträge (D1 Option C), Zusagen aus dem Kalender heraus (geht mit iCal-Abos nicht), Abo nur für ein Kind oder ein Team (Filter), Kalender-Einladungen per Mail (`METHOD:REQUEST`), CalDAV.

**Komplexität [estimated]:** etwa 13 geänderte oder neue Dateien: `packages/db/src/schema.ts`, Migration 0009, `apps/api/src/calendar.controller.ts` (neu), `apps/api/src/calendar-feed.ts` (neu, reine Funktion Termine → ICS), `event-access.ts`, `events.controller.ts` (nutzt `eventsForActor`), `app.module.ts`, `privacy.controller.ts`, `notifications.ts` (`purgeOld`), Vereinseinstellungen (`app.controller.ts` bzw. Einstellungsseite), Web `lib/CalendarFeed.tsx` (neu) + `app/me/page.tsx`, `apps/api/package.json`. Dazu Tests (`calendar.test.ts`, E2E-Spec) und README. Zwei neue Bausteine (Controller, Feed-Builder). Die Komplexitätsschranke des Skills (8+ Dateien) greift, deshalb D1.

**Bibliotheken (Projektregel: etabliert statt Eigenbau):**
- `ical-generator` 11.1.4 [measured: `npm view ical-generator` am 12.12.], Lizenz MIT (AGPL-kompatibel), `engines.node` "22 || >=24" passt zu `engines.node >=22`. Keine Pflicht-Abhängigkeiten, Zeitzonen-Pakete sind nur optionale Peers. Kein eigenes Schreiben des Formats (Zeilenfaltung bei 75 Oktetten, Escaping von Komma/Semikolon, CRLF sind fehleranfällig). [Layer 1]
- Zeiten als UTC (`...Z`) statt `TZID` mit `VTIMEZONE`: Serien sind einzelne Zeilen (`events.controller.ts:85`), es gibt kein `RRULE`, also keine Wiederholung über die Zeitumstellung, die eine Zeitzone bräuchte. Jede Kalender-App rechnet UTC in die eigene Zeit um. Spart das optionale Paket `@touch4it/ical-timezones`. [Layer 1]
- Ratenbegrenzung: vorhandenes `@nestjs/throttler` (MIT, seit PR 33) mit einem zweiten, benannten Throttler. Keine neue Bibliothek.
- Tests: ICS-Prüfung über Text (UID, STATUS, Zeilenfaltung kommt aus der Bibliothek). Kein Parser als Testabhängigkeit nötig.

**Abrufverhalten der Kalender-Apps** (Recherche, keine Messung): Google aktualisiert Abos nach eigenem Takt (meist 8 bis 24 h, nicht steuerbar), Apple und Outlook beachten `X-PUBLISHED-TTL`/`REFRESH-INTERVAL`. Wir setzen 1 h. Folge für die Oberfläche: der Hinweis "Änderungen können in Google Kalender bis zu einem Tag dauern, die App ist immer aktuell".

## 2. Architektur

```
 Kalender-App (Google/Apple/Outlook)
   │  GET https://<WEB_URL>/api/calendar/<token>.ics   (ohne Cookie)
   ▼
 Next (Rewrite /api/:path*)  ──►  CalendarController.feed(token)
                                    1. Throttler "calendar": je Token-Hash 60/h  → 429
                                    2. SELECT calendar_feeds WHERE token_hash = sha256(token)   → sonst 404
                                    3. club_settings.calendar_feeds_enabled? (D1)               → sonst 404
                                    4. loadActorContext(userId, clubId); kein Bezug mehr zum Verein → Abo löschen, 404
                                    5. eventsForActor(actor, now-30d, now+12M, 1000)   (gemeinsam mit /me/events)
                                    6. buildFeed(events, club, webUrl) → ICS (ical-generator, UTC)
                                    7. ETag = sha256(ICS); If-None-Match gleich → 304
                                    8. last_fetched_at nur aktualisieren, wenn älter als 1 h
                                    9. 200 text/calendar; Cache-Control: private, max-age=900

 /me (angemeldet, AuthGuard)
   GET    /me/calendar-feed      → { exists, createdAt, lastFetchedAt, enabled }   (nie der Token)
   POST   /me/calendar-feed      → { url, webcalUrl }  einmalig; ersetzt bestehenden Token (Upsert je user+club)
   DELETE /me/calendar-feed      → 204
```

**Datenmodell (Migration 0009, nach 0008 aus PR 38):**
```
calendar_feeds
  id              uuid pk
  user_id         uuid not null → users.id on delete cascade
  club_id         uuid not null → clubs.id on delete cascade
  token_hash      text not null  unique
  created_at      timestamptz not null default now()
  last_fetched_at timestamptz
  unique (user_id, club_id)
club_settings.calendar_feeds_enabled boolean not null default false   (nur bei D1 = A)
```
Eigene Tabelle statt Spalte an `users`: ein Konto kann in mehreren Vereinen sein (`auth.guard.ts:36-44`), und der Abruf braucht den Verein ohne Header. `last_fetched_at` ist eine eigene Spalte, weil `purgeOld` danach filtert.

**Token:** `randomBytes(32).toString("base64url")` (43 Zeichen). `hashToken` zieht aus `admin.controller.ts:18` in eine kleine Datei `apps/api/src/secret-token.ts`, damit der Kalender keinen Controller importiert (Red Flag 7). Die Adresse enthält nur den Token, nicht Nutzer- oder Vereins-ID.

**Design-twice (neuer Baustein mit öffentlicher Schnittstelle):**
- Form A (gewählt): Token je Konto und Verein, Rechte beim Abruf aus dem Rechtekern. Eine Wahrheit für "was darf ich sehen" (`visibleTeamIds`), der Feed ist nur eine andere Darstellung von `/me/events`.
- Form B: Token je Team (öffentlicher Teamkalender, wie bei vielen Vereinsseiten). Einfacher und cachebar, aber ein Link pro Team wird zwangsläufig geteilt, lässt sich nicht pro Person widerrufen und zeigt Termine auch nach dem Austritt. Verworfen.
- Tiefe: A versteckt Rechte, Zeitfenster und Format hinter einer Route und drei `/me`-Aufrufen.

**Red Flags geprüft:** (6) zwei Wege zur Terminliste, behoben durch `eventsForActor`. (7) `hashToken` aus einem Controller importiert, behoben durch `secret-token.ts`. (2) Titel-Bausteine ("Training", "Spiel") stehen schon in `mail-texts.ts`; der Feed nimmt dieselbe Zuordnung (`TYPE_DE`, `mail-texts.ts:4`) statt einer zweiten Liste. Sonst keine.

**Realistischer Fehlerfall je neuem Pfad:**
- Link geleakt (weitergeleitete Mail, geteilter Familienkalender): Nutzer erzeugt neu, alter Link liefert sofort 404. "Zuletzt abgerufen" macht fremde Nutzung sichtbar.
- Kalender-App hämmert (falsch eingestellt, 1 Abruf/min): Throttler je Token 60/h, danach 429; ETag hält die Last klein.
- Kind wechselt das Team: nächster Abruf zeigt die neuen Termine, alte verschwinden (Rechte beim Abruf). Kalender-Apps entfernen Einträge, deren UID fehlt.
- Verein schaltet das Abo ab (D1 A): Abrufe 404, Tokens bleiben, beim Einschalten funktionieren die alten Links wieder. Bewusst, damit ein kurzes Abschalten nicht alle Abos zerstört.
- Instanz ohne öffentliche https-Adresse (lokal `http://localhost`): Google kann nicht abrufen. Die Oberfläche zeigt den Link trotzdem, README nennt die Einschränkung.

**Logs:** Der Token steht im Pfad und damit im Zugriffslog eines vorgeschalteten Reverse-Proxys (Caddy, nginx) des Betreibers. Nest und Next loggen keine Pfade (`main.ts`). README-Hinweis für Betreiber: Pfad `/api/calendar/` im Proxy-Log maskieren oder Log-Aufbewahrung kurz halten. Das ist bei allen Diensten mit Abo-Links so (Google, Outlook), die Gegenmaßnahme ist der Widerruf.

## 3. Codequalität

- `eventsForActor` ersetzt den Abfrageteil von `myEvents` (`events.controller.ts:217-225`); die Anreicherung mit Zusagen der Kinder bleibt in `myEvents`, der Feed braucht sie nicht. [estimated: etwa 10 Zeilen verschoben, 0 netto]. Bestehende Tests von `/me/events` (`api.test.ts`, `spieltag.test.ts`) sichern das ab. Unterschied, den die Funktion bewahren muss: `/me/events` filtert `endsAt >= now` ohne Obergrenze mit Limit 100, der Feed `startsAt >= now-30d` und `<= now+12M` mit Limit 1000. Darum `from`, `to`, `limit` als Parameter, keine weiteren Optionen.
- `buildFeed` ist eine reine Funktion (`Termine, Verein, webUrl, now → string`), getrennt vom Controller, damit sie ohne DB getestet wird.
- Fehlerfälle ausdrücklich: unbekannter, widerrufener und deaktivierter Token antworten gleich (404, leerer Körper), damit niemand die Existenz eines Abos erraten kann. Ungültiges Token-Format (nicht 43 Zeichen base64url) antwortet ohne DB-Abfrage 404.
- `POST /me/calendar-feed` mit Konto in mehreren Vereinen braucht den Vereinskontext (`requireActor`, wie überall). Ohne Kontext 400 wie bei allen anderen Routen.
- Audit: Anlegen, Neu-Erzeugen und Widerrufen schreiben `writeWithAudit` (`calendar:create`, `calendar:revoke`), Abrufe nicht (sonst Audit-Flut).
- Vorhandenes Muster für "Termin ist zu Ende" (`noticeWorthy`) gilt hier nicht, der Feed zeigt bewusst auch vergangene 30 Tage.

## 4. Tests

Framework: Vitest (`apps/api/package.json:9`) gegen echte Postgres-Test-DB, E2E mit Playwright (`apps/e2e`). Feste Uhr wie in `m5.test.ts`.

API (`apps/api/src/calendar.test.ts`), jeder Test fängt einen echten Fehler:
1. Erzeugen liefert URL einmal; DB enthält nur den Hash; zweites `GET /me/calendar-feed` enthält keinen Token.
2. Abruf liefert gültiges ICS: `BEGIN:VCALENDAR`, je Termin eine `UID:<eventId>@openhockey`, Zeiten mit `Z`, `X-PUBLISHED-TTL:PT1H`, Content-Type `text/calendar`.
3. Abgesagter Termin: `STATUS:CANCELLED` und Titel "Abgesagt: ...".
4. Keine Kindernamen: Vor- und Nachnamen der Fixture-Spieler kommen im Körper nicht vor.
5. Rechte beim Abruf: Elternteil sieht nur Teams des eigenen Kindes; nach Entfernen der Verknüpfung leer bzw. 404 und Abo gelöscht; Kind über der Altersgrenze (`parentProxyAgeLimit`) nicht mehr.
6. Mandanten: Token aus Verein A zeigt nie Termine aus Verein B, auch wenn das Konto in beiden ist.
7. Neu erzeugen: alter Token 404, neuer 200. Widerrufen: 404.
8. Gleiche Antwort für unbekannt, widerrufen, falsches Format, Verein abgeschaltet (D1 A).
9. Zeitfenster: Termin vor 31 Tagen fehlt, vor 29 Tagen ist da, in 13 Monaten fehlt.
10. ETag: zweiter Abruf mit `If-None-Match` liefert 304; nach Termin-Änderung wieder 200.
11. Throttler: 61. Abruf je Token in einer Stunde 429, anderer Token unbeeinflusst.
12. `last_fetched_at` wird höchstens einmal je Stunde geschrieben.
13. Konto löschen entfernt das Abo; `/me/export` enthält `calendarFeeds` mit Datum, ohne Token.
14. `purgeOld` löscht Abos ohne Abruf seit 180 Tagen (und nie abgerufene, älter als 180 Tage), jüngere bleiben.
15. `/me/events` unverändert nach dem Umbau (vorhandene Tests laufen grün).

Reine Funktion `buildFeed`: Komma, Semikolon und Zeilenumbruch in Ort/Notiz korrekt escaped; Notiz über 75 Zeichen gefaltet; Link enthält `?club=`.

E2E (`apps/e2e/tests/calendar.spec.ts`): Eltern-Konto erzeugt auf `/me` den Link, Link wird angezeigt und kopierbar, Abruf der URL liefert ICS mit dem Termin des Kindes, Widerrufen, danach 404. Mobil-Ansicht mit Screenshot.

Manuell (Checkliste in `docs/E2E-Tests.md` ergänzen): Abo in Google Kalender, Apple Kalender (iOS) und Outlook mit einer öffentlichen Test-Instanz; Absage erscheint durchgestrichen bzw. verschwindet.

## 5. Performance

[estimated] Ein Abruf: 1 Abfrage Token, 1 Einstellungen, `loadActorContext` (etwa 5 Abfragen wie bei jeder angemeldeten Anfrage), 1 Termine (Index `events_team_start_idx` auf `team_id, starts_at` vorhanden, `schema.ts:233`), ICS-Erzeugung im Speicher. Bei 300 Abos und Google-Takt von 8 h sind das unter 1 Abruf je Minute. Admins sehen alle Teams (`visibleTeamIds` = "all"), daher das Limit 1000. Der ETag spart Bandbreite, nicht Rechenzeit; das reicht in dieser Größenordnung.

## 6. Entscheidungen

- **D1 Umfang und Vereinsschalter: ENTSCHIEDEN (Nico, 12.12. 13:36 UTC) A "Mit Vereinsschalter, Standard aus".**
  - A (Empfehlung): Abo-Link je Konto plus Schalter "Kalender-Abo erlauben" in den Vereinseinstellungen, Standard aus. Grund: Datenschutz durch Voreinstellung (Art. 25 DSGVO); der Verein schaltet erst nach seiner Prüfung ein, passend zur offenen rechtlichen Prüfung vor dem ersten echten Verein. Etwa 13 Dateien.
  - B: Abo-Link ohne Vereinsschalter, für alle sofort nutzbar. Etwa 11 Dateien, gleicher Schutz des Links, aber der Verein kann es nicht abstellen.
  - C: wie A, zusätzlich eigene Dienste und Fahrten im Eintrag ("Dein Dienst: Kuchen", "Du fährst"). Mehr Nutzen am Spieltag, aber mehr Personenbezug im Link und etwa 15 Dateien.
- **Selbst entschieden (mit Begründung oben):** UTC statt Zeitzone; Token nur als Hash; ein Abo je Konto und Verein; kein Ablaufdatum, dafür Löschen nach 180 Tagen ohne Abruf; kein automatischer Widerruf bei "Passwort vergessen" (würde Abos ohne Not zerstören, der Widerruf ist ein Klick); Notiz wird mitgeliefert (Treffpunkt und Ausrüstung sind der Hauptnutzen), der Hinweis auf `/me` nennt das.

## 7. Abhängigkeiten und Reihenfolge

- PR 38 zuerst mergen (Migration 0008 und `eventPath()`); M6 setzt mit Migration 0009 darauf auf.
- PR 36 (M5-Plan) liegt noch offen; unabhängig.
- Ein PR für M6 (Bauen, dann `/review`, `/security-review`, `/qa`).

## 8. NOT in scope

Zusagen aus dem Kalender, CalDAV, Einladungen per Mail, Filter je Kind oder Team, Dienste/Fahrten als Einträge (außer D1 = C), Zeitzonen-Komponenten, öffentlicher Teamkalender (Form B).

## 9. Was es schon gibt

Rechtekern `visibleTeamIds`/`parentMayAct` (`packages/shared/src/permissions.ts:162`), `loadActorContext` (`packages/db/src/actor-context.ts`), Token-Hash-Muster (`admin.controller.ts:18`, `club_invitations`), Throttler (`app.module.ts:32`), Aufräum-Takt `purgeOld` (`notifications.ts:81`), Terminlink `eventPath()` (PR 38, `push.ts:73`), Auskunft/Löschung (`privacy.controller.ts:133`, `:217`).

## 10. Umsetzungsschritte

1. `secret-token.ts` (`hashToken`, `newToken`), `admin.controller.ts` darauf umstellen.
2. Schema + Migration 0009 (`calendar_feeds`, bei D1 A/C `club_settings.calendar_feeds_enabled`).
3. `eventsForActor` in `event-access.ts`, `myEvents` darauf umstellen, Tests grün.
4. `calendar-feed.ts` (`buildFeed`) mit `ical-generator` 11.1.4, Unit-Tests.
5. `calendar.controller.ts`: Abruf (Throttler, ETag, 404-Gleichheit, `last_fetched_at`) und `/me/calendar-feed` (GET/POST/DELETE, Audit).
6. `privacy.controller.ts`: Löschen in `deleteMe`, Auskunft in `exportMe`. `purgeOld`: 180-Tage-Regel.
7. Web: `lib/CalendarFeed.tsx` auf `/me`, Schalter in den Vereinseinstellungen (D1).
8. API- und E2E-Tests, README (Betreiber-Hinweis Proxy-Log, öffentliche https-Adresse nötig), `docs/E2E-Tests.md`.

## Completion Summary

- Scope Challenge: Komplexitätsschranke ausgelöst, D1 entschieden (A), Umfang wie vorgeschlagen.
- Architektur: 4 Befunde (2 kritisch, 2 wichtig), alle in den Plan aufgenommen.
- Codequalität: 1 Extraktion (`eventsForActor`), 1 Verschiebung (`hashToken`).
- Tests: 15 API-Fälle, 1 Unit-Block, 1 E2E, manuelle Gerätecheckliste.
- Performance: unkritisch, Limit 1000 und ETag.
- REALITY: premise-table pass (Belege mit Datei:Zeile, unverified=0); already-done pass (kein iCal-Code auf main 9fb0382); surface-check pass (`npm view ical-generator` 11.1.4 MIT); binding-decisions pass (M5 D3: M6, Hash, widerrufbar, ohne Kindernamen); numbers pass (gemessen bzw. [estimated] markiert); deferred-asks pass (kein Issue); pr-count pass (ein PR).
