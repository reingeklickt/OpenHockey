# M14 Teams und Kader: Plan

Stand: 16.12.2026 · Basis: main 682a16f (0.5.0 + M13) · Milestone „M14 Teams und Kader“, Issues #89 bis #92

Ziel: Die Vereinsstruktur so ausbauen, dass große Vereine ihre Mannschaften gliedern, Spieler in mehreren Teams führen und Teilgruppen bilden können. Grundlage für Reihen, Aufstellungen und Wettbewerbe in M15. Alle vorhandenen Funktionen bleiben, alte Daten bekommen Standardwerte, die heutiges Verhalten genau erhalten.

## Entscheidungen von Nico (16.12.)

| Nr. | Frage | Entscheidung |
| --- | --- | --- |
| E1 | Umfang zuerst | Struktur: Bereiche, Kaderart, Trainerstab mit Zeitraum, Teilgruppen. Maßnahmen (#93), Kaderplanung (#94), Export (#95) danach |
| E2 | Zweitteam und Gast | je Zuordnung wählbar: alle Termine oder nur nominierte (Standard bei Zweitteam und Gast: nur nominiert) |
| E3 | Bereiche | ordnen und tragen Bereichsgruppen mit Rechten aus dem festen Katalog für alle Teams des Bereichs; eine Ebene |
| E4 | Trainerstab | nur mit Konto; neu Beginn und Ende je Funktion und Historie; offene Einladung = geplant |
| E5 | Teilgruppen | auch Ziel für Termine und Mitteilungen; Spieler und Eltern sehen nur die eigene Gruppe |
| E6 | Reihenfolge | neuer M14, bisherige M14 bis M19 heißen jetzt M15 bis M20 |
| D1 | Sicht von Spielern und Eltern | nur eingeladene Termine (Nico 16.12. 21:59 UTC) |

## Was schon da ist

- `team_memberships` mit Zeitraum (`valid_from`, `valid_to`), Ausschlusszwang je (Spieler, Team), mehrere Teams gleichzeitig technisch möglich (`schema.ts`, Migration 0001). `role_in_team` (Text, immer `player`) ist ungenutzt.
- Rückennummer je Team (`player_numbers`), Position und Schusshand am Spieler (M10).
- `staff_assignments` (Nutzer, Team, Funktion, Titel) ohne Zeitraum, eindeutig je (Nutzer, Team, Funktion). Saisonwechsel kopiert ihn (`rollover.controller.ts:99`).
- Gruppen des Vereins oder eines Teams mit Funktionen, Amtszeiten und Rechtebündeln aus `GRANTABLE_ACTIONS` (M11). `loadActorContext` macht daraus `GroupGrant { teamId }`, `grantsOf` ist die eine Quelle für `can()` und `visibleTeamIds`.
- Wer zu einem Termin gehört, steht an wenigen Stellen: `teamPlayersAt` und `playerTeamIdsAt` (`packages/db/src/events.ts`), `eventRecipients` (Mails, Push, Erinnerungen), `rsvp:answer` über `playerTeamIdsAtStart`, Sicht über `visibleTeamIds` und `eventsForActor` (`event-access.ts`).
- Mitteilungen an Team, Gruppe oder Verein (`announcement_targets`), Lesesicht in `canReadAnnouncement` und als SQL in `announcement-access.ts` (Test vergleicht beide).
- Trainingspläne mit optionaler Spielerliste (`training_plan_players`, M13).

## Scope Challenge

Vier Issues, ein Fundament. Kleinere Varianten geprüft:

- Nur Teilgruppen und Zweitteam (ohne Bereiche, ohne Zeitraum am Stab): von Nico verworfen (E1).
- Bereiche nur zum Ordnen: verworfen (E3), weil Jugendleitung heute jedes Team einzeln braucht.

Ergebnis: Umfang wie Issues, zwei Bau-PRs (Teil A+B, Teil C+D), weil C und D dieselbe neue Regel „eingeladen“ brauchen und A+B davon unabhängig sind.

## Teil A: Bereiche (#89)

> Begriff in der Oberfläche: **Abteilung** (z. B. Abteilung Nachwuchs). „Bereich“ steht in der App schon für Menüabschnitte und die Modul-Schalter unter Einstellungen. Im Code und in der Datenbank heißt es weiter `areas`.

**Daten.** Neue Tabelle `areas (id, club_id, name, sort, archived_at)`, Name je Verein eindeutig (ohne Groß/Klein). Bereiche hängen am Verein, nicht an der Saison: „Nachwuchs“ bleibt über Jahre gleich. `teams.area_id` nullable, zusammengesetzter Fremdschlüssel `(area_id, club_id) → areas(id, club_id)` (Mandantentrennung in der Datenbank wie bei Gruppen). `groups.area_id` nullable, CHECK: höchstens eines von `team_id` und `area_id`.

**Rechte.** Eine Bereichsgruppe gibt ihre Rechte für jedes Team, dessen `area_id` passt, auch für später angelegte. Umsetzung im Lader: `loadGroupGrants` liest zu Bereichsgruppen die Teams des Bereichs und erzeugt je Team ein `GroupGrant { teamId }`. `grantsOf`, `can()` und `visibleTeamIds` bleiben unverändert (eine Rechtequelle, keine zweite Prüfung). Archivierte Teams sind schon heute schreibgeschützt, die Rechte gelten dort nur lesend.

Zwei Formen geprüft:

| Form | Vorteil | Nachteil |
| --- | --- | --- |
| A: Bereich im Lader in Teams auflösen | `permissions.ts` bleibt rein und gleich, Rechte-Matrix unverändert | eine Abfrage mehr je Anfrage (nur wenn es Bereichsgruppen gibt) |
| B: `Bundle.areaId` und Teams je Bereich im Kontext | Regel sichtbar im Rechtekern | jede Ressource bräuchte ihre `areaId`, viele Aufrufer ändern |

Gewählt: **A**.

**Sichtbarkeit.** `group_visibility = team` heißt bei Bereichsgruppen „alle mit Bezug zu einem Team des Bereichs“. Organigramm („Wer ist wer“) zeigt Bereiche als Abschnitt.

**Oberfläche.** Stammdaten: Bereiche anlegen, umbenennen, sortieren, archivieren; Team einem Bereich zuordnen. Teamlisten (Stammdaten, Kader, Kalender, Teamwahl) gruppieren nach Bereich, Teams ohne Bereich unter „Weitere Teams“. Gruppen-Seite: Gruppe für Verein, Bereich oder Team. Saisonwechsel übernimmt `area_id` ins neue Team.

**Rechteaktion.** Bereiche pflegt, wer `team:manage` für den Verein hat (heute nur Admin). Keine neue Aktion.

## Teil B: Trainerstab mit Zeitraum (#91)

**Daten.** `staff_assignments` bekommt `id`, `valid_from` (Standard jetzt, Altbestand: Saisonbeginn des Teams), `valid_to` (nullable). Der eindeutige Index (Nutzer, Team, Funktion) wird zum Ausschlusszwang über den Zeitraum (`btree_gist`, wie bei Gruppenmitgliedern): dieselbe Funktion darf nicht doppelt gleichzeitig laufen, nacheinander schon.

**Regel „laufend“.** Rechte gibt nur ein laufender Eintrag (`valid_from <= jetzt < valid_to`). Stellen, die den Stab lesen, filtern auf laufend: `loadActorContext`, `staffOrAdminIds`, Organigramm, Personenliste, Kontakte, `club-leave`. Eine Hilfsfunktion `activeStaff(now)` in `packages/db` als einzige Bedingung.

**Beenden statt löschen.** „Herausnehmen“ setzt `valid_to` (Historie bleibt). Löschen nur für künftige oder versehentliche Einträge (wie Amtszeiten in M11). Konto löschen und Person aus dem Verein entfernen beenden laufende Einträge und löschen künftige.

**Geplant.** Ein künftiger Eintrag (`valid_from` in der Zukunft) erscheint als „ab TT.MM.“ im Stab. Eine Einladung mit Trainerstab-Funktion legt nach Bestätigung den Eintrag an; solange sie offen ist, zeigt der Stab sie als „eingeladen“ (aus `club_invitations`, keine zweite Speicherung).

**Saisonwechsel.** „Trainerstab übernehmen“ kopiert nur laufende Einträge, `valid_from` = Saisonstart des neuen Teams.

## Teil C: Teilgruppen im Team (#92)

**Daten.** `team_subgroups (id, team_id, club_id, name, sort)`, Name je Team eindeutig. `team_subgroup_members (subgroup_id, player_id)`. Eine Teilgruppe gehört zu einem Team einer Saison; der Saisonwechsel kopiert Teilgruppen ohne Mitglieder nur auf Wunsch (Haken „Teilgruppen übernehmen“, Mitglieder, die im neuen Team sind, gehen mit).

**Pflege.** Wer `training:plan` oder `event:create` im Team hat, pflegt Teilgruppen (Trainerstab außer Betreuer). Mitglieder nur aus dem aktuellen Kader des Teams.

**Nutzung.**
- Termin: optional `events.subgroup_id`. Eingeladen sind dann nur Mitglieder der Teilgruppe (plus Nominierte, Teil D).
- Mitteilung: neues Ziel `subgroupId` in `announcement_targets`. Lesen dürfen Mitglieder (Spieler selbst, Eltern mit Stellvertretung) und wer im Team `announcement:send` hat.
- Trainingsplan: Auswahl „Teilgruppe“ füllt die Spielerliste (Kopie wie heute, der Plan bleibt unabhängig, wenn sich die Gruppe ändert).

**Sicht.** Spieler und Eltern sehen nur Teilgruppen, in denen ihr Kind bzw. sie selbst sind, ohne Liste der anderen Mitglieder bei Teilgruppen, in denen sie nicht sind (E5). Der Trainerstab sieht alle.

## Teil D: Stammteam, Zweitteam, Gast (#90)

**Daten.** `team_memberships` bekommt:
- `kind` (`primary` | `secondary` | `guest`), Standard `primary`.
- `position` (wie `player_position`), nullable. Leer = Position am Spieler (M10) gilt.
- `events_scope` (`all` | `nominated`). Standard `all` bei `primary`, `nominated` bei `secondary` und `guest` (E2).

Höchstens ein laufendes `primary` je Spieler (Ausschlusszwang). **Altbestand:** Überlappen heute zwei Mitgliedschaften eines Spielers, bleibt die ältere `primary`, die anderen werden `secondary` mit `events_scope = all`. So ändert sich für niemanden, welche Termine er bekommt.

`event_nominations (event_id, player_id, nominated_by, created_at)`: Nominierung eines Spielers zu einem Termin. Nominieren darf, wer im Team des Termins `event:update` hat.

**Eine Regel „eingeladen“.** Ein Spieler ist zu einem Termin eingeladen, wenn er zum Terminbeginn im Team ist und
1. `events_scope = all` gilt und der Termin keine Teilgruppe hat oder er Mitglied der Teilgruppe ist, **oder**
2. er für diesen Termin nominiert ist.

Diese Regel lebt an genau einer Stelle als SQL in `packages/db/src/events.ts` (`invitedPlayersAt(q, event)` ersetzt `teamPlayersAt` bei Terminen; `isInvited(q, eventId, playerId)` ersetzt `playerTeamIdsAt` bei Zusagen) und als reine Funktion `invitedBy(rule)` in `packages/shared` für Tests. Ein Test vergleicht beide wie bei Mitteilungen.

Verbraucher, die umgestellt werden: Zusagen (Liste, Antworten, `rsvp:answer` mit `invited` statt `playerTeamIdsAtStart`), Mails und Push (`eventRecipients`), Erinnerungen (`reminders.ts`), Anwesenheit (Vorbelegung und Speichern), Fahrgemeinschaften (`carpool:join`), Trainingsplan am Termin, Zähler auf der Terminseite.

**Kaderliste.** Zeigt je Spieler die Art (Stammteam, Zweitteam, Gast), bei Zweitteam und Gast das Stammteam, und die Position im Team. Aufnehmen ins Team mit Art und Terminen (alle / nur nominiert). Teamwechsel-Antrag (M2) ändert nur das Stammteam; Zweitteam und Gast vergibt, wer `squad:manage` hat.

**Terminseite.** Abschnitt „Nominieren“ für den Trainerstab: Spieler mit Zweitteam/Gast und „nur nominiert“ ankreuzen. Nominieren lädt ein (Mail/Push wie bei einem neuen Termin), Zurücknehmen gibt Zusage, Dienst und Fahrt frei wie beim Teamwechsel (`releasePlayersFromTeam`-Muster).

### Umsetzung Teil C+D: Abweichungen und Präzisierungen

- **Sicht (D1) genauer:** Über Kind oder eigenen Spieler sieht man einen Termin, wenn der Spieler eingeladen ist **oder** der Termin keine Teilgruppe hat und der Spieler gerade mit „alle Termine“ im Team ist. So bleiben vergangene Termine vor dem Eintritt wie bisher sichtbar. Eine Bedingung in `event-access.ts` (`teamEventsCond`) für Terminseite, „Meine Termine“, Kalender, Kalender-Abo und Suche.
- **Lesen von Mitteilungen an Teilgruppen:** Mitglieder (Spieler, Eltern mit Plan-Sicht) und wer das Team über Rechte sieht (Trainerstab, Gruppen, Admin), wie Termine.
- **API ohne Angabe der Art:** Aufnahme ohne `kind` wird Stammteam, wenn noch keins läuft, sonst Zweitteam mit „alle Termine“ (wie bisher). Die Oberfläche schickt die Art immer mit; dort startet ein Zweitteam mit „nur nominierte Termine“ (E2).
- **Neue Teilgruppe am Termin:** Wer danach nicht mehr eingeladen ist, verliert Zusage und Mitfahrt (wie beim Zurücknehmen einer Nominierung).
- **Löschen einer Teilgruppe:** 409, solange ein kommender, nicht abgesagter Termin sie nutzt.
- **Noch nicht gebaut:** Teilgruppen beim Saisonwechsel übernehmen (Haken). Bis dahin legt der Trainerstab sie im neuen Team neu an.

## D1: Sicht von Spielern und Eltern (entschieden: A)

Sehen Spieler und Eltern Termine, zu denen sie nicht eingeladen sind?

- **A (Empfehlung): nur eingeladene.** „Meine Termine“, Kalender, Kalender-Abo und Terminseite zeigen Spielern und Eltern nur Termine, zu denen ein Spieler, für den sie handeln, eingeladen ist. Trainerstab, Gruppen mit `event:view` und Admin sehen wie bisher alle Termine des Teams. Umsetzung: `eventsForActor` und `loadEventFor` prüfen für den Spieler-/Eltern-Weg die Einladung statt nur das Team.
- B: alle Teamtermine sichtbar, nur Eingeladene bekommen Zusage, Mails und Erinnerungen.

## Datenschutz

- Neue Personendaten: Teilgruppen-Mitgliedschaft, Nominierung, Art und Position im Team, Zeitraum im Trainerstab. Alles sportliche Organisationsdaten, keine besonderen Kategorien.
- Auskunft (`privacy.controller.ts`) liefert Teilgruppen, Nominierungen, Art/Position je Team und Stab-Zeiträume.
- Anonymisieren löscht Teilgruppen-Mitgliedschaften und Nominierungen des Spielers; Mitgliedschaften bleiben wie heute ohne Namen.
- Konto löschen: `event_nominations.nominated_by` auf NULL, Stab-Einträge wie oben.
- Löschkonzept und Verarbeitungsverzeichnis: Zeilen für Bereiche (keine Personendaten), Teilgruppen, Nominierungen (Löschfrist wie Zusagen).

## Tests

- **shared:** Rechte-Matrix unverändert (Snapshot); `invitedBy` mit allen Fällen (Stammteam alle, Teilgruppe, Zweitteam nominiert/nicht, Gast, Zeitpunkt vor Wechsel); `canReadAnnouncement` mit Teilgruppe.
- **API** (`m14.test.ts`): Bereich anlegen, Team zuordnen, fremder Verein 404; Bereichsgruppe mit `event:create` darf in jedem Team des Bereichs anlegen, auch in einem danach angelegten, nicht in anderen Teams; Gruppe mit `team_id` und `area_id` → 400. Stab: beendeter Eintrag gibt keine Rechte, künftiger noch nicht, überlappend → 409, Saisonwechsel kopiert nur laufende. Teilgruppe: Termin nur für Teilgruppe lädt nur Mitglieder ein (Zusage anderer 403, Mails nur an Mitglieder), Mitteilung an Teilgruppe für andere unsichtbar. Kaderart: zweites `primary` → 409, Zweitteam nur nominiert bekommt keine Mail bis zur Nominierung, Nominierung zurücknehmen gibt Zusage frei; Migration Altbestand: überlappende Mitgliedschaften behalten alle Termine.
- **SQL gegen Funktion:** `invitedPlayersAt` gegen `invitedBy` mit derselben Fixture.
- **Regression:** alle bestehenden Tests ohne Änderung grün (Standardwerte erhalten Verhalten).
- **E2E** (`kader-struktur.spec.ts`): Bereich anlegen und Team zuordnen; Teilgruppe Torhüter, Torhütertraining nur für Torhüter, Elternteil eines Feldspielers sieht es nicht; Spieler als Zweitteam „nur nominiert“ aufnehmen, nominieren, Zusage geben.

## Performance

Vereinsgröße bis einige hundert Spieler. `invitedPlayersAt` ist eine Abfrage mit zwei `exists`; Indizes auf `team_subgroup_members(player_id)`, `event_nominations(event_id)`, `teams(area_id)`. Der Lader macht eine zusätzliche Abfrage nur, wenn die Person in einer Bereichsgruppe ist.

## Fehlerfälle

| Fall | Antwort |
| --- | --- |
| Zweites laufendes Stammteam | 409 „Spieler hat schon ein Stammteam“ |
| Überlappende Stab-Funktion | 409 |
| Gruppe mit Team und Bereich | 400 |
| Teilgruppen-Mitglied nicht im Kader | 400 |
| Nominierung eines Spielers, der nicht im Team ist | 400 |
| Bereich eines anderen Vereins | 404 |
| Bereich archivieren mit Teams | erlaubt, Teams bleiben zugeordnet, neue Zuordnung nicht mehr möglich |

## Ausbaufähigkeit

- Bereich als Baum später: `areas.parent_id` nullable ergänzen, Lader löst rekursiv auf. Keine Datenübernahme.
- Reihen und Aufstellungen (M15) nutzen Teilgruppen als Vorlage, Aufstellung je Spiel als eigene Tabelle.
- Maßnahmen (#93) nutzen `event_nominations` und Teilgruppen-Muster für teamübergreifende Teilnehmerkreise.
- Kaderplanung (#94) nutzt künftige `team_memberships` und `staff_assignments` mit `valid_from` in der Zukunft (heute schon möglich).

## NOT in scope

- Maßnahmen über mehrere Teams (#93), Kaderplanung (#94), Export (#95).
- Trainerstab ohne Konto (E4).
- Frei anlegbare Verteiler-Gruppen ohne Rechte, Objektfreigaben (erst mit Medien und Video).
- Bereich als mehrstufiger Baum.

## Umsetzung in zwei PRs

1. **PR Teil A + B** (Migration 0025): Bereiche, Bereichsgruppen im Lader, Stab mit Zeitraum, Oberfläche Stammdaten/Gruppen/Teamlisten.
2. **PR Teil C + D** (Migration 0026): Teilgruppen, Kaderart, Nominierungen, Regel „eingeladen“ samt allen Verbrauchern, Mitteilungen an Teilgruppen, Oberfläche Kader und Terminseite.

## Implementation Tasks

1. Migration 0025: `areas`, `teams.area_id`, `groups.area_id` + CHECK, `staff_assignments` mit `id`, `valid_from`, `valid_to`, Ausschlusszwang; Altbestand befüllen.
2. Lader: Bereichsgruppen in Teams auflösen; `activeStaff` an allen Lesestellen.
3. API Bereiche (CRUD, Team zuordnen), Gruppen mit Bereich, Stab beenden/löschen/planen, Saisonwechsel.
4. Oberfläche Stammdaten, Gruppen, Teamlisten nach Bereich, Stab-Historie.
5. Migration 0026: `team_subgroups`, `team_subgroup_members`, `events.subgroup_id`, `announcement_targets.subgroup_id`, `team_memberships.kind/position/events_scope`, `event_nominations`; Altbestand.
6. Regel „eingeladen“ (SQL + Funktion + Vergleichstest), alle Verbraucher umstellen, D1.
7. API Teilgruppen, Kaderart, Nominieren; Mitteilungen an Teilgruppen.
8. Oberfläche Kader, Terminseite, Trainingsplan, Mitteilungen.
9. Datenschutz: Auskunft, Anonymisieren, Konto löschen, Löschkonzept, Verarbeitungsverzeichnis.
10. E2E.

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope Challenge | Umfang wie Issues #89 bis #92 (E1), zwei Bau-PRs |
| Architektur | Bereichsrechte im Lader aufgelöst (Form A), eine Regel „eingeladen“ als SQL + reine Funktion mit Vergleichstest |
| Codequalität | `activeStaff` als eine Bedingung, keine zweite Rechteprüfung, Standardwerte erhalten Verhalten |
| Tests | shared, API, SQL-gegen-Funktion, Regression, E2E |
| Performance | unkritisch, drei neue Indizes |
| Entscheidungen | E1 bis E6 und D1 (Nico 16.12.) |

VERDICT: bereit zum Bau.
