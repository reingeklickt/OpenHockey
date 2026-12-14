# Plan: Benutzer- und Rollenverwaltung prüfen und ausbauen

Stand 14.12., Grundlage `main` 76ec820 (v0.2.1 + DESIGN.md). Erstellt mit GStack `/plan-eng-review`.

## Ausgangslage (was es schon gibt)

| Baustein | Wo | Bewertung |
|---|---|---|
| Rechtekern `can()`, `visibleTeamIds()`, `visiblePlayerIds()` als reine Funktionen | `packages/shared/src/permissions.ts` | gut, eine Quelle, 280 Zeilen Tests |
| Rechte-Kontext pro Anfrage ohne Cache | `packages/db/src/actor-context.ts`, `apps/api/src/auth.guard.ts` | gut: entzogene Rechte gelten sofort |
| Mandantentrennung: `resource.clubId !== actor.clubId` → nein, `x-club-id` nur für eigene Vereine | `permissions.ts:225`, `auth.guard.ts:22` | gut |
| Einladen (neu: Konto ohne Passwort, bekannt: Bestätigung unter `/invite`) | `admin.controller.ts` `invitePerson` | gut |
| Trainerstab direkt zuweisen/entfernen (nur Personen, die der Verein kennt) | `clubdata.controller.ts` `PUT/DELETE teams/:id/staff` | gut |
| Spielerkonto trennen | `clubdata.controller.ts` `players/:id/account/unlink` | gut |
| Letzter Admin kann sein Konto nicht löschen (mit Zeilensperre) | `privacy.controller.ts` `me/delete` | gut, Muster wiederverwenden |

## Befunde

Schwere: **hoch** = fehlt im Vereinsalltag oder Rechtefehler, **mittel** = Fehler mit Umweg, **niedrig** = Schönheitsfehler.

1. **hoch, Lücke: Vereinsrollen lassen sich nicht entziehen.** Admin und Kaderverantwortliche kann man nur per Einladung vergeben (`applyGrants`, nur `insert`). Es gibt keinen Weg, jemandem die Rolle wieder zu nehmen, außer das Konto der Person zu löschen. Wer das Amt im Verein abgibt, behält alle Rechte.
2. **hoch, Lücke: Person kann den Verein nicht verlassen bzw. nicht entfernt werden.** Ehemalige Eltern oder Trainer bleiben mit Rollen, Kindern, Kalender-Abo und künftigen Diensten im Verein. Für den Datenschutz (Löschkonzept: „keine automatische Löschung nach Austritt“) fehlt der Schritt „aus dem Verein entfernen“, der nur diesen Verein betrifft und das Konto (das in anderen Vereinen gelten kann) stehen lässt.
3. **mittel, Fehler: beendete Eltern-Verknüpfung lässt sich nicht erneuern.** `applyGrants` prüft nur, ob es *irgendeine* Verknüpfung gibt (`admin.controller.ts`, `has`), auch eine beendete. Lädt der Admin ein Elternteil nach einer beendeten Verknüpfung erneut ein, passiert nichts, das Elternteil bleibt ohne Zugriff, und niemand merkt es.
4. **mittel, Fehler: Eltern lassen sich an anonymisierte Spieler hängen.** `assertGrantsInClub` prüft `anonymizedAt` nur für `playerSelfId`, nicht für `parentOfPlayerIds`. Die Oberfläche bietet anonymisierte Spieler nicht an, die API nimmt sie aber.
5. **niedrig, Fehler: beendete Eltern-Verknüpfungen zählen als „gehört zum Verein“.** `clubsOfUser` (`auth.guard.ts`) und `personInClub` (`clubdata.controller.ts`) zählen auch beendete Verknüpfungen. Folge: Vereinsumschalter zeigt den Verein noch an, Trainerstab lässt sich solchen Personen zuweisen.
6. **niedrig, Altlast:** Der Wert `team_manager` im Datenbanktyp `club_role` wird nirgends geprüft und lässt sich nicht vergeben (Teamverantwortliche sind Trainerstab je Team). Bleibt, weil das Entfernen eines Enum-Werts in PostgreSQL eine Typ-Neuanlage braucht; im Code als nicht vergebbar markiert.
7. **niedrig, offen für später:** Die Schalter pro Eltern-Verknüpfung (`canRsvp`, `canViewInjuryNotice` …) kann niemand ändern. Das ist eine Produktfrage (feinere Elternrechte) und gehört nicht in diesen Plan.

## Umfang

**Kleine Fixes (direkt, ohne neue Oberfläche):** Befunde 3, 4, 5, 6 (Kommentar).

**Ausbau (Befunde 1 und 2):**

| Endpunkt | Recht | Wirkung |
|---|---|---|
| `PUT /admin/users/:id/club-roles` `{role}` | `role:manage` (nur Admin) | Vereinsrolle direkt geben, nur an Personen, die der Verein schon kennt (wie beim Trainerstab). Fremde Konten weiter nur per Einladung mit Bestätigung. |
| `DELETE /admin/users/:id/club-roles` `{role}` | `role:manage` | Vereinsrolle entziehen. Letzte Admin-Rolle des Vereins: 409. |
| `POST /admin/users/:id/children/:playerId/end` | `role:manage` | Eltern-Verknüpfung beenden (`validTo = jetzt`, bleibt für die Datenauskunft erhalten). |
| `POST /admin/users/:id/remove` | `role:manage` | Person aus dem Verein entfernen: Vereinsrollen, Trainerstab der Vereinsteams, Eltern-Verknüpfungen beenden, Spielerkonto trennen (Opt-ins zurück), offene Einladung, Kalender-Abo des Vereins; künftige Dienste und Fahrten in diesem Verein frei (gleiche Mails wie beim Konto löschen). Konto bleibt bestehen. Nicht für sich selbst (dafür „Konto löschen“), nicht für den letzten Admin. |

Alles schreibt ins Audit-Log (neue Aktion `role:manage` in `WRITE_ACTIONS`). Keine neue Rolle, keine geänderten Rechte bestehender Rollen.

**Oberfläche:** Auf `/admin` bekommt jede Person eine Zeile „Rollen ändern“: Vereinsrolle hinzufügen, Rolle oder Kind entfernen, „Aus dem Verein entfernen“ (Rückfrage-Dialog, weil nicht rückgängig). Eigene Datei `apps/web/app/admin/PersonActions.tsx`, damit M9 PR C (Umbau der Verwaltungsseiten) sie übernehmen kann, ohne Konflikt in `page.tsx`. Stil nach DESIGN.md, soweit ohne PR 61 möglich.

## Ablauf „Person entfernen“

```
Admin ─POST /admin/users/:id/remove─▶ AdminController.remove
   │  role:manage? nein → 403        Person im Verein? nein → 404       sich selbst → 400
   ▼
 Transaktion
   ├─ Admin-Zeilen des Vereins FOR UPDATE ─ letzter Admin? → 409
   ├─ releaseUserInClub(tx, userId, clubId)   ← aus me/delete herausgezogen, mit clubId-Filter
   │     ├─ künftige Dienste frei + Mail an Trainerstab/Admins (helper_freed)
   │     └─ künftige Fahrten weg + Mail an Eltern der Mitfahrer (carpool_cancelled)
   ├─ club_roles, staff_assignments (Teams des Vereins) löschen
   ├─ parent_player_links (Spieler des Vereins) validTo = jetzt
   ├─ players.user_id = null + Opt-ins zurück (Spieler des Vereins)
   ├─ club_invitations, calendar_feeds des Vereins löschen
   └─ audit_log role:manage {op:"remove", userId}
```

`me/delete` ruft denselben Helfer je Verein auf (gemeinsames Verhalten: Dienste und Fahrten frei mit denselben Mails). Das spart doppelte 40 Zeilen und hält beide Wege gleich.

## Architektur-Review

- Grenzen bleiben: Regeln in `can()`, Datenzugriff in den Controllern, keine neue Server-Klasse. Ein neuer Helfer `apps/api/src/club-leave.ts`.
- Letzter Admin: gleiche Sperre wie in `me/delete` (Admin-Zeilen sortiert `FOR UPDATE`), damit zwei Admins, die sich gleichzeitig gegenseitig entfernen, nicht beide durchkommen.
- Sitzungen der entfernten Person bleiben gültig; da der Rechte-Kontext pro Anfrage frisch geladen wird, hat sie ab der nächsten Anfrage keine Rechte im Verein mehr. Kein Abmelden nötig (das Konto kann in anderen Vereinen gelten).
- Datensparsamkeit im Audit: nur IDs und Rolle, keine Namen.

## Code-Qualität

- `applyGrants`: Prüfung auf *aktive* Verknüpfung, sonst neue Zeile (Befund 3). Beendete Zeilen bleiben als Verlauf.
- `assertGrantsInClub`: anonymisierte Spieler für alle Spieler-IDs ablehnen (Befund 4).
- Bedingung „aktive Eltern-Verknüpfung“ steht heute fünfmal als `or(isNull(validTo), gt(validTo, now))` im Code; neue Stellen nutzen dieselbe Form, ein gemeinsamer Helfer wäre reine Kosmetik und bleibt draußen.

## Tests

Neue Datei `apps/api/src/rollen.test.ts` (Test-DB `openhockey_rollen_test`):

- Rolle geben: Admin → Trainer wird Kaderverantwortlicher, sieht sofort `/players`; fremde Person (anderer Verein) → 404; Kaderverantwortliche/Trainer/Eltern → 403; ungültige Rolle `team_manager` → 400.
- Rolle entziehen: Kaderverantwortliche verliert `/players` sofort (403); letzter Admin entzieht sich selbst → 409; mit zweitem Admin → ok.
- Gleichzeitig: zwei Admins entziehen sich gegenseitig die Admin-Rolle parallel → genau einer kommt durch.
- Kind entfernen: Eltern sehen Termin danach nicht mehr (404/403); Wieder-Einladen derselben Person für dasselbe Kind gibt Zugriff zurück (Regression Befund 3).
- Person entfernen: Rollen/Trainerstab/Kinder/Spielerkonto weg, künftiger Dienst frei mit Mail an Trainerstab, Fahrt weg mit Mail an Mitfahrer-Eltern, Kalender-Abo des Vereins weg, Kalender-Abo/Rollen in einem anderen Verein bleiben; sich selbst → 400; letzter Admin → 409; Audit-Eintrag ohne Namen.
- Einladen mit anonymisiertem Kind → 400 (Befund 4).
- Vereinsliste: beendete Verknüpfung zählt nicht mehr (Befund 5).
- `me/delete` nach dem Umbau: bestehende Tests in `qa-loeschung.test.ts` bleiben grün (Regression).
- `permissions.test.ts`: `role:manage` nur Admin, fremder Verein nein.
- E2E (`apps/e2e/tests/admin.spec.ts`): Admin entzieht der Kaderverantwortlichen die Rolle über die Oberfläche, die Rolle verschwindet aus der Liste.

## Performance

Keine neuen Abfragen in heißen Pfaden. `remove` läuft selten und in einer Transaktion. Keine Befunde.

## Fehlerfälle

| Weg | Realistischer Fehler | Abgedeckt |
|---|---|---|
| Rolle entziehen | Admin entzieht sich die letzte Admin-Rolle | 409 mit klarem Text, Test |
| Gleichzeitig | zwei Admins entfernen sich gegenseitig | Zeilensperre, Test |
| Person entfernen | Person hat Dienst morgen | Dienst frei, Mail an Trainerstab, Test |
| Person entfernen | Konto ist auch in Verein B | nur Verein A betroffen, Test |
| Wieder einladen | beendete Verknüpfung | neue Zeile, Test |

Kein Fehlerfall ohne Test und ohne Meldung.

## Nicht im Umfang

- Feinere Elternrechte pro Kind (Befund 7): Produktfrage, eigener Plan.
- Neue Rollen (z. B. Vorstand nur lesend): Produktfrage, nur auf Nicos Wunsch.
- Umbau der gesamten Seite `/admin` nach DESIGN.md: macht M9 PR C.
- Automatisches Entfernen nach Saisonende: Löschkonzept-Frage, später.
- Enum-Wert `team_manager` aus `club_role` entfernen: Aufwand ohne Nutzen.

## Parallelisierung

Sequentiell, ein Modul (API) mit kleiner Oberfläche. Keine Parallelisierung.

## Implementation Tasks

- [ ] **T1 (P1)** — API — Fixes Befunde 3, 4, 5 mit Regressionstests. Dateien: `admin.controller.ts`, `auth.guard.ts`, `clubdata.controller.ts`.
- [ ] **T2 (P1)** — Rechtekern — Aktion `role:manage` (nur Admin) + Tests. Dateien: `permissions.ts`, `permissions.test.ts`.
- [ ] **T3 (P1)** — API — Vereinsrolle geben/entziehen, Kind entfernen, letzter-Admin-Sperre. Datei: `admin.controller.ts`, `schemas.ts`.
- [ ] **T4 (P1)** — API — `releaseUserInClub` aus `me/delete` herauslösen, `POST /admin/users/:id/remove`. Dateien: `club-leave.ts`, `privacy.controller.ts`, `admin.controller.ts`.
- [ ] **T5 (P1)** — Tests — `rollen.test.ts`.
- [ ] **T6 (P2)** — Web — `PersonActions.tsx` auf `/admin` + E2E.
- [ ] **T7 (P2)** — Doku — Löschkonzept/Verarbeitungsverzeichnis („aus dem Verein entfernen“), CHANGELOG.

## GSTACK REVIEW REPORT

- Step 0 Scope Challenge: Umfang wie oben angenommen (Thread läuft selbstständig, Strukturfrage nach Empfehlung entschieden: ein Helfer statt neuer Service-Klasse).
- Architektur: 2 Befunde (Rollen entziehen, Person entfernen), beide im Umfang.
- Code-Qualität: 3 Befunde (3, 4, 5), alle im Umfang.
- Tests: Testliste oben, 0 Lücken.
- Performance: 0 Befunde.
- Fehlerfälle: 0 kritische Lücken.
- Offene Entscheidungen: keine. Produktfragen (Befund 7, neue Rollen) bewusst draußen.
- Outside Voice: nicht verfügbar in dieser Umgebung.

## GStack /review (14.12., inline)

Pre-Landing Review: 3 issues (0 critical, 3 informational), alle behoben:

- [INFORMATIONAL] (8/10) `admin.controller.ts` endChild: Dienste, die das Elternteil für dieses Kind übernommen hatte, blieben nach dem Trennen bestehen. Die Person sieht die Termine nicht mehr, der Dienst galt still als besetzt. Fix: Dienste für dieses Kind werden frei (Mail an den Trainerstab); ohne weiteren Bezug zum Verein endet alles wie beim Entfernen.
- [INFORMATIONAL] (7/10) `admin.controller.ts` removeClubRole: War die Rolle der letzte Bezug zum Verein, blieben Kalender-Abo, Dienste und Fahrten. Fix: dann wie beim Entfernen.
- [INFORMATIONAL] (6/10) `permissions.ts`: ungenutzte Konstante `ASSIGNABLE_CLUB_ROLES` entfernt.

Bekannt und nicht in diesem PR (älteres Verhalten): Trainerstab entfernen (`DELETE /teams/:id/staff`) lässt eigene Dienste stehen.
