# M12 Mitteilungen, Abstimmungen, Suche

Stand: 16.12.2026, Plan aus `/plan-eng-review` (GStack). Milestone „M12 Ankündigungen und Abstimmungen“, Issues #16, #17, #18, #40.

Status: **Plan, D1 und D2 entschieden** (Abschnitt 6). Bau nach Merge von #71 und #63. Gebaut wird nach dem Merge von #63 und #71, weil diese die Migrationen 0019 bis 0021 belegen; M12 beginnt mit 0022.

Ziel: Trainerstab und Verein erreichen Teams und Gruppen mit einer Mitteilung, sehen, wer sie gelesen hat, und stellen bei Bedarf eine Frage zur Abstimmung. Gruppen werden Empfänger und Ziel für Dienste (Kampfgericht, Elternrat). Eine Suche findet Personen, Teams, Termine und Mitteilungen, aber nur, was die Person sehen darf. Einen Chat gibt es bewusst nicht.

## 0. Wichtigste Befunde vorab

1. **Gruppen als Ziel für Dienste ist schon entschieden** (M11 D1 = A, Nico 15.12.: „mit M12“). Das gehört in M12 und wird nicht neu gefragt.
2. **Push zeigt bei unbekannter Art „Termin abgesagt“.** `buildPush` fällt im `default` auf „Termin abgesagt“ zurück (`apps/api/src/push.ts`, letzter `switch`). Eine neue Art `announcement` ohne eigenen Fall würde am Handy „Termin abgesagt“ melden. Jede neue Art braucht einen eigenen Fall, und ein Test prüft, dass jede Outbox-Art einen Push-Text hat.
3. **Die Sichtbarkeitsregel für Termine passt eins zu eins auf Mitteilungen an Teams.** `visibleTeamIds()` kennt Eltern (Flag, Altersgrenze, Opt-in), Spielerkonten, Trainerstab, Vereinsrollen und Gruppenrechte. Mitteilungen an ein Team lesen genau diese Regel, statt eine eigene Empfängerliste zu pflegen.
4. **Anonyme Abstimmungen dürfen den Namen nicht speichern.** Wer nur die Anzeige versteckt, hat die Zuordnung trotzdem in der Datenbank, in der Auskunft und in Sicherungen. Deshalb Teilnahme und Stimme getrennt speichern (D1).
5. **Mitteilungen brauchen eine Löschfrist.** Das Löschkonzept verlangt je Modul alle Tabellen (`docs-sync.test.ts`, „Daten je Modul“). Nico 15.12.: kürzeste sinnvolle Frist. Vorschlag 12 Monate (D2).

## 1. Scope-Check

| Teil | Issue | Inhalt | Neue Tabellen |
| --- | --- | --- | --- |
| A Mitteilungen | #16, #40 | Mitteilung an ein oder mehrere Teams, an Gruppen oder an den ganzen Verein. Zustellung in der App, per Mail und Push nach den persönlichen Schaltern. Gelesen-Status für den Absender. | `announcements`, `announcement_targets`, `announcement_reads` |
| B Abstimmungen | #17 | Optional an einer Mitteilung: Frage mit Antworten, Einfach- oder Mehrfachauswahl, Frist, wahlweise anonym. Eltern stimmen stellvertretend für ihr Kind wie bei Zusagen. | `poll_options`, `poll_votes`, `poll_ballots` |
| C Dienste für Gruppen | #40 | Helferdienst kann einer Gruppe gehören: nur deren Mitglieder (und wer Dienste verwaltet) tragen sich ein. Mitglieder sehen den Termin auch ohne Kind im Team. | Spalte `helper_tasks.group_id` |
| D Suche | #18 | Ein Suchfeld oben. Treffer in Personen, Teams, Termine, Mitteilungen, gefiltert durch den Rechtekern. | keine |

**Was es schon gibt (wird genutzt, nicht neu gebaut):**

- Outbox mit Kanälen, Wiederholung und Aufräumen (`notifications`, `NotificationWorker`), `enqueueUserNotices` mit den Schaltern `notify_email` und `notify_push`.
- `visibleTeamIds`, `visiblePlayerIds`, `can()`, `grantsOf()`, `teamsWithAction()` in `packages/shared/src/permissions.ts`.
- `groupMemberIds()` in `packages/db/src/club-people.ts` (M11 Teil D, schon für M12 gebaut).
- `likePattern()` in `apps/api/src/person-list.ts` für sichere LIKE-Suche.
- Modulkatalog `packages/shared/src/modules.ts` mit Datenschutz-Test für die Tabellen.

**Minimaler Weg:** Abstimmung ist kein eigenes Objekt mit eigener Zielgruppe, sondern ein Anhang an einer Mitteilung. Damit gibt es eine Zielgruppe, eine Sichtbarkeitsregel, einen Versand und einen Gelesen-Status für beides.

**Komplexität (geschätzt):** neu 4 API-Dateien (`announcements.controller.ts`, `announcement-access.ts`, `search.controller.ts`, `m12.test.ts`), 2 Web-Seiten (`/mitteilungen`, `/mitteilungen/[id]`) plus Suchfeld in der Shell, 1 Migration; geändert `permissions.ts`, `modules.ts`, `schema.ts`, `helpers.controller.ts`, `event-access.ts`, `push.ts`, `mail-texts.ts`, `notifications.ts`, `privacy.controller.ts`, `club-leave.ts`, `nav.ts`, Löschkonzept, Verarbeitungsverzeichnis. Das sind über 8 Dateien. Eine kleinere Aufteilung, die alle vier Issues erfüllt, gibt es nicht; die Teile sind unabhängig genug für vier Commits in einem PR (wie M11).

## 2. Architektur

### Modul

Neue Zeile im Modulkatalog: `announcements` („Mitteilungen und Abstimmungen“), Standard an, Tabellen `announcements`, `announcement_targets`, `announcement_reads`, `poll_options`, `poll_votes`, `poll_ballots`. Ausgeschaltet: Seiten weg, API 404, Daten bleiben (wie jedes Modul). Dienste für Gruppen hängen am Modul `groups` (aus = Dienst ist für alle im Team offen, die Gruppe wirkt nicht). Die Suche ist Kern.

### Datenmodell (Migration 0022)

```
announcements
  id, club_id → clubs (cascade)
  author_user_id → users (set null)    -- Absender bleibt als „gelöschtes Konto“ lesbar
  title text (1..120), body text (1..5000)
  created_at, edited_at, deleted_at    -- Absender zieht zurück: deleted_at, Inhalt wird geleert
  poll_question text null              -- gesetzt = Mitteilung hat eine Abstimmung
  poll_multi boolean, poll_anonymous boolean, poll_closes_at timestamptz null
  index (club_id, created_at desc)

announcement_targets                   -- genau eines von team_id / group_id / club (beide null = ganzer Verein)
  announcement_id → announcements (cascade)
  team_id null, group_id null
  zusammengesetzte FKs (team_id, club_id) → teams, (group_id, club_id) → groups wie groups_team_club_fk
  CHECK: nicht beide gesetzt

announcement_reads
  announcement_id → announcements (cascade), user_id → users (cascade), read_at
  PK (announcement_id, user_id)

poll_options
  id, announcement_id → announcements (cascade), label text (1..80), sort int

poll_ballots                           -- WER abgestimmt hat (für „schon abgestimmt“ und die Zählung)
  announcement_id, voter_key text, answered_by_user_id null, answered_at
  PK (announcement_id, voter_key)      -- voter_key = 'p:<player_id>' oder 'u:<user_id>'

poll_votes                             -- WAS gewählt wurde
  id uuid (zufällig), option_id → poll_options (cascade)
  voter_key text null                  -- nur bei offenen Abstimmungen gesetzt, bei anonymen NULL
  index (option_id)

helper_tasks
  + group_id uuid null, FK (group_id) → groups (set null)
```

Feste Regeln:

- **Mandantentrennung in der Datenbank:** Ziele zeigen über zusammengesetzte Fremdschlüssel nur auf Teams und Gruppen desselben Vereins (Muster aus Migration 0017).
- **Anonym heißt anonym (bei D1 = A):** `poll_votes` hat bei anonymen Abstimmungen weder `voter_key` noch Zeitstempel, und die IDs sind zufällig, damit Reihenfolge oder Zeit keine Zuordnung erlauben. `poll_ballots` sagt nur, dass jemand abgestimmt hat. Bei anonymen Abstimmungen ist die Stimme endgültig, weil ohne Zuordnung nichts geändert werden kann.
- **Offene Abstimmung:** Stimme änderbar bis zur Frist, letzte Antwort gilt (wie Zusagen). Ändern ersetzt alle `poll_votes` mit diesem `voter_key` in einer Transaktion.

### Wer bekommt und sieht eine Mitteilung (eine Quelle)

```
  Ziel der Mitteilung                    sieht sie (Stand: beim Öffnen, nicht beim Senden)
  ─────────────────────────────────      ─────────────────────────────────────────────────────
  Team T                            ──►  visibleTeamIds(actor) enthält T  (Eltern, Spieler, Trainerstab,
                                         Vereinsrollen, Gruppenrechte mit team:view; Regel wie Termine)
  Gruppe G                          ──►  actor.groupIds enthält G  (laufende Mitgliedschaft)
  ganzer Verein                     ──►  hasClubRelation(actor)
  Absender                          ──►  immer (auch nach Wechsel aus dem Team), solange die Mitteilung lebt
```

Neue reine Funktion in `permissions.ts`:

```ts
export type AnnouncementTarget = { teamId: string } | { groupId: string } | { club: true };
export function canReadAnnouncement(actor: ActorContext, targets: AnnouncementTarget[], authorId: string | null, now: Date): boolean
```

Die Datenbank-Seite (`announcement-access.ts`) baut daraus eine Abfrage für die Liste: `targets.team_id in visibleTeamIds` oder `group_id in groupIds` oder Vereinsziel oder Autor. Ein Test vergleicht Liste und `canReadAnnouncement` auf denselben Fixtures (Hand-synced-list-Schutz).

**Versand:** beim Senden in derselben Transaktion je Empfänger und Kanal eine Outbox-Zeile über `enqueueUserNotices`. Empfänger beim Senden = dieselbe Regel als Datenbankabfrage: für Teams `eventRecipients(team, now)` (Eltern mit Flag und Spielerkonten) plus Trainerstab des Teams, für Gruppen `groupMemberIds()`, für den Verein alle Personen aus `club_people`. Entdoppelt je Konto, ohne den Absender.

### Wer darf senden

Neue Aktion `announcement:send` (Ressource „with-team“ für Teamziele, „club“ für Verein und Gruppen):

| Rolle | darf senden an |
| --- | --- |
| Admin | alles |
| Cheftrainer, Co-Trainer, Teammanager | eigene Teams |
| Betreuer | nicht (wie „plant keine Termine“) |
| Kaderverantwortlich | nicht (Rolle ändert nichts an Terminen) |
| Gruppe mit Recht `announcement:send` | Teamgruppe: ihr Team; Vereinsgruppe: ganzer Verein und alle Gruppen |
| Mitglied einer Gruppe | an die eigene Gruppe (z. B. Vorstand intern), nur wenn die Gruppe das Recht hat |

`announcement:send` kommt in `GRANTABLE_ACTIONS` (Vorstand oder Jugendleitung können so Vereinsmitteilungen schicken, ohne Admin zu sein) und in `WRITE_ACTIONS` (Audit). Gelesen-Status sehen nur Absender und Admin; Eltern sehen nie, wer gelesen hat.

### Abstimmen (Stellvertretung)

```
POST /announcements/:id/poll/vote  { voterKey?: 'p:<playerId>', optionIds: [...] }
  │
  ├─ Mitteilung lesbar? (canReadAnnouncement)              nein → 404
  ├─ Frist vorbei / zurückgezogen?                         ja   → 409
  ├─ Ziel Team:  Stimme je SPIELER
  │     voterKey p:<id> muss in visiblePlayerIds liegen UND can(rsvp:answer) zum Team jetzt  → sonst 403
  │     (Eltern mit canRsvp, Spieler selbst; zwei Eltern: offene Abstimmung letzte gilt, anonyme erste gilt)
  ├─ Ziel Gruppe oder Verein: Stimme je KONTO (voterKey u:<userId>, nur für sich selbst)
  ├─ Auswahl gültig? (Optionen gehören zur Abstimmung; Einfachauswahl = genau 1, Mehrfach ≥ 1)  → sonst 400
  └─ Transaktion: anonym → Ballot einfügen (Konflikt = 409 „schon abgestimmt“), Stimmen ohne Schlüssel
                  offen  → Ballot upsert, alte Stimmen des Schlüssels löschen, neue einfügen
```

Gemischte Ziele (Team und Gruppe zusammen) bekommen keine Abstimmung (400). Das hält die Frage „je Spieler oder je Konto“ eindeutig.

**Ergebnis:** Zahlen je Antwort und „x von y haben abgestimmt“ sehen alle Empfänger nach eigener Stimme oder nach der Frist; Namen nur bei offenen Abstimmungen und nur für Absender und Admin. Bei anonymen Abstimmungen erscheinen Zahlen erst ab 3 Stimmen (sonst ist eine Einzelstimme ablesbar).

### Dienste für Gruppen (Teil C)

- `helper_tasks.group_id` gesetzt: eintragen darf nur, wer jetzt Mitglied der Gruppe ist, oder wer `helper:manage` für das Team hat (der darf auch andere zuteilen wie bisher).
- **Sichtbarkeit des Termins:** Gruppenmitglieder ohne Bezug zum Team sehen den Termin nur, weil eine Gruppe dort einen Dienst hat. Neue Regel im Rechtekern, damit `loadEventFor` und `eventsForActor` gleich entscheiden:
  - `ActorContext` bekommt `groupTaskEventIds: Set<string>` nicht (würde mit jedem Termin wachsen). Stattdessen prüft `loadEventFor` als zweiten Weg „gibt es einen Dienst dieses Termins für eine meiner Gruppen“ (eine Abfrage), und `eventsForActor` vereinigt die Termine mit solchen Diensten. Beides in `event-access.ts`, einer Datei, mit gemeinsamem SQL-Baustein `groupTaskEvents(actor)`.
  - Was die Person dort sieht: Termin (Zeit, Ort, Team) und die Dienste. **Nicht**: Zusagen mit Namen, Kader, Fahrgemeinschaften. Die Antwort von `GET /events/:id` bekommt dafür `access: "team" | "group_task"`, und die Seite blendet die Blöcke aus. Die Endpunkte für Zusagen und Fahrten prüfen weiter `rsvp:view_names` bzw. `carpool:*` und liefern ohne Teambezug 403.
- Erinnerung „Dein Dienst“ und Diensttausch funktionieren unverändert (hängen an `helper_signups`). „Offene Dienste“ geht zusätzlich an die Gruppe, wenn der Dienst ihr gehört.
- Saisonwechsel: nichts zu tun, Dienste hängen am Termin.

### Suche (Teil D)

`GET /search?q=…` (mind. 2 Zeichen, höchstens 80), je Bereich höchstens 8 Treffer, sortiert nach Name bzw. Datum. Jede Abfrage enthält den Rechte-Filter im SQL, nie erst danach im Code (sonst stimmen Grenzen und Zählung nicht).

| Bereich | Wer sucht | gefiltert durch |
| --- | --- | --- |
| Teams | alle | `visibleTeamIds` |
| Termine (Team, Ort, Notiz, Art) | alle | `eventsForActor`-Filter, nur ab 30 Tagen zurück |
| Spieler | wer `player:view` hat | Teams aus `teamsWithAction(actor, "player:view")` plus eigene Kinder; Ehemalige nur mit `squad:manage` |
| Personen (Konten) | Admin | `club_people` (wie Verwaltung) |
| Personen aus „Wer ist wer“ | wer `org:view` hat und Modul `groups` an | Sichtbarkeit je Gruppe, gleiche Funktion wie `organigramm.controller` |
| Mitteilungen (Titel, Text) | alle mit Modul an | `canReadAnnouncement`-SQL |

Technik: `ILIKE` mit `likePattern()`. Bei Vereinsgröße (wenige tausend Zeilen je Tabelle) reicht das ohne Index; `pg_trgm` mit GIN-Index ist der nächste Schritt, wenn Messungen es zeigen (Quellen in Abschnitt 5). Keine Suche über E-Mail-Adressen außer für Admins.

Web: Suchfeld in der Kopfzeile der Shell (Desktop) bzw. Lupe im Menü (Handy), Ergebnisse als Liste nach Bereich, Taste `/` fokussiert. Tastatur und Screenreader nach DESIGN.md.

### Oberfläche

- Neuer Navigationseintrag „Mitteilungen“ (Bereiche, für alle, wenn Modul an), mit Zahl ungelesener.
- `/mitteilungen`: Liste (neueste oben, ungelesen fett), Knopf „Neue Mitteilung“ für alle mit Senderecht.
- `/mitteilungen/[id]`: Text, Abstimmung, für Absender „gelesen von x von y“ und Liste „noch nicht gelesen“ (Namen der Konten).
- Formular: Ziele (Teams, Gruppen, ganzer Verein je nach Recht), Titel, Text, Abstimmung an/aus mit Antworten, Mehrfach, anonym, Frist. Vorschau „Wer bekommt das“ (Zahl der Konten) vor dem Senden, wie `WhoSees`.
- Start-Seite (Trainerstab) und Termine-Seite (Eltern) zeigen die letzten zwei ungelesenen Mitteilungen.
- Text ist reiner Text mit Zeilenumbrüchen und erkannten Links (kein HTML, kein Markdown-Renderer, kein XSS-Weg).

### Zwei Formen (Design-twice) für die Empfänger

| | Form A: Empfängerliste beim Senden | Form B (gewählt): Ziele, Sicht beim Öffnen |
| --- | --- | --- |
| Speicher | eine Zeile je Empfänger (bei Vereinsmitteilung hunderte) | eine Zeile je Ziel, Lesezeilen nur bei Öffnen |
| Neue Spieler im Team | sehen ältere Mitteilungen nicht | sehen sie (z. B. „Saisoninfo“) |
| Wer das Team verlässt | sieht weiter alles | sieht nichts mehr (Datensparsamkeit) |
| Regel | zweite Kopie der Sichtbarkeit beim Senden | dieselbe Regel wie Termine (`visibleTeamIds`) |
| Gelesen „x von y“ | genau, eingefroren | y = heutige Zielgruppe |

B versteckt mehr Verhalten hinter weniger Schnittstelle (eine Funktion `canReadAnnouncement`). Der Versand braucht die Empfänger trotzdem einmal als Abfrage; dafür wird keine neue Regel geschrieben, sondern die vorhandenen Empfängerfunktionen genutzt.

**Prüfung der acht Warnzeichen:**

- Hand-synced list: Sichtbarkeit als Funktion (`canReadAnnouncement`) und als SQL (Liste, Suche). Gegenmittel: ein Tabellentest mit allen Rollen prüft, dass beide gleich entscheiden.
- Two ways to do one task: Empfänger beim Senden vs. Sicht beim Öffnen. Gegenmittel: Versand nutzt `eventRecipients`, `groupMemberIds` und `club_people`, die schon die Regeln von `visibleTeamIds` und `groupIds` abbilden; ein Test prüft „jeder Empfänger kann die Mitteilung öffnen“.
- Information leakage: Push-Text. Gegenmittel: eigener Fall in `buildPush`, Test über alle Arten.
- Keine weiteren Funde.

### Sicherheit

- Nur Teams und Gruppen des eigenen Vereins als Ziel (API prüft, Datenbank erzwingt per FK).
- Senden prüft `announcement:send` je Ziel; fehlt es für ein Ziel, wird nichts gesendet (403, alles oder nichts).
- Abstimmen für ein Kind nur mit `rsvp:answer`-Bezug zum Team; Stimmschlüssel kommt nie ungeprüft vom Client.
- Anonyme Abstimmung: keine Zuordnung in DB, Auskunft, Audit-Log (`poll:vote` ins Audit nur als „abgestimmt“, ohne Antwort).
- Gelesen-Status: nur Absender und Admin. Eltern sehen keine Lesedaten anderer.
- Suche: Rechte-Filter im SQL, Eingabe über `likePattern`, Grenze 80 Zeichen, eigenes Limit pro Minute (`@nestjs/throttler` ist schon da).
- Massenversand: Vereinsmitteilung höchstens 1 je 10 Minuten je Absender (Schutz gegen versehentliches Doppelsenden und Spam), Admin ausgenommen.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehler | Umgang |
| --- | --- | --- |
| Senden | Doppelklick sendet zweimal | Idempotenzschlüssel vom Formular (`clientId`), Unique je Absender und Schlüssel |
| Versand an 400 Konten | Mailserver drosselt | Outbox wiederholt; Worker 50 Zeilen je 15 s, also rund 2 Minuten für 400 Mails, ohne andere Mails zu blockieren (gleiche Warteschlange, Reihenfolge nach Fälligkeit) |
| Abstimmen | zwei Eltern gleichzeitig | Ballot-PK entscheidet; offen: letzte gewinnt, anonym: zweite bekommt 409 mit Hinweis |
| Dienst für Gruppe | Gruppe gelöscht | `set null`, Dienst ist wieder für das Team offen; Hinweis an Trainerstab nicht nötig |
| Suche | sehr kurze Eingabe | unter 2 Zeichen 400, Web sucht erst ab 2 Zeichen mit 250 ms Verzögerung |
| Rückzug | Absender zieht nach Versand zurück | Inhalt geleert, Outbox-Zeilen `pending` dieser Mitteilung werden gelöscht, schon versendete bleiben |

## 3. Codequalität

- Kein neues Versandsystem: `enqueueUserNotices` bekommt die Arten `announcement` und `poll_reminder` (siehe unten), Texte in `mail-texts.ts`, Push in `buildPush`.
- `eventPath` wird zu `noticePath(kind, payload)`: Termin oder Mitteilung. Mail-Fußzeile und Push nutzen dieselbe Funktion (heute schon geteilt).
- Gemeinsamer Baustein für „Konto gehört zum Verein“: `club_people`-View (M11) statt neuer Union.
- Fehlerfälle mit eigener Meldung: Frist vorbei, schon abgestimmt (anonym), Mitteilung zurückgezogen, Ziel nicht erlaubt.
- **Erinnerung vor Fristende:** 24 Stunden vor `poll_closes_at` an alle, die noch nicht abgestimmt haben (Planer in `reminders.ts`, gleiche `reminder_runs`-Sicherung gegen Doppelversand mit Schlüssel `poll:<id>`). `reminder_runs.event_id` ist heute Fremdschlüssel auf Termine; dafür eine eigene kleine Tabelle `poll_reminder_runs(announcement_id PK)`, statt die vorhandene umzubauen.

## 4. Tests

Vorhanden: shared 104, API 308, E2E 76 (Stand M11). Neu, jeweils mit dem Fehler, den sie fangen:

| Test | schützt | schlägt an, wenn |
| --- | --- | --- |
| Rechte-Matrix `announcement:send` (shared, Tabelle) | wer an welches Ziel senden darf | Betreuer oder Kader plötzlich senden darf, Gruppenrecht ignoriert wird |
| `canReadAnnouncement` × SQL-Liste (API, gleiche Fixtures) | eine Regel für Sicht | Liste und Einzelprüfung auseinanderlaufen |
| Jeder Empfänger kann öffnen (API) | Versand = Sicht | Versand an Eltern ohne Flag oder über der Altersgrenze ohne Opt-in |
| Mandantentrennung Ziele (API + DB) | fremde Teams/Gruppen | Ziel aus anderem Verein angenommen wird |
| Anonyme Abstimmung (API) | keine Zuordnung | `poll_votes.voter_key` oder Zeitstempel gesetzt ist, Auskunft die Antwort nennt |
| Stellvertretung (API) | Eltern stimmen für Kind | Eltern ohne `canRsvp`, über Altersgrenze oder für fremdes Kind abstimmen |
| Einfach/Mehrfach, Frist, Rückzug (API) | Regeln der Abstimmung | zwei Antworten bei Einfachauswahl, Stimme nach Frist |
| Ergebnis ab 3 Stimmen (API) | Einzelstimme ablesbar | Zahlen bei 1–2 anonymen Stimmen geliefert |
| Push-Text je Art (API, alle Outbox-Arten) | Befund 2 | neue Art ohne Push-Fall „Termin abgesagt“ zeigt |
| Dienst für Gruppe (API) | Teil C | Nichtmitglied sich einträgt, Mitglied Zusagenamen oder Fahrten sieht |
| Termin für Gruppenmitglied sichtbar (API) | `loadEventFor` = `eventsForActor` | Termin in Liste, aber Detail 404 oder umgekehrt |
| Suche je Rolle (API, Tabelle) | Rechte-Filter | Eltern finden fremde Spieler, Trainer Spieler anderer Teams, Nicht-Admin E-Mails |
| Löschfrist (API) | D2 | alte Mitteilungen nicht gelöscht werden |
| Austritt, Konto löschen, Auskunft (API) | Datenschutz | Lesezeilen/Ballots bleiben nach Löschung, Auskunft fehlt neue Daten |
| Löschkonzept kennt Tabellen (vorhanden, `docs-sync.test.ts`) | Doku | neue Tabelle fehlt im Löschkonzept |
| E2E Mitteilung mit Abstimmung (Browser) | Ablauf Trainer → Eltern | Senden, Lesen, Abstimmen, Gelesen-Zahl |
| E2E Suche (Browser) | Suchfeld | Tastatur `/`, Treffer, Klick führt zur Seite |
| E2E Dienst für Gruppe (Browser) | Teil C | Gruppenmitglied ohne Kind trägt sich ein |

Regression: Termine, Zusagen, Dienste und Erinnerungen bleiben unverändert; die vorhandenen Tests `spieltag`, `m2`, `m5`, `qa-m5` und E2E Dienste müssen grün bleiben, ohne angepasst zu werden. Wenn einer angepasst werden muss, ist das ein Befund.

## 5. Performance

- Liste der Mitteilungen: Index `(club_id, created_at desc)`, Seiten zu 20, Ungelesen-Zahl als eine Abfrage mit `not exists` auf `announcement_reads`.
- Versand an den ganzen Verein: Empfänger einmal laden (eine Abfrage je Zielart), Outbox-Zeilen in einem Insert.
- Suche: 6 kleine Abfragen parallel mit `limit 8`. Bei Vereinsgröße unkritisch; `ILIKE` mit führendem `%` nutzt keinen B-Baum-Index, `pg_trgm` mit GIN ist der Standardweg, falls nötig ([Aiven](https://aiven.io/blog/different-ways-to-search-text-in-postgresql), [Encore](https://encore.dev/articles/postgres-trigram-search)). Nicht in M12.
- Gruppen-Dienste in `eventsForActor`: zusätzlicher `union` über `helper_tasks.group_id in (groupIds)`; Teilindex auf `helper_tasks(group_id) where group_id is not null`.

## 6. Entscheidungen

- **D1 Anonyme Abstimmung: wie anonym?** ENTSCHIEDEN (Nico 16.12.): A, wirklich anonym.
  - A) **Wirklich anonym (empfohlen):** Teilnahme und Stimme getrennt gespeichert, niemand (auch kein Admin, keine Datenbank-Sicherung) kann zuordnen. Folge: die Stimme ist endgültig, Ergebnis erst ab 3 Stimmen.
  - B) Nur Namen ausblenden: Zuordnung bleibt gespeichert, Stimme änderbar. Einfacher, aber „anonym“ stimmt dann nur für die Oberfläche, und die Auskunft müsste die Antwort nennen.
- **D2 Wie lange bleiben Mitteilungen und Abstimmungen?** ENTSCHIEDEN (Nico 16.12.): A, 12 Monate.
  - A) **12 Monate nach dem Senden, dann automatisch gelöscht (empfohlen).** Deckt eine Saison und den Rückblick ab, kürzeste sinnvolle Frist.
  - B) Bis zum Ende der Saison, in der gesendet wurde. Kürzer, aber Mitteilungen im Sommer zur neuen Saison wären sofort weg oder an die falsche Saison gebunden.
  - C) Kein automatisches Löschen, nur durch Absender oder Admin. Widerspricht dem Grundsatz kürzeste Frist.

Technisch entschieden (keine Rückfrage nötig, im Plan begründet): Form B für Empfänger, Abstimmung als Anhang einer Mitteilung, Stimme je Spieler bei Teams und je Konto bei Gruppen und Verein, keine gemischten Ziele bei Abstimmungen, Betreuer und Kaderverantwortliche senden nicht (über Gruppenrecht möglich), Suche mit `ILIKE`, Dienste für Gruppen nach M11 D1.

## 7. Reihenfolge (ein PR, vier Teile als Commits)

1. Teil A Mitteilungen: Migration 0022, Modul, Aktion, `canReadAnnouncement`, API, Versand, Seiten, Tests.
2. Teil B Abstimmungen: Tabellen, Abstimmen mit Stellvertretung, Ergebnis, Erinnerung vor Frist, Tests.
3. Teil C Dienste für Gruppen: Spalte, Rechte beim Eintragen, Terminsicht für Gruppenmitglieder, Seite, Tests.
4. Teil D Suche: Endpunkt, Suchfeld, Tests.
5. Datenschutz: Löschkonzept, Verarbeitungsverzeichnis, Auskunft, Austritt, Konto löschen, Löschlauf.

Danach: `/review`, `/security-review`, `/qa`, `/design-review` der neuen Seiten.

## 8. NOT in scope

- Chat, Antworten oder Kommentare unter Mitteilungen (bewusst später, Roadmap).
- Anhänge (Bilder, PDF): braucht Dateiablage, kommt mit „Medienablage“ (später).
- Geplantes Senden zu einem Zeitpunkt.
- Volltextsuche mit Wortstämmen oder `pg_trgm`.
- Umfragen mit mehreren Fragen und Wellness (M17).
- Push-Ton oder Priorität „wichtig“.

## 9. Was es schon gibt

Outbox mit Kanälen und Schaltern, Erinnerungsplaner, `visibleTeamIds`, `groupMemberIds`, `club_people`, `likePattern`, Modulkatalog mit Datenschutz-Test, `WhoSees`-Baustein, Throttler. Kein Teil von M12 baut davon etwas zweites.

## 10. Prüfzeilen (Reality rows)

- premise-table: Befunde 1–5 mit Fundstelle geprüft (M11-Plan D1, `push.ts` `default`, `permissions.ts` `visibleTeamIds`, `docs-sync.test.ts`). unverified=0.
- already-done: main `d4b9725`, kein Code zu Mitteilungen, Abstimmungen oder Suche vorhanden (`grep` ohne Treffer). pass.
- surface-check: `enqueueUserNotices`, `groupMemberIds`, `likePattern`, `eventRecipients` gelesen, Signaturen passen. pass.
- binding-decisions: M11 D1 = A (Gruppen als Dienstziel mit M12) übernommen; Nico 15.12. kürzeste Fristen → D2; Fremdnamen-Regel beachtet. pass.
- numbers: Testzahlen aus Memory/M11-Stand (shared 104, API 308, E2E 76), Versanddauer aus Worker-Konstanten (50 je 15 s). pass.
- deferred-asks: Issues #16, #17, #18, #40 vollständig abgedeckt; „Chat später“ steht im Roadmap-Text. pass.
- pr-count: ein PR wie M11, plus PR für diesen Plan. pass.
- dependency-fallback: Bau erst nach #63 und #71 (Migrationsnummern). Merge-Reihenfolge im PR genannt.

## Fehlerarten

| Fehlerart | Test | Fehlerbehandlung | sichtbar für Nutzer |
| --- | --- | --- | --- |
| Push-Text falsch | ja | eigener Fall je Art | ja, Text |
| Versand an Unberechtigte | ja | gleiche Regeln wie Termine | nein (kein Versand) |
| Anonyme Zuordnung | ja | getrennte Tabellen | nein |
| Doppelsenden | ja | Idempotenzschlüssel | nein |
| Abstimmen nach Frist | ja | 409 mit Text | ja |

Keine stille Fehlerart ohne Test.

## Worktree-Parallelisierung

Teil D (Suche) ist unabhängig von A bis C, außer dem Bereich „Mitteilungen“ in der Suche, der zuletzt dazukommt. In einem Thread sequentiell bauen; Parallelisierung lohnt sich bei dieser Größe nicht.

## Implementation Tasks

1. Migration 0022 (+ Snapshot), Schema, Modul `announcements`, Aktion `announcement:send` (Katalog, vergebbar, Audit, Labels).
2. `canReadAnnouncement` + Matrix-Tests (shared).
3. `announcement-access.ts` (SQL-Liste) + Gleichheitstest.
4. `announcements.controller.ts`: senden, Liste, Detail, gelesen, zurückziehen, Empfänger-Vorschau.
5. Versand: Arten `announcement`, `poll_reminder` in Mail, Push, `noticePath`; Test über alle Arten.
6. Abstimmung: Tabellen, Abstimmen, Ergebnis, Erinnerung (`poll_reminder_runs`).
7. Dienste für Gruppen: Spalte, Eintragen, `event-access.ts` zweiter Weg, `access`-Feld, Seite.
8. Suche: `search.controller.ts`, Suchfeld in `AppShell`, Tests.
9. Seiten `/mitteilungen`, `/mitteilungen/[id]`, Formular, Navigation, Start/Termine-Hinweis.
10. Datenschutz: Löschfrist im Löschlauf, Auskunft, Austritt, Konto löschen, Löschkonzept, Verarbeitungsverzeichnis.
11. E2E: Mitteilung mit Abstimmung, Suche, Dienst für Gruppe.

## Umsetzung (Stand 16.12.2026)

Gebaut wie geplant (D1 wirklich anonym, D2 12 Monate), mit diesen Abweichungen vom Entwurf oben:

- **Zurückziehen löscht sofort** statt `deleted_at` und geleertem Inhalt: Mitteilung, Ziele, Lesebestätigungen, Antworten und noch nicht versandte Benachrichtigungen sind weg (kürzeste Speicherung; das Audit-Log hält `announcement:withdraw` fest). Es gibt kein Bearbeiten (`edited_at` entfällt).
- **Anonyme Stimmen als Zähler:** statt `poll_votes` mit leerem `voter_key` zählt `poll_options.anonymous_count` hoch. So gibt es je Stimme weder Zeile noch ID noch Reihenfolge, die eine Zuordnung zu `poll_ballots` erlauben könnte. `poll_votes.voter_key` ist deshalb Pflicht (nur offene Abstimmungen).
- **Gelesen:** Absender und Admins sehen „x von y geöffnet“ und auf Knopfdruck die Namen. Wer nur die E-Mail liest, zählt nicht.
- **Ungelesen in der Navigation:** `/me` liefert `unreadAnnouncements`; Zahl am Eintrag „Mitteilungen“ und ein Hinweis auf der Seite „Termine“.
- **Erinnerung „Abstimmung endet bald“:** 24 Stunden vor der Frist genau einmal (`poll_reminder_runs`), nur an Konten ohne Stimme (bei Teams: mit einem Kind ohne Stimme). Wurde die Abstimmung erst innerhalb dieser 24 Stunden gesendet, entfällt sie.
- **„Offene Dienste“ an die Gruppe:** zusätzlich zum Trainerstab an die laufenden Mitglieder der Gruppe, nur mit deren Diensten.
- **Löschen und Auskunft:** Konto löschen entfernt Lesebestätigungen und Stimmen (anonyme Zähler bleiben ohne Bezug im Ergebnis), Spieler anonymisieren die Stimmen für ihn, „Aus dem Verein entfernen“ die Lesebestätigungen im Verein. Die Auskunft nennt gesendete und geöffnete Mitteilungen und Abstimmungen (bei anonymen nur „teilgenommen“). Löschkonzept-Zeile `mitteilungen`, Verarbeitungsverzeichnis 2d.

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope Challenge | scope accepted as-is (vier Issues, ein PR, vier Teile) |
| Architektur | Form B gewählt, 3 Warnzeichen mit Gegenmittel, Push-Befund |
| Codequalität | kein zweites Versandsystem, eigene Tabelle für Fristerinnerung |
| Tests | 18 neue Testgruppen, Regressionsregel für Termine/Dienste |
| Performance | unkritisch bei Vereinsgröße, `pg_trgm` als nächster Schritt |
| Entscheidungen | D1 wirklich anonym, D2 12 Monate (beide Nico 16.12.) |

VERDICT: bereit zum Bau nach dem Merge von #63 und #71.
