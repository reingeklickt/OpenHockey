# M11 Module und Gruppen

Stand: 15.12.2026, GStack `/plan-eng-review` gegen den Stand von M10 (Branch von PR 107, Head d1f2995, aufbauend auf `main` 543aeef, Version 0.3.0).
Grundlage: Milestone „M11 Module und Gruppen“ mit den Issues #108 bis #112 und Abschnitt 1 und 2 im Ausbau-Plan (`docs/Ausbau-Plan.md`, PR 106).
Status: **Gebaut (PR nach #129).** D1 entschieden (A, mit M12). D2 entschieden (Nico 15.12.): Trainerstab mit festen Funktionen plus neue Funktion Betreuer, wie gebaut (Abschnitt 6).
Voraussetzung: PR 107 (M10) ist gemergt. Dieser Plan baut auf dessen Tabellen und Migrationen (bis 0016) auf.

Ziel: Ein Verein schaltet Fachbereiche als Module ein und aus, und Admins bilden die echte Vereinsstruktur ab: Vorstand mit Ämtern, Jugendleitung, Betreuer eines Teams, Kampfgericht. Gruppen können Rechte aus dem festen Katalog bekommen, erscheinen im Organigramm „Wer ist wer“ und sind die Grundlage für Empfänger in M12 (Ankündigungen und Abstimmungen).

## 0. Wichtigste Befunde vorab

1. **„Alles außer drei heiklen Aktionen“ ist als Rechtebündel nicht sicher.** Der Ausbau-Plan sperrt nur `role:manage`, `privacy:erase` und `club:settings`. Aber:
   - `user:invite` ist heute der Admin-Schalter: `isAdmin` in `GET /me` (`apps/api/src/app.controller.ts:104`) und die ganze Verwaltung (`apps/api/src/admin.controller.ts:145-149`) hängen daran, und eine Einladung kann die Rolle `admin` vergeben (`packages/shared/src/schemas.ts:60`). Eine Gruppe mit `user:invite` wäre damit faktisch Admin und könnte sich selbst zum Admin machen.
   - `consent:answer`, `privacy:request`, `parent_access:decide`, `profile:self`, `calendar:subscribe` sind Rechte der **betroffenen Person** (`permissions.ts:368-381`). Als Bündel vergeben hieße das: eine Gruppe willigt für fremde Kinder ein oder stellt Löschanträge für sie.
   - `privacy:export` gibt die vollständige Auskunft über jedes Kind heraus.
   → Rechtebündel nur aus einer **Positivliste** `GRANTABLE_ACTIONS` (Abschnitt 2), nicht als „alle minus Sperrliste“. Neue Aktionen sind damit standardmäßig nicht vergebbar.
2. **Vier Stellen umgehen `can()` und prüfen „hat eine Rolle oder ist Trainerstab“ direkt:** Kalender-Abo (`apps/api/src/calendar.controller.ts:34`), Lizenzen (`apps/api/src/profiles.controller.ts:138,156`), Hallenbelegung (`apps/api/src/venues.controller.ts:11`), Teamwechsel-Liste (`apps/api/src/transfers.controller.ts:97`). Wer nur über eine Gruppe im Verein ist (z. B. Kassenwart ohne Kind im Verein), fällt dort heraus, oder bekommt umgekehrt etwas, das keine Aktion abdeckt. Jede Stelle wird auf eine Aktion bzw. eine gemeinsame Funktion umgestellt.
3. **„Wer gehört zum Verein“ steht an zwei Stellen von Hand gepflegt:** `clubsOfUser` (`apps/api/src/auth.guard.ts:37-51`) und `personInClub` (`apps/api/src/club-leave.ts:6-16`). Gruppenmitglieder müssen in beide, sonst bekommt ein Vorstandsmitglied ohne andere Rolle keinen Vereinskontext (400) oder kann nicht entfernt werden. Eine gemeinsame SQL-Quelle statt zwei Listen.
4. **Teams gibt es je Saison neu.** Der Saisonwechsel legt neue Teams an und kopiert den Trainerstab (`apps/api/src/rollover.controller.ts:99-100`). Eine Gruppe „Betreuer U13“ am alten Team wäre nach dem Wechsel verwaist. Teamgruppen werden mit demselben Schalter wie der Trainerstab übernommen.
5. **`visibleTeamIds` liest den Rollenkatalog an zweiter Stelle direkt** (`permissions.ts:265-276`, neben `roleGrants` in `permissions.ts:335-341`). Gruppenrechte nur in `roleGrants` einzubauen hieße: Jugendleitung darf Termine aller Teams öffnen, sieht sie aber nicht in der Liste. Beide lesen künftig aus einer Funktion `grantsOf(actor)`.
6. **Benachrichtigungen gehen an den Trainerstab, nicht an „wer das Recht hat“** (`staffOrAdminIds`, `packages/db/src/events.ts:196-201`). Gruppenrechte ändern daran in M11 bewusst nichts (Abschnitt 2, Benachrichtigungen). Sonst bekäme eine Gruppe mit `helper:manage` plötzlich Erinnerungen, ohne dass der Admin das beim Häkchen ahnt.
7. **Es gibt heute schon einen Modulschalter, nur woanders:** `club_settings.calendar_feeds_enabled` (M6, `packages/db/src/schema.ts:103`). Er wird zum ersten echten Modul (Kalender-Abo), sonst gibt es zwei Wege für dieselbe Sache.

## 1. Scope-Check

**Was es schon gibt und wiederverwendet wird**
- Rechtekern `can()` mit Rollenkatalog `ROLE_PERMISSIONS` und Rechte-Matrix-Snapshot (`packages/shared/src/permissions.ts`, `permissions.matrix.test.ts`). Gruppen werden eine dritte Quelle für Bündel neben Vereinsrollen und Trainerstab, `can()` selbst bleibt die einzige Prüfstelle.
- Rechte-Übersicht (`packages/shared/src/permission-labels.ts`, `ACTION_LABELS`), zeigt künftig auch Gruppen.
- `loadActorContext` (`packages/db/src/actor-context.ts`), lädt pro Anfrage, ohne Cache. Eine Abfrage mehr für Gruppenrechte.
- `writeWithAudit` für jede Änderung, `removeFromClub` und Konto löschen (`apps/api/src/privacy.controller.ts:285-295`) als einzige Stellen für Austritt.
- Kontaktfreigaben aus M10 (`person_profiles.share_phone/share_email`, `apps/api/src/profiles.controller.ts`). Das Organigramm zeigt Kontaktwege nur nach dieser Freigabe, es gibt keine zweite Freigabe.
- Ausschlusszwang per `btree_gist` (`packages/db/drizzle/0001_membership_no_overlap.sql`) für Amtszeiten ohne Überschneidung.
- Navigation als eine Liste (`apps/web/lib/shell/nav.ts`), Einstellungen-Seite (`apps/web/app/einstellungen`), Oberflächen-Bausteine aus M9 (`apps/web/lib/ui`), `useConfirm`, `WhoSees`.

**Geprüft und verworfen:** eine fertige Rechte-Bibliothek (z. B. CASL, MIT). Der Rechtekern ist schon klein, rein und mit Matrix-Snapshot abgesichert. Ein Umbau auf eine Bibliothek brächte keinen Gewinn, nur Migrationsrisiko. Keine neue Abhängigkeit in M11.

**Kleinster Umfang, der das Ziel erreicht**

| Teil | Issues | Inhalt | Neu im Backend |
| --- | --- | --- | --- |
| A Module | #108 | Modulkatalog in `packages/shared`, Schalter unter Einstellungen, Guard (404), `GET /me` liefert aktive Module, Navigation aus dem Katalog, Datenschutz-Test | Tabelle `club_modules`, Decorator `@RequiresModule`, globaler Guard |
| B Gruppen und Rechte | #109, #110 | Gruppen (Verein oder Team), Funktionen, Mitglieder mit Amtszeit, Vorlagen, Rechtebündel aus Positivliste, `can()` und Rechte-Übersicht mit Gruppen, Saisonwechsel übernimmt Teamgruppen | Tabellen `groups`, `group_functions`, `group_members`, `group_grants`; `GroupsController` |
| C Organigramm | #111 | Seite „Wer ist wer“: Gruppen, Funktionen, Trainerstab je Team, Kontakt nach M10-Freigabe, Sichtbarkeit je Gruppe | Endpunkt `GET /organigramm` |
| D Schnittstelle Empfänger | #112 | Eine Funktion `groupMemberIds(groupId, at)` im Paket `db`, mit Test. Nutzung durch Ankündigungen und Dienste je nach **D1** | keine Tabelle |

**Zurückgestellt (siehe Abschnitt 8):** Gruppen als Ziel für Dienste (hängt an D1), eigene Benachrichtigungen für Gruppen, Erweiterungen von außen, Module für noch nicht gebaute Bereiche (Training, Tests, Gesundheit) bleiben als „geplant“ im Katalog.

**Komplexität:** rund 30 geänderte oder neue Dateien, 3 neue Klassen (Guard, `GroupsController`, Modul-Endpunkte im bestehenden `SettingsController`-Teil bzw. `calendar.controller`). Das ist über der Schwelle (8 Dateien, 2 Klassen). Geprüfte kleinere Anordnung: Modulbeschreibung **ohne** eigene Einstellungs-Abschnitte und Datenschutz-Funktionen je Modul (wie im Ausbau-Plan skizziert), stattdessen nur Daten (id, Name, Abhängigkeiten, Aktionen, Tabellen). Der Datenschutz-Test prüft, dass jede Tabelle eines Moduls im Löschkonzept und in Auskunft/Austritt vorkommt. Gleicher Funktionsumfang, weniger bewegliche Teile → **kleinere Anordnung gewählt** (Umfang unverändert, kein Abstrich).

## 2. Architektur

### Modulkatalog (eine Quelle: `packages/shared/src/modules.ts`)

```ts
export const MODULES = {
  core:          { name: "Termine, Zusagen, Dienste, Fahrten", always: true },
  transfers:     { name: "Teamwechsel", always: true },
  contacts:      { name: "Kontaktliste", default: true,  tables: ["person_profiles"] },
  venues:        { name: "Hallen und Eiszeiten", default: true, tables: ["venues", "ice_slots"] },
  calendar_feed: { name: "Kalender-Abo", default: false, tables: ["calendar_feeds"] },
  groups:        { name: "Gruppen und Organigramm", default: true, tables: ["groups", "group_functions", "group_members", "group_grants"] },
  training:      { name: "Training", planned: true },
  tests:         { name: "Leistungstests", planned: true },
  health:        { name: "Gesundheit", planned: true },
  scouting:      { name: "Scouting", planned: true },
} as const satisfies Record<string, ModuleDef>;
```

- `always`: nicht abschaltbar. `planned`: erscheint in Einstellungen und Navigation als „bald“, ohne Schalter (ersetzt die festen `soon`-Einträge in `nav.ts`).
- Abhängigkeiten (`requires`) gibt es erst, wenn ein Modul eines braucht (Video → Spiele, ab M14). Der Typ hat das Feld schon, der Schalter prüft es (409 beim Ausschalten, wenn ein aktives Modul davon abhängt).
- Navigationseinträge bekommen `module?: ModuleId`. `visibleNav` blendet aus, wenn das Modul aus ist. Die Navigation bleibt **eine** Liste (`nav.ts`), der Katalog liefert nur an/aus; zwei Listen für Navigation wären eine handgepflegte Doppelung.
- Tabelle `club_modules (club_id, module_id text, enabled bool, changed_at, changed_by)`, PK `(club_id, module_id)`. Keine Zeile = Standard aus dem Katalog. Unbekannte `module_id` ignoriert der Lader (ein umbenanntes Modul bricht nichts).
- **Kalender-Abo zieht um:** Migration übernimmt `calendar_feeds_enabled` nach `club_modules('calendar_feed')`, `calendar.controller.ts` liest nur noch das Modul, die Spalte wird in derselben Migration gelöscht. Verhalten beim Ausschalten bleibt wie in M6 (Abos sofort ungültig).
- **Server:** Decorator `@RequiresModule("venues")` an Controller oder Methode (Name bewusst nicht `@Module`, das ist schon der NestJS-Decorator). Ein globaler Guard nach dem `AuthGuard` liest die Metadaten per `Reflector` und antwortet **404**, wenn das Modul im aktiven Verein aus ist. Aktive Module lädt `loadActorContext` gleich mit (`actor.modules: Set<ModuleId>`), also keine Extra-Abfrage je Endpunkt.
- **Ausschalten löscht nichts.** Daten bleiben, Seiten und Endpunkte sind weg. Ein ausgeschaltetes Modul `groups` heißt auch: **Gruppenrechte gelten nicht** (der Lader liefert dann keine Gruppenrechte). Sonst hätte jemand Rechte aus einer Gruppe, die niemand mehr sieht.
- Schalten nur mit `club:settings` (nur Admin), mit Audit.

### Datenmodell Gruppen (Migration 0018)

```
groups          id, club_id, team_id NULL, name, visibility, sort, created_at
                UNIQUE (club_id, coalesce(team_id), lower(name))
                FK (team_id, club_id) → teams(id, club_id)   ← Team muss im selben Verein sein
group_functions id, group_id, name, sort          UNIQUE (group_id, lower(name))
group_members   id, group_id, user_id, function_id NULL, valid_from, valid_to NULL
                EXCLUDE (group_id =, user_id =, coalesce(function_id) =, tstzrange(valid_from, valid_to) &&)
group_grants    group_id, function_id NULL, action text    UNIQUE (group_id, coalesce(function_id), action)
```

- Neuer Unique-Index `teams (id, club_id)` für den zusammengesetzten Fremdschlüssel. So kann die Datenbank selbst verhindern, dass eine Gruppe von Verein A an ein Team von Verein B gehängt wird (Mandantentrennung nicht nur im Code).
- `visibility`: `group` (nur Mitglieder und Admins, **Standard**), `team` (alle mit Bezug zum Team, nur bei Teamgruppen), `club` (alle Personen im Verein). Standard „nur Gruppe“ wie bei den Kontaktfreigaben in M10: der Admin entscheidet bewusst, was alle sehen.
- Rechte hängen an der Gruppe (`function_id NULL`, gilt für alle Mitglieder) oder an einer Funktion (gilt nur für Mitglieder mit dieser Funktion, z. B. nur „Kasse“). Effektive Rechte eines Mitglieds = Gruppenbündel ∪ Bündel seiner Funktion.
- Amtszeit: `valid_to` gesetzt statt Löschen, damit die Historie bleibt („war 2024 bis 2026 Kassenwart“). Nur laufende Mitgliedschaften geben Rechte.
- `action` als Text, nicht als Datenbank-Enum: der Aktionskatalog lebt im Code. Geprüft wird beim Schreiben (zod gegen `GRANTABLE_ACTIONS`) **und** beim Laden (der Lader verwirft alles, was nicht in der Positivliste steht). Steht durch einen Fehler oder einen alten Stand doch `role:manage` in der Tabelle, wirkt es nicht.

### Rechte (eine Quelle: `permissions.ts`)

**Positivliste `GRANTABLE_ACTIONS`** (vergebbar an Gruppen):

| Bereich | Aktionen |
| --- | --- |
| Sehen | `team:view`, `event:view`, `rsvp:view_names`, `helper:view`, `carpool:view_riders`, `player:view`, `availability:view`, `transfer:view`, `contacts:view` |
| Termine | `event:create`, `event:update` |
| Dienste und Fahrten | `helper:signup`, `helper:manage`, `carpool:offer`, `carpool:join` |
| Ausfälle | `availability:create` |
| Kader | `profile:sport`, `player:manage`, `squad:manage`, `transfer:request`, `transfer:decide` |
| Verein | `season:manage`, `team:manage`, `venue:manage` |

**Nie vergebbar** (nur Admin bzw. nur die betroffene Person): `club:settings`, `user:invite`, `role:manage`, `privacy:erase`, `privacy:export`, `privacy:request`, `consent:answer`, `parent_access:decide`, `profile:self`, `calendar:subscribe`, sowie die neue Aktion `group:manage`.

- Neue Aktion `group:manage` (nur Admin, in `WRITE_ACTIONS`): Gruppen, Funktionen, Mitglieder und Bündel pflegen. Nicht vergebbar, sonst könnte eine Gruppe sich selbst Rechte geben.
- Neue Aktion `org:view` (jede Person mit Bezug zum Verein, Sonderregel wie `calendar:subscribe`): Organigramm öffnen; was es zeigt, entscheidet die Sichtbarkeit je Gruppe.
- Bei Teamgruppen gelten Rechte nur für dieses Team (wie Trainerstab), bei Vereinsgruppen im ganzen Verein (wie Vereinsrollen). Die Ressourcen-Regeln (`ACTION_RESOURCE`, `resourceFits`) gelten unverändert.
- `ActorContext` bekommt `groupGrants: { teamId: string | null; actions: ReadonlySet<Action> }[]` und `modules: ReadonlySet<ModuleId>`.
- **Eine interne Funktion `grantsOf(actor)`** liefert alle Bündel (Vereinsrollen, Trainerstab, Gruppen) als `{ teamId | null, actions }`. `roleGrants` und `visibleTeamIds` lesen nur noch daraus (Befund 5). Eine neue Rechtequelle ist dann eine Stelle, nicht zwei.
- Die vier Umgehungen aus Befund 2 werden ersetzt:
  - Kalender-Abo: `hasClubRelation` → gemeinsame Funktion `hasClubRelation(actor)` in `permissions.ts`, die Gruppen mitzählt (ein Vorstand ohne Kind darf ein Abo haben).
  - Lizenzen: bleiben beim **Trainerstab** (`actor.staff.length > 0`) und Admins. Gruppen bekommen keine Lizenzen, der Kommentar sagt das ausdrücklich.
  - Hallenbelegung: keine neue Aktion. `seesOccupancy` = hat `event:create` in irgendeinem Team (wer planen darf, muss die Belegung sehen). Gruppen mit `event:create` sehen sie damit auch.
  - Teamwechsel-Liste: `a.staff.some(...)` → über `grantsOf` alle Teams, in denen `transfer:request` gilt.
- `GET /me` liefert zusätzlich `modules` und `groups` (eigene laufende Gruppen mit Funktion), damit die Oberfläche anzeigen kann, woher ein Recht kommt.

### Wer gehört zum Verein (eine Quelle)

`clubsOfUser` und `personInClub` lesen künftig aus einer SQL-Funktion bzw. einem View `club_people(user_id, club_id)` (Union aus Vereinsrolle, Trainerstab, laufender Elternverknüpfung, eigenem Spieler, **laufender Gruppenmitgliedschaft**). Ein Test vergleicht beide Wege für alle Fixtures. Damit gibt es eine Liste statt zwei (Befund 3).

### Austritt, Konto löschen, Auskunft

- `removeFromClub`: setzt `valid_to = now` für laufende Gruppenmitgliedschaften im Verein (Historie bleibt, Rechte enden sofort).
- Konto löschen: löscht alle `group_members`-Zeilen der Person (das Konto wird anonymisiert, eine Amtszeit-Historie zu einem anonymen Konto hat keinen Zweck).
- Auskunft zum eigenen Konto (`GET /me/export`): neuer Abschnitt `groups` (Gruppe, Funktion, von, bis).
- Löschkonzept: neue Zeile „gruppen_amtszeit“: beendete Mitgliedschaften bleiben als Vereinshistorie, bis der Admin sie löscht oder das Konto gelöscht wird. Der `docs-sync`-Test bekommt die Zeile.

### Saisonwechsel

`rollover.controller.ts`: Ist „Trainerstab übernehmen“ angehakt, werden auch die Teamgruppen kopiert (Gruppe, Funktionen, Bündel, laufende Mitglieder mit `valid_from` = Saisonstart). Ohne Haken bleiben sie am alten Team, das archiviert wird. Kein zweiter Schalter.

### Organigramm (Datenfluss)

```
GET /organigramm
  │  requireActor, org:view, Modul "groups" an (sonst 404)
  ▼
Gruppen des Vereins + Teamgruppen der Teams (laufende Saison)
  │  filtern: visibility=club → alle; team → visibleTeamIds enthält Team;
  │           group → Mitglied der Gruppe oder Admin
  ▼
Mitglieder (laufend) mit Funktion, sortiert nach Funktion.sort, Name
  │  + Trainerstab je Team aus staff_assignments (nur bei team-Sichtbarkeit)
  ▼
Kontaktweg je Person nur aus person_profiles mit share_phone/share_email (M10)
  ▼
Antwort: [{ group, functions: [{ name, people: [{ name, phone?, email? }] }] }]
```

Kein E-Mail- oder Telefonfeld ohne Freigabe, auch nicht für Admins in dieser Ansicht (Admins sehen E-Mails in der Verwaltung).

### Rechte aus Gruppen (Datenfluss)

```
Anfrage → AuthGuard → loadActorContext
                         ├─ club_modules → modules
                         └─ group_members (laufend, valid_from ≤ jetzt < valid_to)
                              ⋈ groups ⋈ group_grants (Gruppe ∪ eigene Funktion)
                              → nur wenn Modul "groups" an
                              → nur Aktionen ∈ GRANTABLE_ACTIONS
                              → groupGrants[]
        → ModuleGuard (404 bei Modul aus)
        → Controller → can(actor, action, resource, now)
                          └─ grantsOf(actor) = Vereinsrollen ∪ Trainerstab ∪ groupGrants
```

### Zwei Formen (Design-twice) für Gruppenrechte

- **Form 1 (gewählt):** Gruppen liefern Bündel in `ActorContext`, `can()` prüft sie über `grantsOf` wie Rollen. Öffentliche Fläche: ein neues Feld im Kontext, keine neue Funktion für Aufrufer. Alle 102 `can()`-Aufrufe wirken automatisch.
- **Form 2 (verworfen):** Gruppen erzeugen beim Speichern echte Zeilen in `club_roles`/`staff_assignments` („Gruppe Betreuer U13 macht Mitglieder zu Teamverantwortlichen“). Weniger Code im Rechtekern, aber zwei Besitzer für denselben Zustand (Admin ändert die Rolle von Hand, die Gruppe schreibt sie zurück) und Rechte nur in Rollen-Größe statt einzelner Häkchen.
- Form 1 versteckt mehr hinter weniger: Aufrufer sehen nur `can()`.

Geprüfte Warnzeichen: *Handgepflegte Liste* (Mitgliedschaft im Verein an zwei Stellen) → View `club_people`. *Zwei Wege für eine Sache* (Kalender-Abo-Schalter und Modul) → Spalte entfällt. *Information an zwei Stellen* (Rollenkatalog in `roleGrants` und `visibleTeamIds`) → `grantsOf`. *Wichtige Interna importierbar*: `GRANTABLE_ACTIONS` ist exportiert (Schema und Oberfläche brauchen sie), die Prüfung im Lader ist die zweite Sicherung.

### Sicherheit

- Rechteausweitung: Positivliste beim Schreiben und Laden, `group:manage` nur Admin, Matrix-Test mit einer Gruppe, die alle vergebbaren Aktionen hat, und Prüfung, dass sie **keine** nicht vergebbare Aktion bekommt (auch wenn die Zeile direkt in der Datenbank steht).
- Mandantentrennung: zusammengesetzter Fremdschlüssel Team ↔ Verein; Mitglieder müssen beim Hinzufügen `personInClub` sein (sonst könnte ein Admin fremde Konten per ID in seinen Verein holen); alle Abfragen mit `club_id`.
- Admins können sich selbst über Gruppen nichts geben, was sie nicht schon haben. Die letzte Admin-Person bleibt geschützt (Admin ist keine Gruppe).
- Auditlog für jede Änderung an Modulen, Gruppen, Mitgliedern und Bündeln (`writeWithAudit`, Aktion `group:manage` bzw. `club:settings`).

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehlerfall | Abgefangen durch |
| --- | --- | --- |
| Modul ausschalten | Seite noch offen, nächste Anfrage geht an Endpunkt eines abgeschalteten Moduls | Guard 404, Oberfläche zeigt „Bereich ist ausgeschaltet“ statt eines leeren Fehlers |
| Modul ausschalten mit Abhängigkeit | später: Spiele aus, Video an | 409 mit Name des abhängigen Moduls |
| Gruppe mit Rechten | Admin hakt `player:manage` für den Elternrat an | Dialog „Wer bekommt dadurch welche Rechte?“ zeigt Mitgliederzahl und die Rechte in Klartext vor dem Speichern |
| Amtszeit | Admin legt zweite überlappende Amtszeit für dieselbe Funktion an | Ausschlusszwang → 409 mit Text |
| Saisonwechsel | Teamgruppen ohne Haken | bleiben am alten, archivierten Team; Hinweis im Saisonwechsel-Dialog |
| Kontext | Person nur in einer Gruppe, sonst nichts | `club_people` zählt Gruppen, Test deckt es ab |

## 3. Codequalität

- `grantsOf` ersetzt doppelten Rollenkatalog-Zugriff (zwei vorhandene Aufrufer: `roleGrants` `permissions.ts:335`, `visibleTeamIds` `permissions.ts:265`; eine neue Quelle). Netto etwa +25 Zeilen, aber eine Stelle für künftige Rechtequellen.
- `club_people` ersetzt zwei handgeschriebene Unions (`auth.guard.ts:37-51`, `club-leave.ts:6-16`). Netto etwa −10 Zeilen.
- Die vier Umgehungen (Befund 2) werden auf `can()`/`grantsOf` umgestellt, jede mit eigenem Test.
- `nav.ts`: `soon: true` entfällt, `planned` kommt aus dem Katalog; `isStaff`-Hilfsfunktion bleibt.
- Kein Freitext-Rechtename irgendwo: Labels kommen aus `ACTION_LABELS`.
- Fehlerfälle explizit: 404 Modul aus, 409 Überschneidung Amtszeit, 409 doppelter Gruppenname, 409 Abhängigkeit, 400 nicht vergebbare Aktion (mit Name der Aktion), 403 ohne `group:manage`.

## 4. Tests

```
CODEPFADE                                         TEST
permissions.ts
  grantsOf (Rolle, Stab, Vereinsgruppe, Teamgruppe) [Unit + Matrix-Snapshot neu: 4 Gruppen-Fixtures]
  nicht vergebbare Aktion in group_grants          [Unit: Lader verwirft, can() false]
  Modul groups aus → keine Gruppenrechte           [API]
  visibleTeamIds mit Vereinsgruppe team:view       [Unit]
  hasClubRelation mit nur Gruppe                   [Unit]
modules.ts / Guard
  Endpunkt bei Modul aus → 404                     [API je Modul: contacts, venues, calendar_feed, groups]
  always-Modul abschalten → 400                    [API]
  calendar_feeds_enabled migriert                  [Migrationstest db]
  jede Modul-Tabelle im Löschkonzept + Export/Austritt [docs-sync-Test, neu]
groups
  CRUD, Vorlagen, Unique Name, Team aus anderem Verein [API + DB-Constraint]
  Amtszeit-Überschneidung → 409                    [API]
  Mitglied nicht im Verein → 400                   [API]
  Funktionsbündel nur für Funktionsträger          [Unit + API]
  removeFromClub beendet, Konto löschen löscht     [API]
  Auskunft enthält Gruppen                         [API]
  Saisonwechsel kopiert Teamgruppen mit Haken      [API]
  club_people == alte Unions für alle Fixtures     [DB]
organigramm
  Sichtbarkeit group/team/club je Rolle            [API]
  Kontakt nur mit Freigabe                         [API]
Oberfläche
  Admin legt Vorstand per Vorlage an, vergibt Kasse-Rechte, Kassenwart sieht Bereich  [E2E neu: gruppen.spec]
  Modul Hallen aus → Navigation ohne Hallen, URL zeigt „ausgeschaltet“                 [E2E neu: module.spec]
  Organigramm als Elternteil                                                        [E2E]
```

Regressionen: Rechte-Matrix-Snapshot muss für alle bisherigen Personen **unverändert** bleiben (nur neue Zeilen für Gruppen-Fixtures und die zwei neuen Aktionen). Ein geänderter alter Wert ist ein Fehler, keine Aktualisierung.

## 5. Performance

- `loadActorContext` bekommt eine Abfrage mehr (Gruppenrechte, ein Join über drei kleine Tabellen mit Index auf `group_members(user_id)`) und eine für `club_modules` (wird mit `club_settings` zusammen geladen). Bei Vereinsgröße (Hunderte Personen, Dutzende Gruppen) im Bereich unter einer Millisekunde.
- `club_people` als View über Indizes, die es schon gibt, plus `group_members(user_id)`.
- Organigramm: eine Abfrage für Gruppen und Mitglieder, eine für Kontakte; kein N+1 (Test mit 50 Gruppen zählt Abfragen nicht, aber die Implementierung lädt gesammelt per `inArray`).

## 6. Entscheidungen

Technisch entschieden (selbstständig, nach Arbeitsweise vom 14.12.):
- Positivliste statt Sperrliste für Rechtebündel (Befund 1).
- Gruppenrechte erzeugen in M11 keine Benachrichtigungen (Befund 6).
- Kalender-Abo wird Modul, alte Spalte entfällt (Befund 7).
- Sichtbarkeit neuer Gruppen standardmäßig „nur Gruppe“.
- Modul `groups` aus → Gruppenrechte wirken nicht.
- Teamgruppen wandern mit dem Schalter „Trainerstab übernehmen“ in die neue Saison.

**Entscheidungen:**

- **D1 Gruppen als Ziel für Dienste: jetzt oder mit M12?** Ein Dienst „nur für das Kampfgericht“ heißt: Mitglieder der Gruppe müssen den Termin sehen und sich eintragen können, auch wenn sie kein Kind im Team haben. Das berührt die Termin-Sichtbarkeit, Erinnerungen und „Offene Dienste“.
  - A) **Mit M12 (empfohlen):** M11 liefert nur `groupMemberIds()` mit Test. M12 klärt Empfänger für Ankündigungen und Dienste zusammen, mit einer Regel für Sichtbarkeit.
  - **ENTSCHIEDEN (Nico 15.12.): A.**
  - B) In M11: `helper_tasks.group_id`, Gruppenmitglieder sehen genau diesen Termin und können sich eintragen; Erinnerungen an sie. Etwa ein Drittel mehr Umfang in M11.
- **D2 Teamverantwortliche: Trainerstab-Rolle oder Gruppe?** Heute ist „Teamverantwortlich“ eine Rolle im Trainerstab. Gruppen könnten das auch abbilden; zwei Wege für dieselbe Sache verwirren Admins.
  - A) **Bleibt Trainerstab (empfohlen):** keine Datenänderung, Benachrichtigungen bleiben wie sie sind. Vorlage „Betreuer eines Teams“ ist eine Teamgruppe mit kleinerem Bündel (sehen, Dienste, Fahrten). Das Organigramm zeigt Trainerstab und Gruppen zusammen.
  - **Stand 15.12. (Nicos Wunsch: Eltern sollen Betreuer oder Teammanager in einem oder mehreren Teams sein können, auch Trainer, Vorstand oder sportliche Leitung):** gebaut wie A, aber statt einer Vorlage „Betreuer“ bekommt der Trainerstab je Team die feste Funktion **Betreuer** (sehen, Zusagen, Ausfälle, Kontakte, Dienste und Fahrten übernehmen, keine Termine planen). „Teamverantwortlich“ heißt jetzt **Teammanager**. Eine Person kann in verschiedenen Teams verschiedene Funktionen haben, dazu Elternteil sein und in Vereinsgruppen (Vorstand, Sportliche Leitung) stehen; die Rechte addieren sich, jede gilt in ihrem Bereich. Von Nico am 15.12. bestätigt, keine Umstellung auf Gruppen.
  - B) Wandert in Gruppen: Migration macht aus jeder Rolle „Teamverantwortlich“ eine Teamgruppe, Trainerstab heißt dann nur noch Trainer. Mehr Umbau (Einladung, Verwaltung, Benachrichtigungen, Saisonwechsel), Risiko bei bestehenden Vereinen.

## 7. Reihenfolge (ein PR, vier Teile als Commits)

1. **Teil A Module:** Katalog, `club_modules` (Migration 0017 inkl. Umzug Kalender-Abo), Guard, `GET/PUT /settings/modules`, Einstellungen-Abschnitt „Bereiche“, Navigation, docs-sync-Test.
2. **Teil B Gruppen und Rechte:** Migration 0018, `grantsOf`, Positivliste, `club_people`, Umgehungen ersetzen, `GroupsController`, Verwaltungsseite „Gruppen“ (unter Verwaltung) mit Vorlagen und Rechte-Dialog, Rechte-Übersicht, Austritt/Löschen/Auskunft, Saisonwechsel, Löschkonzept.
3. **Teil C Organigramm:** Endpunkt, Seite `/verein` („Wer ist wer“) im Abschnitt Verein der Navigation, für alle mit Bezug zum Verein.
4. **Teil D Schnittstelle:** `groupMemberIds()`, und je nach D1 die Dienste.

Danach: GStack `/review`, `/security-review` (Rechtekern geändert, Pflicht), `/qa`, `/design-review` für die neuen Seiten.

## 8. NOT in scope

- Gruppen als Ziel für Dienste und Empfänger für Ankündigungen: M12 (bzw. M11 bei D1 = B).
- Benachrichtigungen an Gruppen mit Rechten (z. B. Teamwechsel-Mail an Jugendleitung): erst, wenn ein Verein es braucht; dann als ausdrücklicher Haken je Gruppe.
- Erweiterungen von außen (Module als eigene Pakete Dritter): „Später“ im Fahrplan.
- Eigene, neue Aktionen durch Admins: bleibt ausgeschlossen (Rollen-Entscheidung D1 vom 14.12.).
- Module für Training, Tests, Gesundheit, Scouting: nur als „geplant“ im Katalog, gebaut in M13 ff.
- Größe/Gewicht als Modul: bleibt Vereinsschalter im Kader (Ausschalten löscht, anderes Verhalten als ein Modul).

## 9. Was es schon gibt

Rechtekern und Matrix-Snapshot, Rechte-Übersicht, `writeWithAudit`, `removeFromClub`, Kontaktfreigaben (M10), Ausschlusszwang per `btree_gist`, Einstellungen-Seite und Navigationsliste (M9), Saisonwechsel mit Übernahme des Trainerstabs (M4). M11 erweitert diese Stellen, es entsteht keine zweite Rechteprüfung, keine zweite Kontaktfreigabe und keine zweite Navigationsliste.

## 10. Prüfzeilen (Reality rows)

- REALITY: premise-table pass 7 Befunde, je mit Datei:Zeile geprüft, 0 unbelegt `apps/api/src/app.controller.ts:104`
- REALITY: already-done pass Keine Gruppen- oder Modultabelle auf main oder im M10-Branch `packages/db/src/schema.ts:83-123`
- REALITY: surface-check pass `Reflector`/`SetMetadata` sind NestJS-Bordmittel, bereits im Projekt genutztes `@nestjs/common` `apps/api/src/auth.guard.ts:1`
- REALITY: binding-decisions pass Rollen-D1 (14.12.) und „Fundament zuerst“ (15.12.) eingehalten, Gruppenrechte nur aus vorhandenen Aktionen `docs/Ausbau-Plan.md` (PR 106)
- REALITY: numbers finding Komplexität (rund 30 Dateien) ist geschätzt aus der Teil-Liste, nicht gezählt `docs/M11-Plan.md` Abschnitt 1
- REALITY: deferred-asks pass #112 „Ziel für Dienste“ hängt an D1 und ist ausdrücklich benannt, #108–#111 vollständig abgedeckt
- REALITY: pr-count pass ein PR mit vier Commits wie M10; hängt an Merge von PR 107
- REALITY: transaction-semantics pass Saisonwechsel kopiert Gruppen in derselben Transaktion wie den Trainerstab `apps/api/src/rollover.controller.ts:99`

## Fehlerarten

| Neuer Weg | Fehler | Test | Fehlerbehandlung | Sichtbar für Nutzer |
| --- | --- | --- | --- | --- |
| Gruppenrechte laden | Zeile mit nicht vergebbarer Aktion | ja | Lader verwirft | still, aber ungefährlich (kein Recht) |
| Modul-Guard | Modul aus | ja | 404 | Seite „Bereich ausgeschaltet“ |
| Mitglied hinzufügen | Konto aus anderem Verein | ja | 400 | Meldung |
| Amtszeit | Überschneidung | ja | 409 | Meldung |
| Saisonwechsel | Teamgruppe ohne Haken | ja | bleibt am alten Team | Hinweis im Dialog |
| Kontext | nur-Gruppen-Person ohne Vereinskontext | ja | `club_people` | — |

Kritische Lücken (kein Test, keine Behandlung, still): keine.

## Worktree-Parallelisierung

Sequentiell. Teil B und C hängen an A (Modul `groups`), Teil B ändert den Rechtekern, auf dem alles andere aufbaut. Kein sinnvoller paralleler Strang.

## Implementation Tasks

- [ ] **T1 (P1, Mensch ~1 Tag / CC ~30 min)** — shared/db/api — Modulkatalog, `club_modules`, Guard, Kalender-Abo-Umzug
  - Gefunden: Architektur, Befund 7; Issue #108
  - Dateien: `packages/shared/src/modules.ts`, `packages/db/src/schema.ts`, Migration 0017, `apps/api/src/module.guard.ts`, `calendar.controller.ts`, `app.controller.ts`, `apps/web/lib/shell/nav.ts`, `apps/web/app/einstellungen`
  - Prüfen: API-Tests „Modul aus → 404“, Migrationstest, E2E `module.spec`
- [ ] **T2 (P1, Mensch ~1,5 Tage / CC ~45 min)** — shared — `GRANTABLE_ACTIONS`, `group:manage`, `org:view`, `grantsOf`, `groupGrants` im Kontext
  - Gefunden: Befund 1 und 5
  - Dateien: `packages/shared/src/permissions.ts`, `fixtures.ts`, `permission-labels.ts`, Matrix-Test
  - Prüfen: Matrix-Snapshot alte Zeilen unverändert, neue Gruppen-Zeilen
- [ ] **T3 (P1, Mensch ~1 Tag / CC ~30 min)** — db/api — Gruppen-Tabellen, `club_people`, `GroupsController`, Austritt/Löschen/Auskunft, Saisonwechsel, Löschkonzept
  - Gefunden: Befund 3 und 4; Issues #109, #110
  - Dateien: Migration 0018, `actor-context.ts`, `auth.guard.ts`, `club-leave.ts`, `privacy.controller.ts`, `rollover.controller.ts`, `apps/api/src/groups.controller.ts`, `docs/datenschutz/Loeschkonzept.md`
  - Prüfen: `pnpm --filter api test`
- [ ] **T4 (P1, Mensch ~0,5 Tage / CC ~15 min)** — api — vier Umgehungen von `can()` ersetzen
  - Gefunden: Befund 2
  - Dateien: `calendar.controller.ts`, `profiles.controller.ts`, `venues.controller.ts`, `transfers.controller.ts`
  - Prüfen: je ein API-Test mit einer Person, die nur über eine Gruppe im Verein ist
- [ ] **T5 (P1, Mensch ~1,5 Tage / CC ~45 min)** — web — Verwaltung „Gruppen“ mit Vorlagen und Rechte-Dialog
  - Gefunden: Issues #109, #110
  - Dateien: `apps/web/app/admin/gruppen`, `apps/web/lib/ui`
  - Prüfen: E2E `gruppen.spec`, `/design-review`
- [ ] **T6 (P2, Mensch ~1 Tag / CC ~30 min)** — api/web — Organigramm
  - Gefunden: Issue #111
  - Dateien: `apps/api/src/organigramm.controller.ts`, `apps/web/app/verein`
  - Prüfen: API-Sichtbarkeitstests, E2E
- [ ] **T7 (P2, Mensch ~1 h / CC ~5 min)** — db — `groupMemberIds()` als Schnittstelle (D1 = A) bzw. Dienste-Ziel (D1 = B)
  - Gefunden: Issue #112

## GSTACK REVIEW REPORT

| Review | Trigger | Runs | Status | Findings |
| --- | --- | --- | --- | --- |
| Eng Review | `/plan-eng-review` | 1 | CLEAR (Plan) | 7 Befunde vorab, alle mit Lösung im Plan; 2 Entscheidungen offen (D1, D2) |

- Step 0: Scope Challenge — Umfang unverändert, kleinere Anordnung gewählt (Modulbeschreibung nur als Daten)
- Reality rows: 8/8 ausgegeben, 0 unbelegte Annahmen (eine Zeile „numbers“ als Schätzung markiert)
- Architecture Review: 5 Befunde (Positivliste, Umgehungen, Vereinsmitgliedschaft, Saisonwechsel, `visibleTeamIds`)
- Code Quality Review: 3 Befunde (doppelte Unions, doppelter Rollenkatalog-Zugriff, Kalender-Abo-Schalter doppelt)
- Test Review: Diagramm erstellt, 0 Lücken nach Plan
- Performance Review: 0 Befunde
- NOT in scope: geschrieben
- What already exists: geschrieben
- Failure modes: 0 kritische Lücken
- Unresolved decisions: 2 (D1, D2)
- Outside voice: übersprungen (Cloud-Thread, kein zweiter Anbieter eingerichtet)
- Parallelization: sequentiell
- Websuche: nicht nötig, nur NestJS-Bordmittel (`Reflector`, Guards), keine neue Bibliothek

**VERDICT:** Plan bereit zum Bau nach Merge von PR 107. D1 und D2 ändern nur Teil B (Vorlagen) und Teil D.
