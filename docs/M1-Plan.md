---
name: OpenHockey M1 Plan (Engineering Review)
status: Entscheidung getroffen (Nico, 2026-12-08: nur E-Mail, Push in M2), umgesetzt in PR 6
date: 2026-12-08
---

# M1 Spieltag: Engineering-Review und Plan

Geprüft: `V1-Architektur-Konzept.md` (Abschnitt "M1 Spieltag"), `M0-Plan.md` und der M0-Code auf `main` (Rechtekern, Schema, AuthGuard, Better Auth).
Ziel laut Konzept: Dummy-Spieltag durchspielbar. Termine anlegen, Zu- und Absagen, Benachrichtigungen, Elternansicht mit Kinder-Wechsel, Konten durch den Admin anlegen.

## 1. Scope-Check

Das ist realistisch, wenn Push und Helferdienste nicht dazugehören. Empfohlener Schnitt:

**Drin:** Termine (anlegen, ändern, absagen, Serie), Zusagen mit Stellvertretung, Teamübersicht für Trainer, Benachrichtigungen per E-Mail, Konten und Einladungen durch den Admin, Weboberfläche für alles davon (Mobil zuerst).
**Raus (M2):** Web Push und PWA-Installierbarkeit, Helferdienste, Fahrgemeinschaften, Ausfallmeldung "nicht verfügbar bis ca. Datum", Teamwechsel-Oberfläche, Erinnerungs-Mails vor Terminen.

Grund: Push braucht VAPID-Schlüssel, Service Worker und Abo-Verwaltung und ist ohne echtes Gerät kaum testbar. E-Mail trägt den Spieltag genauso und nutzt dieselbe Benachrichtigungstabelle. Push wird später nur ein zweiter Kanal.

## 2. Befunde

[KRITISCH] (Sicherheit 9/10) `can(rsvp:answer)` prüft nur "ist das mein Kind", nicht "gehört das Kind zum Team dieses Termins". Ein Elternteil könnte für das eigene Kind auf Termine fremder Teams im Verein zusagen und damit Zusagelisten verfälschen.
Fix: Resource `event` bekommt `playerId` und `playerTeamIds`; `rsvp:answer` verlangt, dass der Spieler am Terminstart Mitglied des Termin-Teams ist (aus `team_memberships` mit Zeitraum). Test: Kind in U11, Termin in U13 wird abgelehnt.

[KRITISCH] (Sicherheit 9/10) Wer darf sehen, wer zugesagt hat? Aktuell ungeklärt. Entscheidung: Trainer, Teamverantwortliche und Admins sehen Namen und Status je Team. Eltern sehen nur ihre eigenen Kinder und die Zahlen (ja/nein/vielleicht/offen) ohne Namen. Neue Aktion `rsvp:view`, zusammen mit `visible*()` im selben Modul, mit Test auf Übereinstimmung.

[KRITISCH] (Korrektheit 8/10) Audit-Eintrag muss in derselben Transaktion wie die Änderung stehen (Regel aus M0, bisher nicht erzwungen). Fix: ein einziger Schreibweg `write(db, actor, action, subject, fn)`, der Transaktion, Rechteprüfung gegen `WRITE_ACTIONS` und Audit zusammen erledigt. Kein Controller schreibt direkt.

[KRITISCH] (Sicherheit 8/10) Konten durch den Admin: Neue Konten haben ohne Rolle oder Verknüpfung keinen Zugang (`clubsOfUser` leitet das aus Rollen ab), das ist gut. Risiko ist die Einladung: Passwort darf nie per Mail stehen. Fix: Konto wird ohne Passwort angelegt, die Einladung ist der Passwort-setzen-Link (gleicher Token-Weg wie Passwort-vergessen, 7 Tage gültig). Existiert die E-Mail schon (Elternteil mit Kindern in zwei Vereinen), wird kein zweites Konto angelegt, sondern nur die Verknüpfung im eigenen Verein; die Antwort an den Admin verrät nicht, ob das Konto schon existierte.

[INFO] (Korrektheit 8/10) Zusage setzen ist ein Upsert (`ON CONFLICT (event_id, player_id)`), damit doppelte Klicks und zwei Elternteile gleichzeitig keinen Fehler und keine Dopplung erzeugen. Letzte Antwort gewinnt, `answered_by` und `answered_at` zeigen wer.

[INFO] (Korrektheit 8/10) Zusagen zu abgesagten oder vergangenen Terminen werden abgelehnt (409). Trainer dürfen für Spieler nachtragen (`rsvp:answer` für Trainer), das fehlt im Rechtekern und kommt dazu, mit Vermerk im Audit.

[INFO] (Korrektheit 7/10) Zeitzone: API nimmt ISO-Zeit mit Offset, speichert `timestamptz`, Web zeigt in `clubs.timezone`. Terminserien (z. B. wöchentlich Di 17:30) werden beim Anlegen in Einzeltermine mit gemeinsamer `series_id` aufgelöst, Rechenweg über die Vereins-Zeitzone, damit die Uhrzeit nach Zeitumstellung gleich bleibt. Kein RRULE, ändern gilt pro Einzeltermin, "ab hier alle" kommt später.

[INFO] (Wartbarkeit 8/10) Benachrichtigungen über eine Tabelle `notifications` (Outbox: user, Art, Daten, Status) und einen kleinen Worker im API-Prozess, der mit `FOR UPDATE SKIP LOCKED` abholt und per SMTP sendet. Fehlerhafte Mails werden mit Zähler wiederholt, nicht verloren. Ereignisse werden in derselben Transaktion wie die Terminänderung eingereiht. Empfänger: Eltern bzw. selbstständige Spieler im Team, nur mit `can_view_schedule`, Trainer bei Terminänderung nicht.

[INFO] (Sicherheit 7/10) Mailtexte enthalten keine Gesundheitsdaten und bei Kindern nur den Vornamen. Abmelden von Mails: Einstellung pro Nutzer (`notify_email`), Standard an.

[INFO] (Wartbarkeit 7/10) OpenAPI: Zod-Schemas aus `packages/shared` für alle neuen Bodies, damit Web und API dieselben Typen nutzen (M0-Regel).

## 3. Entscheidung (Nico): nur E-Mail, Push in M2

Benachrichtigungen in M1 nur per E-Mail (empfohlen, Push in M2) oder gleich mit Web Push und installierbarer PWA. Die Umsetzung läuft zunächst mit der Empfehlung; Push wäre eine Ergänzung, kein Umbau.

## 4. Architektur (ASCII)

```
Web (Next.js)  --REST-->  API  --write()-->  Postgres
  Termine, Zusagen          |  Rechte: can()   events, rsvps, audit_log,
  Admin: Konten             |                  notifications (Outbox)
                            +-- Worker (SKIP LOCKED) --SMTP--> Eltern/Spieler
```

Neu in der API: `POST/PATCH /events`, `POST /events/:id/cancel`, `PUT /events/:id/rsvp?player=`, `GET /events/:id/rsvps`, `GET /me/events` (alle Kinder, sortiert), `POST /admin/users` (Konto + Einladung), `POST /admin/players/:id/parents`.

## 5. Tests

- Rechtekern (Vitest): Fälle aus Abschnitt 2, insbesondere Team-Zugehörigkeit bei `rsvp:answer`, `rsvp:view` pro Rolle, Übereinstimmung `can()` und `visible*()`, fremder Verein.
- API-Integration gegen Postgres: Termin anlegen, ändern, absagen erzeugt je eine Benachrichtigung pro Empfänger; Zusage Upsert; Zusage auf abgesagten Termin 409; Serie über Zeitumstellung behält Uhrzeit; Einladung setzt Passwort und Login klappt; Konto-Anlage ohne Admin-Recht 403; Audit-Eintrag je Schreibaktion.
- Ende-zu-Ende "Dummy-Spieltag": Admin legt Konto an, Trainer legt Spiel an, Eltern sagen für beide Kinder zu, Trainer sieht Liste, Spiel wird abgesagt, Mails liegen im Outbox-Testpostfach.

## 6. Nicht in M1

Push, Helferdienste, Fahrgemeinschaften, Ausfallmeldung, Teamwechsel-Oberfläche, Erinnerungen, Kalender-Export (iCal), "ab hier alle" bei Serien.

## 7. Ausfallrisiken

- SMTP nicht erreichbar: Benachrichtigungen bleiben in der Outbox, Wiederholung mit Zähler, Admin sieht Fehlerstand in der Konten-Seite.
- Falsche Zeitzone des Vereins: Seed setzt Europe/Berlin, Anlegen eines Vereins verlangt sie.
- Einladungslink abgelaufen: Admin kann neu einladen, Passwort-vergessen funktioniert ebenfalls.

## 8. Reihenfolge

1. Schema-Migration (`series_id`, `notifications`, `notify_email`, Einladung) + Rechtekern-Änderungen mit Tests
2. `write()`-Helfer mit Audit, Termin-Endpunkte
3. Zusage-Endpunkte
4. Benachrichtigungs-Outbox und Worker
5. Admin: Konten und Einladung
6. Web: Terminliste, Zusage-Buttons mit Kinderwechsel, Trainerübersicht, Admin-Seite
7. Dummy-Spieltag-Test, README, Doku

## 9. Umsetzungsstand und Abweichungen

Umgesetzt wie geplant: Rechtekern (`rsvp:answer` prüft Teamzugehörigkeit zum Terminbeginn, `rsvp:view_names`, `user:invite`), `writeWithAudit()` als einziger Schreibweg, Termine (Einzel und wöchentliche Serie), Zusagen (Upsert, Trainer tragen nach), E-Mail-Outbox mit Worker, Admin-Konten mit Einladungslink (7 Tage), Weboberfläche (Termine, Zusagen, Termin anlegen und ändern, Verwaltung).
Abweichungen und Hinweise:
- Wegen der Zeitzone gibt es in `packages/shared` `localToUtc`, `utcToLocal`, `addDaysKeepLocalTime` (getestet über beide Zeitumstellungen). Die Web-App nimmt dafür `@openhockey/shared` als Abhängigkeit.
- Einstellung "E-Mails abbestellen" liegt direkt auf der Startseite (`PATCH /me/settings`), ohne Audit, da nur die eigene Zeile.
- Mehrere Vereine pro Konto: API kennt `X-Club-Id`, die Weboberfläche nutzt noch den einzigen Verein. Umschalter folgt, wenn ein Konto in zwei Vereinen ist.
- Echter Browser-Durchlauf (Trainer legt an, Eltern sagen zu, Admin lädt ein, Absage) lief gegen API, Web und lokales Postgres. Docker Compose weiterhin nicht gestartet (kein Docker in der Cloud-Umgebung). `docker/web.Dockerfile` kopiert jetzt `packages/shared` mit, das ist ungetestet.
- Nicht automatisiert: Web-Tests und der Browser-Durchlauf sind nicht in der CI.

**Nachtrag Sicherheit (/security-review, 08.12.):** Bestehende Konten werden nicht mehr direkt mit einem Verein verknüpft. `POST /admin/users` legt für sie nur eine offene Einladung an (`club_invitations`, Token nur als Hash, 7 Tage). Rollen und Kinder gelten erst, wenn die Person unter `/invite` angemeldet bestätigt (`POST /invitations/accept`). Der Admin sieht bis dahin nur seine eigene Eingabe (E-Mail, Name), keine Kontodaten, und die Antwort bleibt gleich. Neue Konten entstehen jetzt samt Rollen in einer Transaktion (kein Konto ohne Rollen, kein 500 bei gleichzeitigem Anlegen derselben E-Mail).
