---
name: OpenHockey M4 Plan (Engineering Review)
status: Umgesetzt (11.12., Umfang "Vereinsbetrieb"; /review und /security-review folgen)
date: 2026-12-11
---

# M4 Vereinsbetrieb: Engineering-Review und Plan

Geprüft: `V1-Design-Dokument.md` (V1-Umfang, Abschnitt "Self-Hosting ... DSGVO: Einwilligung bei Minderjährigen, Export/Löschung"), `V1-Architektur-Konzept.md` (Abschnitt 4 API: `POST /seasons/:id/rollover`, `GET /players/:id/export`, `DELETE /players/:id`), `M2-Plan.md` und `M3-Plan.md` (beide schieben Saison-Rollover und Erinnerungen ausdrücklich weiter), der Code auf `main` 57890e4 (v0.1.0 + PR 27/29).
Ziel: Ein echter Verein kann OpenHockey ohne Seed-Skript in Betrieb nehmen, eine Saison wechseln und DSGVO-Anfragen (Auskunft, Löschung) erfüllen. Das ist die Voraussetzung für die Erfolgslinie im Design-Dokument ("ein echtes Team nutzt einen Spieltag lang nur OpenHockey") und für die rechtliche Prüfung vor dem Öffentlichstellen.
Durchgeführt mit GStack `/plan-eng-review` (1.110.3.0, im Cloud-Thread installiert). Fragen an Nico laufen über eine Entscheidungskarte statt über den interaktiven Fragedialog des Skills.

## 0. Wichtigster Befund vorab

[KRITISCH] (Korrektheit 10/10) Es gibt keinen Weg, Saisons, Teams, Spieler oder Kader anzulegen, außer dem Seed-Skript. Belege: Einfügungen in `seasons`, `teams`, `players` stehen nur in `packages/db/src/seed.ts:20-52`; die Admin-API hat nur `GET overview` (`apps/api/src/admin.controller.ts:90`, liest Teams und Spieler) und Einladungen. `teamMemberships` entstehen außerhalb des Seeds nur beim Teamwechsel (`transfers.controller.ts:145`). Ohne diesen Teil kann kein echter Verein starten, egal wie gut Erinnerungen sind. Deshalb steht er in M4 vorn.

## 1. Scope-Check

**M4 "Vereinsbetrieb" (entschieden von Nico am 11.12., siehe Abschnitt 9):**
1. Stammdaten: Saisons, Teams, Spieler, Kader (Aufnahme, Austritt), Trainerstab für bestehende Konten. Oberfläche unter `/admin` (Admin) und `/kader` (Kaderverantwortliche).
2. CSV-Import für Spieler samt Team und optionaler Eltern-E-Mail (mit Vorschau, alles oder nichts).
3. Saison-Rollover als Assistent: neue Saison, Teams übernehmen, Aufrücken in Bulk, Austritte.
4. DSGVO: Auskunft (Export) je Spieler und je Konto, Löschung als Anonymisierung, Aufbewahrungsfrist für die Outbox, Einwilligung der Eltern bei Minderjährigen festhalten.

**Raus (M5):** Erinnerungen vor Terminen, Mails/Push zu Helfer- und Fahrtänderungen und "offene Dienste", Diensttausch (`POST /helper-tasks/:id/swap` aus dem Architektur-Konzept), Kalender-Export (iCal). **Raus (später):** Vereinsgründung über die Oberfläche (neuer Verein bleibt ein CLI-Schritt, eine Instanz hat meist einen Verein), Import aus anderen Programmen außer CSV, Löschfristen automatisch nach Austritt (erst nach rechtlicher Prüfung, die Frist ist eine Rechtsfrage).

Gründe für den Schnitt:
- Erinnerungen bauen auf vorhandenen Terminen und Kadern auf. Ohne Stammdaten testet man sie nur am Dummy-Verein.
- DSGVO-Auskunft und Löschung braucht die rechtliche Prüfung als Gegenstück. Nico lässt vor dem Öffentlichstellen prüfen, also muss der Mechanismus vorher existieren.
- Erinnerungen sind ein eigenes Zeitplanungsthema (Zeitzonen, Dedupe, Abbestellen), das M3 bewusst ausgelagert hat. Es passt sauber in einen eigenen Plan.

**Komplexität (geschätzt):** etwa 14 geänderte oder neue Dateien in API, DB, Shared und Web, 4 neue Controller/Services (`StammdatenController`, `ImportService`, `RolloverService`, `PrivacyController`) plus eine gemeinsame Funktion `releasePlayerFromTeam`. Damit greift die Komplexitätsschranke des Skills (8+ Dateien, 2+ neue Dienste). Die kleinere Anordnung (Abschnitt 9, Option "Schlank") ist ebenfalls beschrieben.

**Bibliotheken (Projektregel: etabliert statt Eigenbau):**
- CSV: `papaparse` 5.6.0, MIT (mit AGPL-3.0 kompatibel), weit verbreitet, behandelt Anführungszeichen, Zeilenumbrüche im Feld, BOM und Trennzeichen-Erkennung (`;` aus deutschem Excel). Kein eigener Parser.
- Alles andere mit vorhandenen Bausteinen: zod-Schemas in `packages/shared/src/schemas.ts`, `writeWithAudit`, Outbox, `secretbox`, Zeitfunktionen in `packages/shared/src/time.ts`.

## 2. Architektur

```
 Admin / Kaderverantwortliche (Web)
        │
        ▼
  /admin, /kader ──► REST ──► StammdatenController ──┐
                     │                               │  writeWithAudit (eine Tx)
                     ├──► ImportService (Vorschau, Commit)
                     ├──► RolloverService (Vorschau, Commit)
                     │         └──► releasePlayerFromTeam()  ◄── auch transfers.decide, Austritt
                     └──► PrivacyController (Export, Anonymisieren)
                                           │
                     Outbox (notifications) ◄┘  neue Arten: invite, player_left
                                           │
                               NotificationWorker (Mail/Push, unverändert)
```

Befunde:

[KRITISCH] (Korrektheit 9/10) Neuverteilung nicht dreimal bauen. Die Logik "Mitgliedschaft beenden, künftige Zusagen löschen, Helfereinträge für das Kind freigeben, Mitfahrten entfernen" steht heute inline in `transfers.controller.ts:139-160`. M4 braucht sie zusätzlich beim Austritt und beim Rollover. Fix: in `packages/db/src/events.ts` eine Funktion `releasePlayerFromTeam(tx, playerId, teamId, effective) → { rsvps, helpers, rides }` (inklusive `FOR UPDATE` auf die Mitgliedschaft und Prüfung "aktiv zum Zeitpunkt"); `decide` ruft sie auf, Austritt und Rollover auch. Bestehende Tests aus `m2.test.ts` sichern das Verhalten beim Umzug.

[KRITISCH] (Korrektheit 9/10) Teams nie hart löschen. `events.teamId` hat `onDelete: "cascade"` (`schema.ts:192`), Zusagen hängen per Cascade an Terminen (`schema.ts:211`). Ein `DELETE /teams/:id` löscht die ganze Historie. Fix: Spalte `teams.archived_at`; archivierte Teams sind schreibgeschützt (keine neuen Termine, keine Aufnahme) und fallen aus Auswahllisten. Es gibt kein Lösch-Endpunkt für Teams und Saisons.

[KRITISCH] (Sicherheit 9/10) Konto löschen scheitert an Fremdschlüsseln und ließe Daten zurück. `audit_log.actor_id`, `rsvps.answered_by_user_id`, `helper_tasks.created_by`, `transfer_requests.requested_by`, `availability_notices.created_by`, `carpool_riders.requested_by` verweisen ohne `onDelete` auf `users` (`schema.ts:283, 214, 312, 179, 296, 348`). Ein `DELETE FROM users` bricht mit 23503 ab. Zusätzlich steht die E-Mail im Audit-Eintrag der Einladung (`admin.controller.ts:110`, `subject = { email: input.email, ... }`). Fix: Löschung als Anonymisierung: Name "Gelöschtes Konto", E-Mail `deleted+<id>@invalid`, Passwort-Konten, Sitzungen, Push-Abos, offene Einladungen und Eltern-Verknüpfungen entfernen, `audit_log.subject` für Einträge mit dieser E-Mail auf `{ redacted: true, action }` setzen. Fremdschlüssel bleiben gültig, die Person ist nicht mehr bestimmbar.

[KRITISCH] (Sicherheit 9/10) Spieler anonymisieren statt löschen, mit klarer Liste. `players.anonymized_at` existiert schon (`schema.ts:120`) und wird überall gefiltert (`events.ts:19`, `transfers.controller.ts:49`), aber nie gesetzt. Fix: Vorname "Gelöscht", Nachname leer, Geburtsdatum auf den 1. Januar des Geburtsjahres (Altersgrenze und Jahrgangsstatistik bleiben grob, Tag und Monat sind weg), `user_id` NULL, Eltern-Verknüpfungen beenden, Ausfallmeldungen, künftige Zusagen, Helfereinträge für das Kind und Mitfahrten löschen. Vergangene Zusagen und Mitgliedschaften bleiben anonym als Teamstatistik. Wer darf: Admin. Eltern können die Löschung nur beantragen (Mail an Admin über die Outbox), weil Vereinsrecht (Mitgliedschaft, Beiträge) außerhalb von OpenHockey entscheidet.

[KRITISCH] (Sicherheit 8/10) Export ist selbst ein Datenleck, wenn die Rechte nicht stimmen. `GET /players/:id/export` nur für Admin und für Eltern mit aktiver Verknüpfung, solange das Kind unter der Altersgrenze ist oder Opt-in gesetzt hat (gleiche Regel wie `playerRecipients`, `events.ts:87`); Spieler mit eigenem Konto bekommen ihren Export über `GET /me/export`. Kein Export für Trainer (Trainer sind keine betroffene Person). Der Export enthält nur Daten zu dieser Person, keine Namen anderer Kinder (Mitfahrer, Mitspieler) und keine anderen Eltern. Format JSON, `Content-Disposition: attachment`, `Cache-Control: no-store`. Test: fremde Eltern, Trainer und fremder Verein bekommen 404.

[KRITISCH] (Sicherheit 8/10) Outbox hält Kindernamen unbegrenzt. `notifications.payload` enthält `children` (`events.ts:80-81`), versendete Zeilen bleiben für immer, es gibt keine Bereinigung (kein `delete(s.notifications)` außerhalb der Tests). Fix: der Worker löscht einmal pro Stunde `sent` und `failed` älter als 30 Tage (Frist als Konstante, im Löschkonzept dokumentiert). Beim Anonymisieren werden offene Zeilen des Kontos gelöscht.

[INFO] (Korrektheit 9/10) Saison-Rollover als eine Transaktion mit Vorschau. Ablauf: `POST /seasons/:id/rollover/preview` mit Zuordnung (je altem Team: Name/Altersklasse im neuen Jahr; je Spieler: bleiben, aufrücken nach Team X, austreten) liefert die Liste der Änderungen ohne zu schreiben. `POST /seasons/:id/rollover` schreibt dieselbe Eingabe in einer Transaktion: neue Teams in der neuen Saison (`teams.previous_team_id` für die Verbindung, Unique `(season_id, previous_team_id)` verhindert doppelten Rollover, zweiter Aufruf gibt 409), Mitgliedschaften der alten Teams enden zum Saisonstart, neue beginnen dann, Trainerstab wird optional mitkopiert, alte Teams werden archiviert. Termine werden nicht kopiert. Wirkungszeitpunkt ist Mitternacht des Saisonstarts in der Vereinszeitzone (`localToUtc` aus `time.ts:30`), nicht UTC-Mitternacht.

[INFO] (Korrektheit 8/10) Offene Teamwechsel-Anträge beim Rollover. Anträge mit Ausgangsteam aus der alten Saison wären nach dem Archivieren nicht mehr entscheidbar. Fix: der Rollover setzt sie auf `rejected` mit Notiz "durch Saisonwechsel erledigt" und listet sie in der Vorschau.

[INFO] (Sicherheit 8/10) Rechte. Neue Aktionen im Rechtekern (`permissions.ts`, eine Quelle der Regeln): `season:manage`, `team:manage`, `player:manage`, `squad:manage`, `privacy:export`, `privacy:erase`. Admin darf alles; Kaderverantwortliche dürfen `player:manage` (Anlegen, Ändern) und `squad:manage` (Aufnahme, Austritt, Rollover), aber keine Saisons anlegen und nicht anonymisieren. Alle schreibenden Aktionen in `WRITE_ACTIONS`, also Audit. Tests in `permissions.test.ts` als Tabelle Rolle × Aktion.

[INFO] (Korrektheit 8/10) Saisons überschneiden sich nicht. Ausschlusszwang `EXCLUDE USING gist (club_id WITH =, daterange(start_date, end_date, '[]') WITH &&)` wie bei den Mitgliedschaften (Migration 0001 nutzt schon `btree_gist`). `end_date > start_date` als CHECK.

[INFO] (Sicherheit 7/10) Einwilligung der Eltern festhalten. `consents` existiert (`schema.ts:165`), wird nie geschrieben. Fix: Vereins-Einstellung "Einwilligungstext" mit Version (Text kommt nach der rechtlichen Prüfung, bis dahin ein Platzhalter mit deutlichem Hinweis). Beim Bestätigen einer Einladung (`/invite`) und beim ersten Login als Elternteil bestätigt die Person den Text je Kind, es entsteht `consents(purpose='teamorga', text_version, granted_at)`. Widerruf auf `/me` setzt `revoked_at` und meldet dem Admin per Outbox. Ohne Einwilligung sieht das Elternteil das Kind trotzdem (Vertragsgrundlage Mitgliedschaft), aber der Admin sieht in der Übersicht "Einwilligung fehlt". Die rechtliche Bewertung (Einwilligung oder Vertrag) gehört in die Prüfung. Der Mechanismus muss nur beides abbilden können.

### Zwei Formen (design-twice)

- **Form A (gewählt):** Je Thema ein Controller (Stammdaten, Import, Rollover, Datenschutz), gemeinsame Domänenfunktionen in `packages/db` (`releasePlayerFromTeam`, `anonymizePlayer`, `anonymizeUser`). Import und Rollover nutzen dieselben Einzel-Funktionen wie die Einzelformulare (`createPlayer`, `addToTeam`), nur in einer Transaktion.
- **Form B:** Ein generischer "Batch"-Endpunkt, der Listen von Operationen (create player, add membership, end membership) annimmt; Import und Rollover bauen nur Listen im Browser.
- Wahl A: B verschiebt die Regeln (Saisonstart, Neuverteilung, Antrags-Bereinigung) in den Client und macht den Endpunkt zu einer flachen, sehr breiten Schnittstelle. A versteckt die Regeln hinter kleinen, fachlichen Endpunkten.
- Warnzeichen geprüft: "Zwei Wege für eine Aufgabe" droht bei der Neuverteilung (oben behoben). "Hand-synchronisierte Liste" droht bei den Rechten in Web und API: die Web-Oberfläche liest die erlaubten Aktionen aus `GET /me` (wie seit PR 27), keine zweite Liste im Client.

## 3. Code-Qualität

[KRITISCH] (Korrektheit 8/10) Einladungsmails werden im Request synchron versendet (`admin.controller.ts:134-135`). Beim CSV-Import mit 150 Eltern hieße das 150 SMTP-Aufrufe in einer Anfrage, Abbruch bei Zeitüberschreitung und halb versendete Einladungen. Fix: neue Outbox-Art `invite` (nur Kanal Mail). Die Zeile enthält nur `userId` und Art (neu oder bestehendes Konto), keinen Token. Der Worker erzeugt den Link erst beim Versand, so liegt kein Geheimnis in der Datenbank. Die Einzel-Einladung nutzt denselben Weg (ein Weg für eine Aufgabe), die Antwort bleibt gleich für neue und bekannte E-Mails.

[INFO] (Korrektheit 8/10) CSV-Import Regeln. Spalten: `vorname, nachname, geburtsdatum, team, eltern_email_1, eltern_email_2` (Kopfzeile Pflicht, Groß/Klein egal). Datum `TT.MM.JJJJ` oder `JJJJ-MM-TT`. Höchstens 500 Zeilen und 1 MB. Vorschau zeigt je Zeile "neu", "schon vorhanden" (gleicher Name und Geburtsdatum im Verein, wird übersprungen, nicht doppelt angelegt) oder Fehler mit Zeilennummer. Commit nur, wenn die Vorschau fehlerfrei ist, und mit derselben Datei (Hash der Datei wird mitgeschickt und geprüft). Zellen, die mit `=`, `+`, `-`, `@` beginnen, werden abgelehnt (CSV-Injection beim späteren Export in Excel).

[INFO] (Wartbarkeit 7/10) Web-Oberfläche. `/admin` ist heute eine Seite mit 88 Zeilen. M4 teilt sie in `/admin` (Übersicht, Einladungen), `/admin/saisons`, `/admin/teams`, `/admin/spieler` (inkl. Import) und `/kader` (Aufnahme, Austritt, Rollover-Assistent). Gleiche Bausteine aus `lib/ui` wie bisher, Fehlertexte deutsch (QA-Funde F4/H1 nicht wiederholen).

## 4. Tests

Vorhanden: Vitest-Unit- und DB-Tests (`api.test.ts`, `m2.test.ts`, `push.test.ts`, `spieltag.test.ts`, `permissions.test.ts`), Playwright-E2E (`apps/e2e`), Compose-Smoke in der CI.

Neu nötig (jeder Test fängt einen echten Fehler ab):
- `permissions.test.ts`: Tabelle Rolle × neue Aktion, inklusive "Kaderverantwortlicher darf nicht anonymisieren".
- `stammdaten.test.ts`: Saison-Überschneidung 409, Team in archivierter Saison nicht beschreibbar, Spieler doppelt (Name + Geburtsdatum) 409, Aufnahme in zwei Teams gleichzeitig erlaubt (Doppelspielrecht), im selben Team überlappend nicht (23P01 → 409).
- `release.test.ts`: `releasePlayerFromTeam` gibt dieselben Zahlen wie der alte Inline-Code; bestehende Teamwechsel-Tests bleiben unverändert grün.
- `import.test.ts`: Semikolon und Komma, BOM, Umlaute, Anführungszeichen mit Zeilenumbruch, Formel-Zelle abgelehnt, 501 Zeilen abgelehnt, Commit mit anderer Datei als Vorschau 409, Fehler in Zeile 37 → nichts geschrieben.
- `rollover.test.ts`: Wirkungszeitpunkt in Vereinszeitzone (Saisonstart 01.08. 00:00 Europe/Berlin = 31.07. 22:00 UTC), zweiter Rollover 409, Aufrücker landen im Zielteam, Austritte geben künftige Dienste frei, offene Anträge werden erledigt, alte Teams archiviert, Termine nicht kopiert.
- `privacy.test.ts`: Export enthält keine fremden Kindernamen (Mitfahrer im selben Auto), Rechte (fremde Eltern, Trainer, fremder Verein → 404), Anonymisieren Spieler, danach in keiner Liste, Mail oder Push-Empfängerliste; Konto anonymisieren ohne 23503, Audit-Subject mit E-Mail geschwärzt, Sitzung ungültig.
- Worker: Outbox-Bereinigung löscht nur alte `sent`/`failed`, nie `pending`; Einladung über Outbox erzeugt gültigen Link, Token steht nie in `notifications.payload`.
- E2E: Admin legt Saison, Team und Spieler per CSV an, lädt Eltern ein, Elternteil bestätigt mit Einwilligung, sagt zu. Kaderverantwortlicher macht Rollover. Elternteil lädt Export herunter.

Testplan-Datei für /qa: `openhockey/M4-Testplan.md` im Projektordner (nach Freigabe).

## 5. Performance

[INFO] (Performance 7/10) Rollover und Import in einer Transaktion: bei 300 Spielern etwa 1.000 Einfügungen. Mit Mehrfach-`INSERT ... VALUES` je Tabelle statt Schleife bleibt das unter einer Sekunde [geschätzt]. Kein N+1: Spieler-Zuordnung einmal laden, als Map verarbeiten. `releasePlayerFromTeam` je Austritt einzeln ist ok (Austritte sind wenige), beim Rollover werden die Terminlisten der alten Teams einmal geladen.
[INFO] (Performance 6/10) Outbox-Bereinigung mit Index `notifications_due_idx (status, next_attempt_at)` ist vorhanden. Gelöscht wird in Blöcken von 1.000, damit keine lange Sperre entsteht. Mittlere Sicherheit, mit echten Mengen prüfen.

## 6. Fehlerfälle

| Pfad | Realistischer Fehler | Abgedeckt durch | Für Nutzer sichtbar |
|---|---|---|---|
| CSV-Import | Excel speichert mit `;` und Windows-1252 statt UTF-8 | papaparse erkennt Trennzeichen; Kodierung: Umlaut-Prüfung in der Vorschau, Hinweis "als CSV UTF-8 speichern" | ja, klare Meldung |
| Rollover | Zwei Personen starten ihn gleichzeitig | Unique `(season_id, previous_team_id)` → 409 | ja |
| Rollover | Saisonstart in Sommerzeit falsch umgerechnet | `localToUtc` + Test | ja (falsche Termine sonst still), Test deckt ab |
| Einladung über Outbox | SMTP fällt aus | Wiederholung mit Staffelung, Admin-Fehlerstand | ja |
| Anonymisieren | Kind hat offene Outbox-Zeilen mit Namen | werden in derselben Tx gelöscht | nein, Test deckt ab |
| Export | Riesiges Audit-Log | Export nimmt nur Einträge mit dieser Spieler-ID, Grenze 10.000 | nein |
Kein kritischer stiller Fehler ohne Test und ohne Fehlerbehandlung.

## 7. Was es schon gibt (Wiederverwendung)

`writeWithAudit` (Audit in derselben Tx), Ausschlusszwang der Mitgliedschaften (Migration 0001), `players.anonymized_at` samt Filtern, `consents`-Tabelle, Outbox mit Kanälen und Worker, `playerRecipients` für Rechte beim Export, `localToUtc`/`localDate`, Einladungsfluss mit `club_invitations` (PR 11), Rechte-Gating der Oberfläche über `GET /me` (PR 27).

## 8. Nicht in M4

- Erinnerungen vor Terminen und "offene Dienste" (M5, eigener Plan, braucht Zeitplan-Tabelle mit Unique je Termin und Art).
- Mails/Push zu Helfer- und Fahrtänderungen, Diensttausch (M5).
- Kalender-Export iCal (M5, klein, aber eigenes Datenschutzthema wegen geheimer Abo-Links).
- Automatische Löschfristen nach Austritt (nach rechtlicher Prüfung).
- Neuen Verein über die Oberfläche anlegen (bleibt CLI).

## 9. Offene Entscheidungen

- **D1 Umfang M4: ENTSCHIEDEN (Nico, 11.12.) "Vereinsbetrieb".** Empfehlung war "Vereinsbetrieb" wie oben (Stammdaten, Import, Rollover, DSGVO), Erinnerungen in M5. Alternativen: "Schlank" (nur Stammdaten und DSGVO, Import und Rollover in M5, etwa 9 Dateien statt 14) oder "Erinnerungen zuerst" (M4 = Erinnerungen und Helfer-Benachrichtigungen, Stammdaten danach).
- Einwilligungstext: Platzhalter bis zur rechtlichen Prüfung (kein Blocker für die Umsetzung).

## Umsetzungsaufgaben

- [x] **T1 (P1, Mensch ~3h / CC ~20min)** — db — `releasePlayerFromTeam` herauslösen, `transfers.decide` umstellen. Verify: `m2.test.ts` grün, neuer `release.test.ts`.
- [x] **T2 (P1, ~1 Tag / ~45min)** — db+api — Migration: `teams.archived_at`, `teams.previous_team_id` + Unique, Saison-Ausschlusszwang, `consents.text_version`; Rechte-Aktionen; Stammdaten-Endpunkte. Verify: `stammdaten.test.ts`, `permissions.test.ts`.
- [x] **T3 (P1, ~4h / ~20min)** — api — Einladung über Outbox (Art `invite`, Token erst beim Versand), Outbox-Bereinigung 30 Tage. Verify: Worker-Tests.
- [x] **T4 (P1, ~1 Tag / ~40min)** — api+web — CSV-Import mit papaparse (MIT), Vorschau, Commit mit Datei-Hash. Verify: `import.test.ts`.
- [x] **T5 (P1, ~1 Tag / ~40min)** — api+web — Rollover-Assistent (Vorschau, Commit, Anträge erledigen). Verify: `rollover.test.ts`.
- [x] **T6 (P1, ~1 Tag / ~40min)** — api+web — Export Spieler/Konto, Anonymisieren Spieler/Konto, Löschantrag Eltern, Einwilligung bestätigen/widerrufen. Verify: `privacy.test.ts`.
- [x] **T7 (P2, ~1 Tag / ~30min)** — web+e2e — Seiten `/admin/*`, `/kader`, E2E-Durchlauf, README und CHANGELOG. Verify: Playwright grün, danach /review und /qa.

Reihenfolge: T1 → T2 → (T3, T4, T5, T6 parallel möglich, berühren aber alle `apps/api` und `schema.ts`; sequenziell in einem PR ist einfacher) → T7. Ein PR, wie bei M2 und M3.

## Umsetzungsstand (11.12.)

Abweichungen vom Plan:
- Seiten heißen `/stammdaten` (Saisons, Teams, Spieler, CSV-Import, Auskunft/Anonymisieren für Admins) und `/saisonwechsel` statt `/admin/*` und `/kader`. Kaderverantwortliche sehen beide Seiten, Saisons und Teams anlegen darf nur der Admin. Eltern und Spieler finden Auskunft, Löschantrag, Einwilligung und Konto löschen unter „Meine Daten“ auf `/me`. Den Einwilligungstext pflegt der Admin unter Verwaltung.
- Die Hilfsfunktion heißt `releasePlayersFromTeam` (mehrere Spieler je Aufruf, für den Saisonwechsel).
- Tests liegen in `m4.test.ts` (API) und `csv-import.test.ts`, E2E in `apps/e2e/tests/vereinsbetrieb.spec.ts`.

Bekannte Lücken:
- Der Saisonwechsel verschickt keine Benachrichtigungen (Absicht: sonst eine Mail je Kind zum Saisonstart). Austritte einzeln über Stammdaten benachrichtigen die Eltern.
- Noch nicht versendete Benachrichtigungen mit Kindernamen bleiben nach einer Anonymisierung bis zur Outbox-Bereinigung (30 Tage) in der Datenbank; offene Benachrichtigungen an gelöschte Konten werden sofort gelöscht.
- Der Einwilligungstext ist ein Platzhalter bis zur rechtlichen Prüfung.
- Löscht jemand das eigene Konto, entfallen seine künftigen Fahrangebote und Helferdienste ohne Mail an die Mitfahrenden (Benachrichtigungen zu Helfer- und Fahrtänderungen kommen mit M5).
- Mitgliedschaften können über die API rückwirkend beginnen (Korrektur von Altdaten); die Oberfläche setzt immer „jetzt“ oder den Saisonstart.

## GSTACK REVIEW REPORT

- Step 0 Scope Challenge: Komplexitätsschranke ausgelöst (≈14 Dateien, 4 neue Dienste), D1 entschieden: "Vereinsbetrieb" (Nico, 11.12.)
- Reality rows: premise-table pass (alle Belege mit Datei:Zeile, unverified=0), already-done pass (`git log origin/main` ohne Rollover/Export/Stammdaten), surface-check pass (geplante Routen existieren noch nicht, vorhandene geprüft), binding-decisions pass (Eltern bis 16, Ausfallmeldung ohne Details, Adapter-Grundsatz, Vier-Augen beim Teamwechsel berücksichtigt), numbers [geschätzt] markiert, deferred-asks pass (V1-Design: Export/Löschung, Einwilligung, Rollover enthalten; Erinnerungen/Tausch nach M5 mit Grund), pr-count pass (ein PR)
- Architektur: 9 Befunde (5 kritisch)
- Code-Qualität: 3 Befunde (1 kritisch)
- Tests: 8 neue Testdateien/-bereiche, 0 Lücken ohne Plan
- Performance: 2 Befunde (Info)
- Fehlerfälle: 0 kritische Lücken
- Outside Voice: übersprungen (kein Codex in der Cloud-Umgebung)
- Ungeklärte Entscheidungen: 0
- Status: Plan freigegeben, nächster Schritt Umsetzung
