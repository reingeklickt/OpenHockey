---
name: OpenHockey M5 Plan (Engineering Review)
status: Freigegeben (Nico, 12.12.: Umfang "Erinnerungen + Dienste", iCal in M6)
date: 2026-12-12
---

# M5 Erinnerungen und Dienste: Engineering-Review und Plan

Geprüft: `V1-Design-Dokument.md:28` ("Helfer- und Spieltagsdienste ... und Fahrgemeinschaften, mit Erinnerung und Tausch"), `V1-Architektur-Konzept.md:62` (`POST /helper-tasks/:id/swap`), `M4-Plan.md` Abschnitt 8 (schiebt Erinnerungen, Helfer-/Fahrt-Benachrichtigungen, Diensttausch und iCal nach M5), der Code auf `main` 3649be4 (nach PR 34/35).
Ziel: Ein Team kommt an einem Spieltag ohne WhatsApp-Nachfassen aus. Wer noch nicht zugesagt hat, wird erinnert, eingetragene Helfer werden erinnert, offene Dienste fallen dem Trainerstab rechtzeitig auf, und wer einen Dienst nicht schafft, gibt ihn sauber ab.
Durchgeführt mit GStack `/plan-eng-review` (im Cloud-Thread installiert). Fragen an Nico laufen über eine Entscheidungskarte statt über den interaktiven Fragedialog des Skills.

## 0. Wichtigste Befunde vorab

[KRITISCH] (Korrektheit 9/10) Heute gibt es keinen zeitgesteuerten Versand. Die Outbox kennt nur Zeilen, die eine Änderung in derselben Transaktion einreiht (`apps/api/src/notifications.ts:96`, Intervall 15 s, nur `runOnce` und `purgeOld`). Erinnerungen brauchen einen eigenen Planer, der Termine im Zeitfenster findet und genau einmal je Termin, Art und Startzeit einreiht, auch nach Neustarts und bei zwei laufenden API-Instanzen.

[KRITISCH] (Korrektheit 9/10) Stille Änderungen an Diensten und Fahrten. Belege:
- `apps/api/src/helpers.controller.ts:142-144`: Trainerstab trägt eine andere Person aus (`?user=`), die Person erfährt nichts.
- `apps/api/src/helpers.controller.ts:84`: Dienst wird gelöscht, eingetragene Helfer erfahren nichts.
- `apps/api/src/carpools.controller.ts:94-96`: Trainerstab löscht eine Fahrt mit Mitfahrern. Der Kommentar dort sagt selbst "die Eltern wüssten nichts von der Absage".
- `apps/api/src/carpools.controller.ts:138-141`: Fahrer trägt ein Kind aus, die Eltern erfahren nichts.
Das sind genau die Fälle, die am Spieltag zu "ich dachte, ich fahre mit" führen.

## 1. Scope-Check

**M5 (Vorschlag):**
1. Erinnerungen vor Terminen, per Planer im vorhandenen Worker:
   - "Zusage fehlt": an Eltern/Spieler, deren Kind zum Termin noch nicht geantwortet hat. Standard 48 h vorher.
   - "Dein Dienst": an eingetragene Helfer. Standard 24 h vorher.
   - "Offene Dienste": an den Trainerstab des Teams (ohne Trainerstab an die Admins, wie `helper_freed` seit PR 35), wenn noch Plätze frei sind. Standard 72 h vorher.
   - Vorlaufzeiten je Verein in `club_settings`, jede Art einzeln abschaltbar (0 = aus).
2. Benachrichtigungen bei Änderungen an Diensten und Fahrten (die vier Fälle aus Abschnitt 0), plus "Dienst wieder offen" an den Trainerstab, wenn sich jemand innerhalb von 72 h vor dem Termin austrägt.
3. Diensttausch als "Abgeben und Übernehmen" (siehe D2): Helfer bietet den eigenen Dienst an, eine berechtigte Person übernimmt ihn in einem Schritt, die abgebende Person bekommt Bescheid.
4. Persönlicher Schalter "Erinnerungen" (`users.notify_reminders`, Standard an) neben Mail und Push auf `/me`.

**In M6 (D3):** Kalender-Abo (iCal) je Konto mit geheimem, widerrufbarem Link.

**Raus (später):** Erinnerungen per SMS oder Messenger (Adapter-Grundsatz, eigener Plan), frei wählbare Erinnerungszeit je Person, Erinnerung an Fahrer (sie haben ihre Fahrt selbst angelegt), direkter Tausch zwischen zwei bestimmten Personen mit Annahme (siehe D2), Wochenübersicht per Mail.

Gründe für den Schnitt:
- Erinnerungen und die Änderungsmails nutzen dieselbe Outbox und dieselbe Empfängerlogik, ein PR hält die Regeln an einem Ort.
- Tausch ohne Benachrichtigung wäre wertlos, deshalb kommt er mit den Mails zusammen.
- iCal ist technisch klein, aber ein eigenes Datenschutzthema (geheimer Link, der den Plan eines Kindes zeigt). Darum eine eigene Entscheidung.

**Komplexität (geschätzt):** etwa 12 geänderte oder neue Dateien (DB-Schema + Migration 0007, `events.ts`, `notifications.ts`, `push.ts`, neuer `reminders.ts`, `helpers.controller.ts`, `carpools.controller.ts`, `app.controller.ts`/Einstellungen, `schemas.ts`, Web: Termin-Seite, `/me`, Vereinseinstellungen), ein neuer Dienst (`ReminderPlanner`). Mit iCal etwa 15 Dateien. Die Komplexitätsschranke des Skills (8+ Dateien) greift, deshalb D1.

**Bibliotheken (Projektregel: etabliert statt Eigenbau):**
- Zeitplanung: keine neue Bibliothek. `@nestjs/schedule` 12 (MIT) verlangt Nest 11, das Projekt läuft auf Nest 10 (`apps/api/package.json`). Der vorhandene `setInterval` im `NotificationWorker` (`notifications.ts:96`) reicht, die Genauigkeit von Minuten ist für Erinnerungen egal. Die Sicherheit kommt aus der Datenbank (Unique-Schlüssel), nicht aus dem Taktgeber.
- iCal (nur bei D3 = mit): `ical-generator` 11.1.4, MIT, Node 22 oder neuer (passt zu `engines.node >=22`). Kein eigenes Format-Schreiben (Zeilenfaltung, Escaping, Zeitzonen sind fehleranfällig).
- Zeitzonen: vorhandene Funktionen in `packages/shared/src/time.ts` (`utcToLocal`, `localToUtc`, `formatLocal`).

## 2. Architektur

```
 NotificationWorker (alle 15 s)                       Änderungen (REST)
   ├── runEmail / runPush (unverändert)               helpers.controller  ── unsignup(fremd), delete, release/take
   ├── purgeOld (stündlich)                           carpools.controller ── delete mit Mitfahrern, leave durch Fahrer
   └── ReminderPlanner.sweep() (alle 5 min)                    │
          │ 1. fällige Termine im Fenster suchen               │ enqueueServiceNotice(tx, ...)
          │ 2. INSERT reminder_runs ON CONFLICT DO NOTHING      │   (gleiche Tx wie die Änderung)
          │    RETURNING  → nur der Gewinner reiht ein          ▼
          └── 3. Empfänger bestimmen, Outbox-Zeilen ───► notifications (email | push)
                                                                │
                                              buildMail / buildPush (neue Arten)
```

Befunde und Festlegungen:

[KRITISCH] (Korrektheit 9/10) Genau einmal, auch bei Verschiebung. Neue Tabelle `reminder_runs (event_id, kind, starts_at, created_at)` mit Unique `(event_id, kind, starts_at)` und `ON DELETE CASCADE` am Termin. Der Planer fügt zuerst die Zeile ein (`ON CONFLICT DO NOTHING RETURNING`) und reiht nur ein, wenn er sie bekommen hat, alles in einer Transaktion. Zwei Instanzen oder ein doppelter Lauf erzeugen so keine Doppelmails. Wird ein Termin verschoben, ändert sich `starts_at`, und die Erinnerung für die neue Zeit läuft erneut. Die Tabelle enthält keine Personendaten, deshalb keine eigene Löschfrist nötig (sie fällt mit dem Termin).

[KRITISCH] (Korrektheit 8/10) Fenster statt Zeitpunkt. Der Planer sucht Termine mit `status = 'planned'` und `fällig ≤ now < starts_at - 2 h`. Fällig ist `starts_at - Vorlauf`, verschoben in die Ruhezeit-Regel unten. Damit holt er nach einem Ausfall der API nach, solange der Termin noch nicht zu nah ist, und schickt nie eine Erinnerung 10 Minuten vor Beginn. Termine, die innerhalb des Vorlaufs angelegt werden, bekommen keine "Zusage fehlt"-Erinnerung, wenn die `event_created`-Mail weniger als 12 h alt ist (über `events.created_at`, Spalte fehlt heute, siehe nächster Punkt).

[INFORMATIONAL] (8/10) `events` hat kein `created_at` (`packages/db/src/schema.ts:208-223`, nur `updated_at`). Spalte mit Default `now()` ergänzen; bestehende Zeilen bekommen den Migrationszeitpunkt, das ist unschädlich.

[KRITISCH] (Korrektheit 8/10) Ruhezeit. Ein Turnier um 06:00 Uhr ergäbe sonst eine Erinnerung um 06:00 Uhr zwei Tage vorher, ein Spiel um 22:00 Uhr eine Mail um 22:00 Uhr. Regel: Fälligkeit in Vereinszeit (`clubs.timezone`) auf das Fenster 08:00 bis 20:00 schieben, und zwar früher, nie später (06:00 wird zu 20:00 am Vortag). Reine Funktion `reminderDueAt(startsAt, leadHours, tz)` in `packages/shared/src/time.ts`, mit Tests über die Sommerzeitumstellung.

[KRITISCH] (Datenschutz 9/10) Empfänger nur über die vorhandenen Regeln. "Zusage fehlt" nutzt `eventRecipients` (`packages/db/src/events.ts:41`, Eltern unter Altersgrenze oder mit Opt-in, Spieler mit Login, Trainer nicht) und filtert danach auf Kinder ohne Zeile in `rsvps`. Ein Elternteil mit zwei Kindern, von denen eines geantwortet hat, wird nur für das andere erinnert (`children` enthält nur dieses). Kinder mit aktiver Ausfallmeldung, die den Termin abdeckt, werden übersprungen: die Familie hat schon Bescheid gegeben. Keine eigene, zweite Empfängerlogik.

[INFORMATIONAL] (8/10) Schalter. Erinnerungen gehen nur an Konten mit `notify_reminders = true` und folgen danach `notify_email`/`notify_push` wie alles andere (`enqueueEventNotifications`, `events.ts:69`). Die Änderungsmails aus Abschnitt 0 sind keine Erinnerungen, sondern persönliche Betroffenheit: sie folgen nur `notify_email`/`notify_push`. Sie gehören nicht in `SYSTEM_MAIL_KINDS` (`events.ts:158`), die gehen auch an Leute, die Mails abbestellt haben; das bleibt Einladungen und Admin-Hinweisen vorbehalten.

[INFORMATIONAL] (8/10) Push-Texte ohne Kindernamen, wie in M3 festgelegt (`push.ts:76`): "Zusage fehlt: Training U12, Do 18:00". Topic für Erinnerungen `pushTopic(eventId + ":" + kind)`, damit eine Erinnerung keine Terminänderung auf dem Gerät ersetzt und umgekehrt. TTL 6 h (eine Erinnerung nach dem Termin ist nutzlos).

[INFORMATIONAL] (7/10) Planer-Last begrenzen. Je Lauf höchstens 200 Termine je Art, sortiert nach Fälligkeit. Der Rest kommt im nächsten Lauf (5 min). Für einen Verein mit 20 Teams ist das weit mehr als nötig.

### Zwei Formen (design-twice)

**Form A (gewählt): Planer sucht fällige Termine.** Kein vorab geplanter Datensatz je Termin. Verschieben, Absagen, Kaderwechsel und Abmelden wirken automatisch, weil Empfänger erst zum Sendezeitpunkt bestimmt werden. Kosten: eine Abfrage alle 5 Minuten mit Index auf `events(starts_at)`.

**Form B (verworfen): Beim Anlegen eine Erinnerungszeile mit `send_at` in die Outbox.** Jede Änderung (Verschieben, Absagen, Zusage, Kaderwechsel, Abmelden, Austrag aus dem Dienst) müsste die geplanten Zeilen nachziehen. Das ist die Fehlerquelle, die M3 schon bei Push vermeiden wollte. Außerdem lägen Kindernamen wochenlang in der Outbox (Aufbewahrung `OUTBOX_RETENTION_MS`, `notifications.ts:20`).

### Diensttausch (bei D2 = "Abgeben und Übernehmen")

- Neue Spalte `helper_signups.offered_at` (NULL = nicht angeboten).
- `POST /helpers/:taskId/offer` (eigener Eintrag, Termin in der Zukunft, nicht abgesagt) setzt `offered_at`; `DELETE` nimmt das Angebot zurück.
- `POST /helpers/:taskId/take?from=<userId>&player=<id>`: unter `FOR UPDATE` auf die Aufgabe (wie `signup`, `helpers.controller.ts:115`) prüfen, dass der Eintrag noch angeboten ist und die übernehmende Person nicht schon eingetragen ist; dann alten Eintrag löschen, neuen anlegen, beides in einer Transaktion mit Audit. Berechtigung wie `signup` (`helper:signup`, Kind im Team bei Eltern).
- Benachrichtigung an die abgebende Person: "Dein Dienst wurde von X übernommen." Angebote erscheinen im Helferplan als "sucht Ersatz" und lösen 72 h vor dem Termin die Meldung an den Trainerstab aus, wenn sie noch offen sind (zählen bei "Offene Dienste" mit).
- Das Konzept nennt `POST /helper-tasks/:id/swap` (`V1-Architektur-Konzept.md:62`). Die Pfade folgen dem tatsächlichen Code (`/helpers/:taskId/...`), das Konzept wird angepasst.

## 3. Code-Qualität

[KRITISCH] (8/10) Nicht noch einen Mail-Zweig in `buildMail` anhängen. `buildMail` (`notifications.ts:32-68`) ist eine if-Kette, `systemMail` (`notifications.ts:118-163`) ein zweiter switch mit eigenem Payload-Typ. M5 bringt etwa 8 neue Arten. Fix: Arten als Tabelle `{ kind → (payload) => { subject, body } }` in einer eigenen Datei `mail-texts.ts`, `buildMail` und `systemMail` greifen darauf zu, ein Test je Art prüft Betreff und dass kein Token oder Nachname im Text steht. Kein Umbau des Versandwegs.

[INFORMATIONAL] (8/10) Eine Hilfsfunktion `staffOrAdminIds(q, teamId, clubId)` in `events.ts`. Die Regel "Trainerstab, sonst Admins" steht seit PR 35 inline beim Konto löschen (`a1ae428`) und wird für "Offene Dienste" und "Dienst wieder offen" gebraucht.

[INFORMATIONAL] (7/10) Die neuen Arten als Union-Typ neben `SystemMailKind` (`events.ts:157`) statt freier Strings, damit `buildPush` und `buildMail` bei einer fehlenden Art im Typecheck auffallen.

## 4. Tests

Vorhandenes Gerüst: Vitest mit echter Postgres-Testdatenbank (`apps/api/src/*.test.ts`), Playwright-E2E (`docs/E2E-Tests.md`), Pseudo-Push-Dienst (`push.test.ts`).

Neu (alle Pflicht, jeder fängt einen konkreten Fehler):
1. `time.test.ts`: `reminderDueAt` für 18:00, 06:00, 22:00, über Sommerzeit und Winterzeit, Vorlauf 0 = aus.
2. `reminders.test.ts` "genau einmal": zweimal `sweep()` hintereinander und zweimal parallel ergibt je Empfänger und Kanal genau eine Zeile.
3. Verschieben: Erinnerung gesendet, Termin um einen Tag verschoben, nächster Lauf im neuen Fenster sendet erneut; Absagen vor dem Fenster sendet nichts.
4. Empfänger: Kind mit Zusage nicht erinnert, Geschwisterkind ohne Zusage schon (nur dessen Name), Kind mit Ausfallmeldung übersprungen, Elternteil über Altersgrenze ohne Opt-in nicht erinnert, Trainer nie bei "Zusage fehlt", `notify_reminders = false` nichts.
5. Zu spät: Termin in 90 Minuten bekommt nichts; API "aus" über das Fenster, danach Nachholen nur, solange mehr als 2 h übrig sind.
6. "Offene Dienste": nur bei freien Plätzen oder offenen Angeboten; ohne Trainerstab an die Admins.
7. Änderungsmails: die vier Fälle aus Abschnitt 0 erzeugen je eine Zeile an die richtige Person; eigenes Austragen erzeugt keine Mail an sich selbst.
8. Tausch: gleichzeitiges `take` von zwei Personen, nur eine gewinnt (409 für die zweite); `take` ohne Angebot 409; Eltern können nur für eigenes Kind im Team übernehmen.
9. Push-Text: kein Kindername, Topic je Art unterschiedlich.
10. E2E: Helferplan zeigt "sucht Ersatz" und "Übernehmen", `/me` zeigt den Schalter "Erinnerungen".
11. Regressionsregel: bestehende Tests aus `m2.test.ts`, `push.test.ts`, `qa-loeschung.test.ts` bleiben unverändert grün (Mails bei Konto löschen dürfen sich nicht verdoppeln, `helper_freed` bleibt Systemmail).

Bekannt flaky: `spieltag.test.ts` (Stand 12.12.). Nicht deaktivieren, getrennt untersuchen.

## 5. Performance

[INFORMATIONAL] (7/10) Index `events_start_status_idx` auf `(starts_at) WHERE status = 'planned'` für die Planer-Abfrage. Der vorhandene Index `events_team_start_idx` (`schema.ts:222`) beginnt mit `team_id` und hilft hier nicht.
[INFORMATIONAL] (6/10) Empfängerbestimmung je Termin heißt 3 bis 4 Abfragen je Termin. Bei 200 Terminen je Lauf unkritisch; falls nötig, später je Team bündeln. Medium confidence, erst mit echten Zahlen prüfen.

## 6. Fehlerfälle

| Fall | Verhalten | Test |
|---|---|---|
| Zwei API-Instanzen | Unique in `reminder_runs`, nur ein Gewinner | 2 |
| API über Nacht aus | Nachholen im Fenster, nie näher als 2 h | 5 |
| Termin verschoben | neue `starts_at`, neue Erinnerung | 3 |
| Termin abgesagt | Planer filtert `status = 'planned'` | 3 |
| Mailserver aus | Outbox wiederholt wie bisher (5 Versuche) | vorhanden |
| Kind wechselt Team nach Einreihen | Zeile bleibt, Inhalt ist eine harmlose Erinnerung an das alte Team; akzeptiert | – |
| Konto gelöscht nach Einreihen | Worker: "Empfänger existiert nicht mehr" (`notifications.ts:204`), Cascade löscht die Zeile | vorhanden |
| Zwei übernehmen gleichzeitig | `FOR UPDATE` auf Aufgabe, zweite bekommt 409 | 8 |
| Planer wirft Fehler | geloggt, nächster Lauf in 5 min, Versand der Outbox läuft getrennt weiter | 2 |

Kritische Lücken ohne Plan: keine.

## 7. Was es schon gibt (Wiederverwendung)

Outbox mit Kanaltrennung und Wiederholung (`notifications.ts`), `eventRecipients`/`playerRecipients`/`enqueueEventNotifications` (`events.ts`), `enqueueSystemMail` und `clubAdminIds` (`events.ts:159-167`), `writeWithAudit`, `pushTopic`, Zeitfunktionen in `time.ts`, Sperre per `FOR UPDATE` wie beim Eintragen (`helpers.controller.ts:115`), Push-Einstellungen in `apps/web/lib/PushSettings.tsx`.

## 8. Nicht in M5

SMS/Messenger, individuelle Erinnerungszeiten je Person, Erinnerung an Fahrer, Zwei-Personen-Tausch mit Annahme, Wochenübersicht, Erinnerung an Trainer wegen fehlender Kaderzahl (z. B. "nur 9 Zusagen"; braucht eine Mindestzahl je Termin, eigener Plan).

## 9. Offene Entscheidungen

- **D1 Umfang M5: ENTSCHIEDEN (Nico, 12.12.) "Erinnerungen + Dienste".** Empfehlung war "Erinnerungen + Dienste" (Abschnitt 1, Punkte 1 bis 4, etwa 12 Dateien). Alternative "Nur Erinnerungen" (Punkte 1 und 4, etwa 7 Dateien; Änderungsmails und Tausch in M6).
- **D2 Form des Diensttauschs:** "Abgeben und Übernehmen" (Empfehlung, mit D1 übernommen; Nico kann noch widersprechen). Empfehlung "Abgeben und Übernehmen" (jede berechtigte Person kann übernehmen, ein Klick, keine offenen Anfragen). Alternative "Direkter Tausch": A fragt B, B nimmt an oder lehnt ab; braucht Anfragestatus, Ablauf und zwei weitere Mailarten.
- **D3 Kalender-Abo (iCal): ENTSCHIEDEN mit D1, kommt in M6.** Empfehlung war: in M6, zusammen mit der rechtlichen Prüfung. Grund: ein geheimer Link zeigt Termine und Ort eines Kindes jedem, der ihn hat, und Kalender-Apps rufen ihn ohne Anmeldung ab. Wenn doch M5: Token nur als Hash, widerrufbar auf `/me`, Inhalt ohne Kindernamen, nur Termine ab heute minus 30 Tage.

## Umsetzungsaufgaben

1. Migration 0007: `reminder_runs`, `events.created_at`, Index `events_start_status_idx`, `users.notify_reminders`, `club_settings.reminder_rsvp_hours` (48) / `reminder_helper_hours` (24) / `reminder_open_hours` (72), `helper_signups.offered_at`.
2. `reminderDueAt` in `time.ts` mit Tests.
3. `mail-texts.ts` (Tabelle der Mailtexte), `buildMail`/`systemMail` darauf umstellen, Tests je Art.
4. `ReminderPlanner` in `reminders.ts`, aus dem Worker alle 5 min aufgerufen; `staffOrAdminIds` in `events.ts`.
5. Änderungsmails in `helpers.controller.ts` und `carpools.controller.ts`.
6. Tausch: `offer`/`take` mit Sperre und Audit.
7. Push-Texte und Topics in `push.ts`.
8. Web: Helferplan ("sucht Ersatz", "Abgeben", "Übernehmen"), Schalter auf `/me`, Vorlaufzeiten in den Vereinseinstellungen (Admin).
9. Doku: `V1-Architektur-Konzept.md` Pfade, README Abschnitt Benachrichtigungen, CHANGELOG.

Ein PR. Parallelisierung lohnt nicht: Aufgaben 3 bis 6 hängen alle an `events.ts` und `notifications.ts`.

## GSTACK REVIEW REPORT

- Step 0 Scope Challenge: Komplexitätsschranke ausgelöst (≈12 Dateien, 1 neuer Dienst), D1 entschieden: "Erinnerungen + Dienste" (Nico, 12.12.)
- Reality rows: premise-table pass (Belege mit Datei:Zeile, unverified=0), already-done pass (`git log origin/main`: kein Planer, kein Tausch, kein iCal), surface-check pass (geplante Routen existieren nicht, vorhandene Helfer-/Fahrt-Routen geprüft), binding-decisions pass (Eltern bis 16, Push ohne Kindernamen, Ausfallmeldung ohne Details, Adapter-Grundsatz, AGPL-kompatible Lizenzen), numbers [geschätzt] markiert, deferred-asks pass (M4-Plan Abschnitt 8 vollständig zugeordnet), pr-count pass (ein PR)
- Architektur: 8 Befunde (4 kritisch)
- Code-Qualität: 3 Befunde (1 kritisch)
- Tests: 11 Testbereiche, 0 Lücken ohne Plan
- Performance: 2 Befunde (Info)
- Fehlerfälle: 0 kritische Lücken
- Outside Voice: übersprungen (kein Codex in der Cloud-Umgebung)
- Ungeklärte Entscheidungen: 0
- Status: Plan freigegeben, nächster Schritt Umsetzung
