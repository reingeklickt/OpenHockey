---
name: OpenHockey M2 Plan (Engineering Review)
status: Umgesetzt (Nico, 08.12.: Push nach M3)
date: 2026-12-08
---

# M2 Teamalltag: Engineering-Review und Plan

Geprüft: `V1-Architektur-Konzept.md` (M2, Abschnitt 2 Datenmodell, 5b Adapter-Grundsatz), `M1-Plan.md` und der Code auf `main` nach M1 (Rechtekern, `writeWithAudit`, Outbox, AuthGuard mit `X-Club-Id`).
Ziel: Alltag rund um den Spieltag abdecken: Helferdienste, Fahrgemeinschaften, Ausfallmeldung, Teamwechsel mitten in der Saison, Vereins-Umschalter.

## 1. Scope-Check

**Drin:** Ausfallmeldung ("nicht verfügbar bis ca. Datum"), Helferdienste (Aufgaben pro Termin, Eintragen, Austragen), Fahrgemeinschaften (Fahrer bietet Plätze, Eltern buchen für das eigene Kind), Teamwechsel (Antrag durch Trainer, Entscheidung durch Kaderverantwortliche, Neuverteilung), Vereins-Umschalter in der Weboberfläche, je mit Rechtekern, Audit, Tests.
**Raus (M3):** Web Push und installierbare PWA, Erinnerungs-Mails vor Terminen, Saison-Rollover, Kalender-Export, Mails zu Helfer- und Fahrtänderungen.

Grund für den Schnitt: Push braucht VAPID-Schlüssel, Service Worker und echte Geräte zum Prüfen. Es ist ein zweiter Kanal auf derselben Outbox und lässt sich ohne Umbau nachziehen. Der Rest oben ist ein zusammenhängendes Stück mit gemeinsamem Rechtekern.

## 2. Befunde

[KRITISCH] (Sicherheit 9/10) Ausfallmeldung ist Gesundheitsnähe (DSGVO Art. 9, auch ohne Diagnose). Entscheidung von Nico: nur "nicht verfügbar bis ca. Datum". Darum gibt es im Schema kein Freitextfeld und kein Wort wie "verletzt". Sichtbar für Trainerstab des Teams, Admin und Kaderverantwortliche, für Eltern nur beim eigenen Kind und nur mit `can_view_injury_notice`. In Zusagelisten, Mails und Teamübersichten, die Eltern sehen, taucht sie nicht auf. Test: fremdes Elternteil, anderes Team und fremder Verein sehen nichts.

[KRITISCH] (Sicherheit 8/10) Helferdienste: Wer sich einträgt, muss zum Team des Termins gehören (Trainerstab, Eltern oder Spieler mit Mitgliedschaft zum Terminbeginn) und bei Eltern `can_view_helper_tasks` haben. Sonst könnte jedes Konto im Verein Dienste fremder Teams blockieren.

[KRITISCH] (Korrektheit 9/10) Plätze begrenzen unter Parallelität. Zwei Eltern tragen sich gleichzeitig in den letzten Platz ein. Fix: Eintragen in einer Transaktion mit `SELECT ... FOR UPDATE` auf der Aufgabe, dann zählen, dann einfügen. Unique `(task_id, user_id)` verhindert Doppeleintrag. Gleiches Muster für freie Plätze einer Fahrgemeinschaft. Test mit parallelen Anfragen.

[KRITISCH] (Sicherheit 8/10) Fahrgemeinschaften: Eltern anderer Kinder sehen nur Fahrer, Abfahrtsort, Zeit und freie Plätze, keine Namen der Mitfahrer. Namen der Mitfahrer (Vornamen) sehen Fahrer, Trainerstab und Admin. Buchen darf nur, wer für das Kind zusagen darf (gleiche Regel wie `rsvp:answer`, inklusive Team-Zugehörigkeit zum Terminbeginn).

[KRITISCH] (Korrektheit 9/10) Teamwechsel muss atomar sein: Mitgliedschaft im alten Team beenden, im neuen beginnen, künftige Zusagen und Helferdienste für das alte Team freigeben, Fahrten bereinigen, Audit, alles in einer Transaktion. Ohne das entsteht ein Spieler in zwei Teams oder eine Zusage, die ins Leere läuft. Ausschlusszwang aus Migration 0001 verhindert Überschneidung im selben Team, nicht im anderen. Darum prüft die Entscheidung selbst, dass die Mitgliedschaft im Ausgangsteam zum Wirkungszeitpunkt aktiv ist.

[KRITISCH] (Sicherheit 8/10) Trainer beantragen, nur Kaderverantwortliche (und Admin) entscheiden. Wer den Antrag stellt, wird im Antrag festgehalten. Antrag für Team, in dem man nicht Trainer ist, wird abgelehnt (404, keine Existenzhinweise). Doppelte offene Anträge pro Spieler und Zielteam gibt 409.

[INFO] (Korrektheit 8/10) Neuverteilung ("Zusagen/Helferdienste neu verteilen", Entscheidung Nico): Ab dem Wirkungszeitpunkt werden Zusagen des Spielers zu künftigen Terminen des alten Teams gelöscht, Helfereinträge `für diesen Spieler` freigegeben, Mitfahrten des Spielers entfernt. Die Termine des neuen Teams sind für den Spieler automatisch "offen" (keine Zeile = offen). Vergangene Zusagen bleiben als Historie. Eltern bekommen eine Mail "Teamwechsel", Trainer beider Teams sehen es in der Oberfläche.
Helfereinträge hängen dafür am Spieler (`for_player_id`), nicht nur am Konto. Eintrag ohne Spielerbezug (Trainerstab, Admin) bleibt unberührt.

[INFO] (Korrektheit 8/10) Vereins-Umschalter: `AuthGuard` wirft bei mehreren Vereinen ohne Header einen 400, dadurch scheitert auch `/me`. Fix: Konto mit mehreren Vereinen bekommt ohne Header einen leeren Kontext (`/me` funktioniert und liefert die Vereinsliste mit Namen), alle anderen Endpunkte antworten dann mit 400 "Verein wählen". Web speichert die Wahl lokal und sendet `X-Club-Id`. Zugang wird weiterhin serverseitig aus Rollen und Verknüpfungen abgeleitet, der Header erweitert nichts.

[INFO] (Wartbarkeit 8/10) Rechtekern bleibt eine Quelle: neue Aktionen `helper:view`, `helper:signup`, `helper:manage`, `carpool:offer`, `carpool:join` in `can()`, Schreibaktionen in `WRITE_ACTIONS`. Eine Hilfsfunktion "gehört zum Team des Termins" ersetzt Duplikate.

[INFO] (Korrektheit 7/10) Ausfallmeldung ersetzt die vorige (eine aktive je Spieler), Löschen ist Setzen von `cleared_at`. Ein abgelaufenes Datum gilt automatisch als beendet. Datum "bis" in Vereins-Zeitzone als Kalendertag (`date`), kein Zeitpunkt.

[INFO] (Wartbarkeit 7/10) Mailtexte: nur ein neuer Typ, `player_transferred`. Keine Mail zu Helfer- und Fahrtänderungen in M2.

## 3. Datenmodell (Migration 0003)

```
availability_notices(id, player_id, until_date, created_by, created_at, cleared_at NULL)   -- eine aktive je Spieler (partieller Unique)
helper_tasks(id, event_id, kind text, slots int, note, created_by)
helper_signups(task_id, user_id, for_player_id NULL, created_at)                            -- unique(task_id, user_id)
carpools(id, event_id, driver_user_id, seats int, departure_place, departs_at, note)
carpool_riders(carpool_id, player_id, requested_by)                                        -- unique(carpool_id, player_id)
transfer_requests += created_at, effective_at, note
```

## 4. API

- `PUT /players/:id/availability {until: "YYYY-MM-DD"}`, `DELETE /players/:id/availability`, `GET /teams/:id/availability` (Trainerstab, Admin, Kader)
- `GET /events/:id/helpers`, `POST /events/:id/helpers {kind, slots, note}`, `DELETE /helpers/:taskId`, `PUT /helpers/:taskId/signup?player=`, `DELETE /helpers/:taskId/signup`
- `GET /events/:id/carpools`, `POST /events/:id/carpools`, `DELETE /carpools/:id`, `PUT /carpools/:id/riders?player=`, `DELETE /carpools/:id/riders?player=`
- `POST /transfer-requests {playerId, toTeamId, note}`, `GET /transfer-requests`, `POST /transfer-requests/:id/decide {approve, effectiveAt?}`
- `GET /me` liefert zusätzlich `clubs: [{id, name}]`.

## 5. Architektur

```
Web  --X-Club-Id-->  API  --writeWithAudit()-->  Postgres
 Umschalter           can(): helper:*, carpool:*,     helper_*, carpools, availability_notices,
 Helfer/Fahrten/      availability:*, transfer:*      transfer_requests (+ Neuverteilung in einer Tx)
 Ausfall/Wechsel                                      notifications (player_transferred)
```

## 6. Tests

- Rechtekern: Helfer- und Fahrt-Aktionen je Rolle (Team-Zugehörigkeit, Flags, fremder Verein), Ausfallmeldung (Sichtbarkeit je Rolle).
- API-Integration: letzter Platz parallel (nur einer gewinnt), Eintrag fremdes Team 403, Ausfallmeldung ersetzen und löschen, Eltern ohne `can_view_injury_notice` sehen nichts, Fahrt Mitfahrernamen nur für Fahrer und Trainerstab, Teamwechsel (Antrag nur Trainer, Entscheidung nur Kader, atomar, Zusagen und Helfereinträge frei, Mail an Eltern), Mehrvereins-Konto mit Header.
- Web: Typecheck und Build in der CI. Browser-Tests folgen mit dem Playwright-PR.

## 7. Ausfallrisiken

- Zwei Entscheidungen gleichzeitig über denselben Antrag: Statuswechsel mit `WHERE status='requested'`, die zweite Anfrage bekommt 409.
- Fahrer löscht Fahrt mit Mitfahrern: Löschen nur ohne Mitfahrer oder durch Trainerstab, sonst 409 (Eltern wissen sonst nichts von der Absage).
- Zeitumstellung: `until_date` ist Kalendertag, `departs_at` ist `timestamptz` wie Termine.

## 8. Reihenfolge

1. Schema-Migration und Rechtekern mit Tests
2. Ausfallmeldung, Helferdienste, Fahrgemeinschaften (API und Tests)
3. Teamwechsel (API, Neuverteilung, Mail, Tests)
4. AuthGuard und `/me` für den Vereins-Umschalter
5. Weboberfläche
6. Doku, README, Seed um Helferdienste erweitern

## 9. Umsetzungsstand und Abweichungen

Umgesetzt wie geplant, inklusive Weboberfläche (Event-Seite mit Helferdiensten, Fahrten, Ausfallmeldung; Seite `/transfers`; Vereins-Umschalter in der Navigation).
Hinweise:
- Rechtekern: `carpool:join` nutzt dieselbe Regel wie `rsvp:answer`. `carpool:view_riders` regelt, wer Mitfahrernamen sieht. Squad-Rolle darf den Helferplan nur ansehen.
- Echter Browser-Durchlauf (Trainer legt Dienst an, Eltern tragen sich ein, melden Ausfall, bieten Fahrt an) gegen API, Web und lokales Postgres lief durch; nicht in der CI (kommt mit dem Playwright-PR).
- Nicht in M2: Mails zu Helfer- und Fahrtänderungen, Push (M3), Saison-Rollover.
- `/me` liefert `clubs`, `activeClubId`, `canTransfer`. Bei mehreren Vereinen ohne `X-Club-Id` ist der Kontext leer, andere Endpunkte antworten 400.
