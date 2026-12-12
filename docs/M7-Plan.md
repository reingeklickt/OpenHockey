---
name: OpenHockey M7 Plan (Engineering Review)
status: Entwurf, wartet auf Nico (Umfang M7 und D1)
date: 2026-12-12
---

# M7 Spielerkonten ab 16: Engineering-Review und Plan

Geprüft: `V1-Design-Dokument.md` (Rolle "Spieler", "Eltern-Stellvertretung bis 16, pro Verein konfigurierbar, Opt-in-Oberfläche ab 16 später"), `V1-Architektur-Konzept.md:52` (Alter, Opt-in durch den Spieler), der Code auf `main` 12e8923 (nach PR 41).
Ziel: Jugendliche bekommen ein eigenes Konto, sagen selbst zu, tragen sich für Dienste und Fahrten ein und entscheiden ab der Altersgrenze selbst, ob ihre Eltern weiter mitlesen und mitantworten dürfen.
Durchgeführt mit GStack `/plan-eng-review` (im Cloud-Thread installiert, `~/.claude/skills/gstack`). Fragen an Nico laufen über Entscheidungskarten statt über den interaktiven Fragedialog des Skills. Kein Outside Voice (kein Codex in der Cloud, `CODEX_MODE: not_installed`).

Vorbehalt: Nico hat den Umfang von M7 noch nicht gewählt (Karte im Thread "/review": Spielerkonten ab 16, Pilotbetrieb oder Komfort und Restpunkte). Dieser Plan setzt die empfohlene Option um. Fällt die Wahl anders aus, wird er zurückgestellt.

## 0. Wichtigste Befunde vorab

[KRITISCH] (Korrektheit 9/10) Ab der Altersgrenze kann heute niemand mehr für den Spieler zusagen. `parentMayAct` (`packages/shared/src/permissions.ts:134-138`) gibt Eltern ab 16 nur mit `playerOptIn` Zugriff. `playerOptIn` wird nirgends gesetzt (nur Schema `packages/db/src/schema.ts:179` und Lesestellen). Ein Spielerkonto (`players.user_id`, `schema.ts:140`) lässt sich nicht anlegen: nur `privacy.controller.ts:72` und `:275` schreiben die Spalte, beide setzen sie auf `null`. Folge: Am 16. Geburtstag verschwindet das Kind aus der App der Eltern, die Zusagen bleiben offen, Erinnerungen ("Zusage fehlt") gehen an niemanden. Ein U17- oder U20-Team kann OpenHockey heute nicht nutzen.

[KRITISCH] (Sicherheit 9/10) Die Eltern-E-Mail darf nicht zum Spielerkonto werden. Viele Familien teilen eine Adresse. Lädt der Admin den Spieler mit der Adresse eines Elternteils ein, wird das Elternkonto über `ownPlayer` (`permissions.ts:153`, `:227`, `:244`) zum Spieler selbst. Dann gilt die Altersgrenze für dieses Konto nicht mehr, und das Opt-in wäre umgangen. Regel: Ein Konto, das als Elternteil mit dem Spieler verknüpft ist, kann nicht dessen Spielerkonto werden, und umgekehrt kann ein Spielerkonto nicht als Elternteil des eigenen Spielers eingetragen werden. Prüfung beim Einladen und beim Bestätigen (`InvitationsController.accept`, `admin.controller.ts:233`), weil sich zwischen beiden Schritten etwas ändern kann.

[KRITISCH] (Sicherheit 8/10) Nur der Spieler selbst setzt das Opt-in. Nicht die Eltern (sie hätten sonst den Zugriff, über den sie gerade entscheiden), nicht Admin oder Trainer. Eigene Aktion `parent_access:decide` in `can()`, wahr nur bei `actor.ownPlayer.playerId === resource.playerId`. Jede Änderung ins Audit-Log (`writeWithAudit`).

[WICHTIG] (Korrektheit 8/10) Das Opt-in gehört zur Person, die es gegeben hat. Wird ein falsch verknüpftes Spielerkonto getrennt (neu: "Konto trennen" in den Stammdaten), muss `player_opt_in` auf allen Verknüpfungen des Spielers zurück auf `false`. Sonst behält ein Elternteil Zugriff, den ein Fremder erteilt hat. Löscht der Spieler sein Konto selbst (`deleteMe`, `privacy.controller.ts:275`), bleibt seine Entscheidung stehen: es war seine. Beides mit Test.

[WICHTIG] (Korrektheit 8/10) Der Übergang am Geburtstag braucht Vorlauf. Die Regel "Stellvertretung bis 16" ist entschieden (Nico, 08.12.) und bleibt. Damit am Stichtag niemand ohne Zugriff dasteht: 30 Tage vorher eine Mail an die Eltern ("Ab dem 3. März sagt Ben selbst zu. Bitte den Verein um ein eigenes Konto für Ben bitten.") und in den Stammdaten ein Filter "wird bald 16, ohne Konto". Genau einmal je Spieler und Stichtag, über eine kleine Tabelle `age_limit_notices (player_id, limit_date)` mit Unique-Index, im vorhandenen Planer-Takt (`reminders.ts:6`, alle 5 Minuten, Sendefenster `isSendableNow`).

[WICHTIG] (Wartbarkeit 7/10) Die Altersgrenze ist "pro Verein konfigurierbar" (Design-Dokument), es gibt aber keine Oberfläche: `parentProxyAgeLimit` wird nur gelesen. Schalter in den Vereinseinstellungen (nur Admin, Werte 14 bis 18). Senken nimmt Eltern sofort Zugriff, deshalb zeigt die Vorschau vorher die Zahl der betroffenen Spieler ohne Opt-in.

## 1. Scope-Check

**M7 (Vorschlag):**
1. Spielerkonto einladen: In den Stammdaten beim Spieler "Konto einladen" mit E-Mail. Gleicher Weg wie Eltern und Trainer (`invitePerson`, `admin.controller.ts:46`): neue E-Mail bekommt ein Konto mit Link zum Passwort-Setzen, ein bestehendes Konto eine Einladung zum Bestätigen. Neuer Grant `playerSelfId`. Ab welchem Alter: D1.
2. Verknüpfen ist atomar: `UPDATE players SET user_id = $u WHERE id = $p AND user_id IS NULL`. Trifft es keine Zeile, 409 "Der Spieler hat schon ein Konto". Dazu ein Unique-Index auf `players (club_id, user_id) WHERE user_id IS NOT NULL`: ein Konto ist in einem Verein höchstens ein Spieler. `actor-context.ts:33` nimmt heute stillschweigend `own[0]`.
3. Konto trennen (Stammdaten, Admin): setzt `user_id = null` und alle `player_opt_in` des Spielers auf `false`, mit Audit.
4. Bereich "Eltern-Zugriff" auf `/me` für Spieler ab der Altersgrenze: je verknüpftem Elternteil Name und Schalter "darf meine Termine sehen und für mich antworten". Unter der Grenze nur ein Hinweis "Deine Eltern können für dich zusagen, bis du 16 bist."
5. Vorlauf-Mail 30 Tage vor dem Stichtag an die Eltern, Filter in den Stammdaten.
6. Altersgrenze in den Vereinseinstellungen (14 bis 18, Vorschau der Betroffenen beim Senken).
7. Texte für Spieler: Mails und Push sprechen den Spieler direkt an ("Für dich fehlt noch eine Zusage" statt "Für Ben"), `/me` sagt "Deine Termine" statt "Deine Kinder". Dazu im `Recipient` (`packages/db/src/events.ts:36`) ein Feld `selfPlayerId`.
8. Personenliste im Admin (`admin.controller.ts:112`) zeigt auch Spielerkonten. Heute fehlen sie, weil die Liste nur Rollen, Trainer und Eltern sammelt.
9. Datenschutz: Auskunft (`/me/export`) zeigt "Spielerkonto von" und die erteilten Opt-ins. Konto löschen trennt wie bisher (`privacy.controller.ts:275`). Text in `PrivacySettings.tsx:66` passt für Spieler ("Deine Spielerdaten bleiben beim Verein").

**Raus (später):** Spielerkonten per CSV-Import (Spalte `spieler_email`), Opt-in je Bereich (nur Termine, nur Zusagen) statt alles oder nichts, eigene Einwilligung des Spielers ab 16 statt der bisherigen der Eltern (Rechtsfrage, gehört in die Datenschutzprüfung), Kaderverantwortliche dürfen Spielerkonten einladen (heute legt nur der Admin Konten an, `admin.controller.ts:80`), Volljährigkeit (18) als zweite Stufe.

**Komplexität [estimated]:** etwa 16 geänderte oder neue Dateien: `packages/db/src/schema.ts`, Migration `0010_m7_spielerkonten.sql`, `packages/shared/src/schemas.ts` (Grant `playerSelfId`, Opt-in, Altersgrenze), `packages/shared/src/permissions.ts` (`parent_access:decide`), `packages/db/src/events.ts` (`selfPlayerId`), `apps/api/src/admin.controller.ts` (Grants, Prüfungen, Personenliste), `apps/api/src/clubdata.controller.ts` (Konto trennen, Filter), `apps/api/src/app.controller.ts` (`/me/parent-access`, Altersgrenze), `apps/api/src/reminders.ts` (Vorlauf), `apps/api/src/mail-texts.ts`, `apps/api/src/privacy.controller.ts`, Web `app/stammdaten/page.tsx`, `app/me/page.tsx`, `lib/ParentAccess.tsx` (neu), `app/admin/page.tsx`, `app/invite/page.tsx`. Dazu Tests (`m7.test.ts`, `permissions.test.ts`, E2E `spielerkonto.spec.ts`), Seed (ein 16-jähriger Spieler mit Konto in U17) und README. Ein neuer Baustein (Oberfläche `ParentAccess`). Die Komplexitätsschranke des Skills (8+ Dateien) greift.

**Struktur (Skill-Frage `plan-eng-review-structure`):**
- Original-Anordnung: eigener `PlayerAccountController` und eigener `AgeLimitPlanner`, 2 neue Klassen.
- Kleinere Anordnung (empfohlen): Endpunkte in die vorhandenen Controller (`admin`, `clubdata`, `app`), der Vorlauf als eine weitere Art im vorhandenen `ReminderPlanner`. 0 neue Server-Klassen, gleiche Funktionen, gleiche Tests.
- Der Plan folgt der kleineren Anordnung. Keine offenen Abhilfen hängen daran.

**Bibliotheken:** keine neue. Alles läuft über vorhandene Bausteine (Better Auth, Outbox, Planer, `writeWithAudit`). [Layer 1]

## 2. Architektur

```
 Admin (Stammdaten)                    Spieler (ab D1-Alter)                 Eltern
   │ "Konto einladen" (E-Mail)            │                                     │
   ▼                                      │                                     │
 invitePerson(grants.playerSelfId)        │                                     │
   ├─ E-Mail neu  → Konto + linkPlayer ───┤ Mail "Passwort setzen"              │
   └─ E-Mail bekannt → club_invitations ──┤ Mail "Einladung bestätigen"         │
                                          ▼                                     │
                        accept: Prüfungen wiederholen, linkPlayer               │
                        linkPlayer = UPDATE players SET user_id WHERE user_id IS NULL
                                     + Sperre: Konto ist nicht Elternteil dieses Spielers
                                          │                                     │
                                          ▼                                     │
                        /me: eigene Termine, Zusagen, Dienste, Fahrten           │
                             (ownPlayer, permissions.ts schon vorhanden)         │
                                          │ ab Altersgrenze                      │
                                          ▼                                     ▼
                        "Eltern-Zugriff": PATCH /me/parent-access/:linkId  ──► parentMayAct()
                        can(parent_access:decide) nur ownPlayer, Audit          sieht/antwortet nur mit Opt-in

 ReminderPlanner (alle 5 min, Sendefenster)
   └─ age_limit: Spieler mit Stichtag in ≤30 Tagen → INSERT age_limit_notices ON CONFLICT DO NOTHING
                 → nur bei neuer Zeile: Mail an Eltern (Outbox)
```

Befunde:

[KRITISCH] (Korrektheit 8/10) Doppelte Bestätigung. Zwei offene Einladungen (zwei E-Mails für denselben Spieler) oder Einladen und gleichzeitiges Bestätigen dürfen nicht zwei Konten verknüpfen. Darum die bedingte Aktualisierung plus Unique-Index, nicht "lesen, prüfen, schreiben". Test mit zwei parallelen `accept`.

[WICHTIG] (Sicherheit 8/10) Falsche E-Mail heißt: ein Fremder sieht den Plan des Teams und kann über `privacy:export` (`permissions.ts:286-298`) die Auskunft zum Spieler abrufen. Das gilt heute genauso für Eltern-Einladungen mit neuer E-Mail (Grants sofort, `admin.controller.ts:54`). Gleiches Verhalten, aber sichtbar machen: die Stammdaten zeigen beim Spieler "Konto: aktiv (E-Mail)" oder "eingeladen", und "Konto trennen" ist ein Klick. Die Bestätigungsmail an das neue Konto nennt den Spieler mit Vornamen, damit ein Fremder es merkt.

[WICHTIG] (Korrektheit 7/10) Wechselnde Altersgrenze. Alle Stellen rechnen `ageOn(birthDate, now) < limit` (`permissions.ts:136`, `events.ts:64`, `events.ts:112`). Senken wirkt sofort und für alle. Die Vorschau (Anzahl betroffener Spieler ohne Opt-in) ist eine reine Abfrage mit derselben Funktion `ageOn` aus `@openhockey/shared`, kein eigener SQL-Altersvergleich (der weicht bei Schaltjahren ab).

[INFO] (Korrektheit 7/10) Stichtag bei Geburtstag am 29. Februar. `ageOn` zählt den 1. März als Geburtstag in Nicht-Schaltjahren. Die Vorlauf-Mail nennt dasselbe Datum, berechnet über eine neue reine Funktion `ageLimitDate(birthDate, limit)` in `packages/shared/src/permissions.ts` neben `ageOn`, mit Test für den 29. Februar.

**Ein echter Fehlerfall je neuem Weg:**
- Einladung: Mail kommt nicht an (Spam). Vorhanden: "erneut senden" (`admin.controller.ts:163`, `:177`). Gilt auch für Spielerkonten.
- Opt-in: Spieler schaltet aus, während ein Elternteil gerade zusagt. Die Zusage prüft `can()` in derselben Anfrage, der Rest ist eine Frage der Reihenfolge. Danach sieht der Elternteil nichts mehr. Kein Sonderfall nötig.
- Vorlauf: Planer fällt eine Woche aus. Die Abfrage nimmt alle Spieler mit Stichtag in ≤30 Tagen, also auch die verpassten, solange der Stichtag noch nicht vorbei ist. Nach dem Stichtag keine Mail mehr (sie käme zu spät und verwirrt).

## 3. Codequalität

[WICHTIG] (Wartbarkeit 8/10) Ein Weg für das Verknüpfen. `linkPlayerAccount(tx, clubId, userId, playerId)` in `admin.controller.ts` neben `applyGrants`, genutzt von `invitePerson` (neues Konto) und `accept` (bestehendes Konto). Die Elternsperre steckt in derselben Funktion, damit kein Aufrufer sie vergisst.

[WICHTIG] (Wartbarkeit 7/10) `mergeGrants` (`admin.controller.ts:72`) kennt den neuen Grant nicht. Zwei Einladungen an dieselbe E-Mail (erst als Elternteil von Anna, dann als Spieler Ben) müssen beide Teile behalten. `playerSelfId` gewinnt die neuere Einladung, `parentOfPlayerIds` darf dann den eigenen Spieler nicht enthalten (sonst 400).

[INFO] (Wartbarkeit 6/10) Die Personenliste im Admin baut die IDs aus drei Quellen (`admin.controller.ts:112`). Eine vierte (Spielerkonten) kommt dazu. Kein Umbau, nur die Quelle ergänzen.

[INFO] (Wartbarkeit 6/10) Texte. `mail-texts.ts:47`, `:54`, `:67`, `:104`, `:108` nehmen `children[0]` oder `list(children)`. Mit `selfPlayerId` wird daraus "dich" bzw. "du". Eine Hilfsfunktion `who(p)` statt fünf Sonderfällen.

## 4. Tests

Vorhanden [measured: grep am 12.12. auf 12e8923]: 249 Testfälle in API und `shared`, 42 E2E-Tests. Rahmen: Vitest gegen echtes Postgres 16, Playwright mit eigener Datenbank (`apps/e2e/playwright.config.ts`).

**Neu, API (`apps/api/src/m7.test.ts`):**
- Einladen mit neuer E-Mail verknüpft sofort, Spieler sieht seine Termine (`/me/events`) und kann zusagen.
- Einladen mit bestehender E-Mail verknüpft erst nach `accept`.
- Eltern-E-Mail als Spielerkonto: 400 beim Einladen, und 400 beim `accept`, wenn die Elternverknüpfung erst nach der Einladung entstand.
- Zweites Konto für denselben Spieler: 409. Zwei parallele `accept`: genau eines gewinnt.
- Opt-in: Elternteil eines 16-Jährigen sieht nichts, Spieler schaltet ein, Elternteil sieht Termine und darf zusagen, Spieler schaltet aus, wieder nichts. Elternteil, Admin und Trainer bekommen auf `PATCH /me/parent-access/:id` 403 bzw. 404.
- Konto trennen setzt Opt-ins zurück. Konto löschen durch den Spieler lässt sie stehen.
- Vorlauf: genau eine Mail je Spieler und Stichtag, auch bei zwei Planerläufen; keine Mail nach dem Stichtag; keine Mail, wenn der Spieler schon ein Konto hat; 29. Februar.
- Altersgrenze: nur Admin ändert, 14 bis 18, Vorschau zählt richtig.
- Mails an Spieler sagen "dich", an Eltern den Vornamen.
- Regression: Eltern unter der Grenze unverändert (vorhandene Tests in `api.test.ts`, `m2.test.ts`, `m5.test.ts` müssen grün bleiben).

**Neu, `packages/shared/src/permissions.test.ts`:** `parent_access:decide` nur für den Spieler selbst; `ageLimitDate` inkl. 29. Februar.

**Neu, E2E (`apps/e2e/tests/spielerkonto.spec.ts`):** Admin lädt den Spieler aus den Stammdaten ein, Spieler setzt das Passwort über den Mail-Link, sagt zu, schaltet den Eltern-Zugriff ein, Elternteil sieht den Termin. Seed: ein Spieler mit 16 Jahren in U17 ohne Konto, ein Elternteil dazu.

**Test Plan (Seiten):** `/stammdaten` (Konto einladen, trennen, Filter), `/invite` (Spieler-Einladung), `/me` (Spieleransicht, Eltern-Zugriff), `/admin` (Altersgrenze, Personenliste). Kritischer Pfad: Einladen → Passwort setzen → zusagen → Opt-in → Elternansicht.

## 5. Performance

[INFO] (6/10) Der Vorlauf ist eine Abfrage über die Spieler eines Vereins je Lauf, gefiltert in der Anwendung über `ageLimitDate`. Bei einigen hundert Spielern unkritisch [estimated]. Mit `age_limit_notices` als Ausschluss im SQL bleibt die Mailmenge klein. Kein Index nötig außer dem Unique-Index.

Sonst nichts Neues: `/me` und die Rechte laufen über `loadActorContext`, das schon heute das eigene Spielerkonto lädt (`actor-context.ts:33`).

## 6. Entscheidungen

- **D1 (offen, Karte an Nico): Ab welchem Alter darf ein Spieler ein eigenes Konto haben?**
  - A (empfohlen): ab 14. Die Eltern behalten bis zur Altersgrenze ihren Zugriff, der Übergang am Stichtag ist dann kein Bruch. Unter der Grenze sehen beide dasselbe und dürfen beide antworten.
  - B: erst ab der Altersgrenze (16). Weniger Konten von Minderjährigen, aber am Stichtag steht man ohne Konto da, wenn der Verein nicht vorher einlädt.
  - C: jedes Alter. Größter Datenschutzaufwand bei Kindern, kaum Nutzen.
- **Opt-in alles oder nichts** (Empfehlung, keine Karte): ein Schalter je Elternteil. Die vier Einzel-Flags (`can_view_schedule` usw.) bleiben im Datenmodell für später.
- **Stellvertretung bis 16 bleibt** (Nico 08.12., bindend): keine Kulanzzeit nach dem Stichtag.

## 7. Abhängigkeiten und Reihenfolge

Ein PR. Migration 0010 nach 0009 (M6). Kein Bezug zu offenen PRs (PR 41 ist gemergt).

## 8. NOT in scope

Siehe "Raus (später)" in Abschnitt 1. Dazu: keine Änderung an der Einwilligungslogik, keine eigene Spieler-App, keine Freigabe von Ausfallmeldungen an andere Spieler.

## 9. Was es schon gibt

- Rechte für das eigene Spielerkonto: `ownPlayer` in `permissions.ts` (Termine, Zusagen, Dienste, Fahrten, Auskunft, Löschantrag) und `actor-context.ts:33`.
- Empfänger: `eventRecipients` und `playerRecipients` (`events.ts:44-127`) beziehen `players.user_id` schon ein.
- Vereinszugehörigkeit über Spielerkonto: `auth.guard.ts:42`, `clubdata.controller.ts:37`.
- Konto löschen trennt das Spielerkonto (`privacy.controller.ts:275`), Anonymisieren auch (`:72`).
- Einladungsweg mit Hash-Token, Ablauf, erneut senden (`admin.controller.ts:46-78`, `:163-195`, `:202-260`).
- Planer mit Sendefenster und "genau einmal" über Tabelle (`reminders.ts`).

## 10. Umsetzungsschritte

1. Migration 0010: `age_limit_notices`, Unique-Index `players (club_id, user_id) WHERE user_id IS NOT NULL`. Seed ergänzen.
2. `shared`: Grant `playerSelfId` im Einladungsschema, `ageLimitDate`, Aktion `parent_access:decide`, Tests.
3. API: `linkPlayerAccount`, Prüfungen in `invitePerson`, `mergeGrants`, `accept`; Personenliste; "Konto trennen" und Filter in `clubdata`; `/me/parent-access` (GET, PATCH); Altersgrenze mit Vorschau.
4. API: `selfPlayerId` im `Recipient`, Texte; Vorlauf im Planer.
5. Web: Stammdaten (einladen, Status, trennen, Filter), `/me` (Spieleransicht, `ParentAccess`), `/admin` (Altersgrenze), `/invite` (Spieler-Einladung).
6. Tests (API, shared, E2E), README (Abschnitt Spielerkonten), `/review`.

## Worktree-Parallelisierung

Nicht lohnend: Schritte 3 bis 5 hängen am Schema und an `shared` aus 1 und 2. Ein Strang.

## Fehlerarten

| Weg | Fehler | Abgedeckt |
|---|---|---|
| Einladen | Eltern-E-Mail wird Spielerkonto | Sperre beim Einladen und Bestätigen, Test |
| Bestätigen | zwei Konten für einen Spieler | bedingtes Update + Unique-Index, Paralleltest |
| Trennen | fremdes Opt-in bleibt | Reset beim Trennen, Test |
| Opt-in | Elternteil setzt es selbst | `can()` nur `ownPlayer`, Test |
| Vorlauf | doppelte Mail / Mail nach Stichtag | Unique-Tabelle, Zeitfilter, Tests |
| Altersgrenze | Senken sperrt viele Eltern | Vorschau mit Anzahl vor dem Speichern |

## Offene Entscheidungen

- Umfang von M7 (Karte an Nico, Empfehlung "Spielerkonten ab 16").
- D1: Alter für Spielerkonten (Empfehlung A, ab 14).

## Completion Summary

- Scope Challenge: Komplexitätsschranke ausgelöst (etwa 16 Dateien), Struktur: kleinere Anordnung ohne neue Server-Klassen, Umfang wie vorgeschlagen, D1 offen.
- Architektur: 6 Befunde (2 kritisch, 3 wichtig, 1 Info), alle im Plan.
- Codequalität: 4 Befunde (2 wichtig, 2 Info), alle im Plan.
- Tests: Testplan oben, 3 neue Testdateien plus Ergänzungen; Regressionen über vorhandene Tests.
- Performance: 1 Info, kein Handlungsbedarf.
- Outside Voice: nicht gelaufen (kein Codex in der Cloud).
- REALITY: premise-table pass (Belege mit Datei:Zeile, unverified=1: Rechtslage Art. 8 DSGVO für die Einwilligung ab 16 nicht geprüft, gehört in die Datenschutzprüfung); already-done pass (`git log origin/main` seit 08.12.: keine Spielerkonto-Funktion, `players.user_id` wird nur auf `null` gesetzt); surface-check pass (Routen `/admin/users`, `/invitations/accept`, `/me/events` im Code geprüft, neue Routen als neu markiert); binding-decisions pass (Stellvertretung bis 16, Rolle Kaderverantwortlicher, Konten nur durch Admin); numbers pass (Testzahlen gemessen, Dateizahl und Last [estimated]); deferred-asks pass (kein Issue); pr-count pass (ein PR).

## Nächste Schritte

Nach Nicos Wahl und D1: M7 bauen, dann `/review`, dann `/qa`.
