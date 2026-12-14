# Plan: Benutzer- und Rollenverwaltung skalierbar machen

Stand 14.12., Grundlage `main` 76ec820 plus PR 62 (Rollen entziehen, Person entfernen). Erstellt mit GStack `/plan-eng-review`.

Frage von Nico: „Ist das geplante eine skalierbare Benutzer- und Rollenverwaltung?“ Kurz: für Last ja, für das Rollenmodell und die Bedienung großer Vereine noch nicht. Dieser Plan schließt die Lücken, ohne die sichere, zentrale Prüfung `can()` aufzugeben.

## Ist-Stand (gemessen)

| Bereich | Befund | Beleg |
|---|---|---|
| Rechteprüfung | Eine Funktion `can()` mit `switch` über 29 Aktionen. Jede Rolle ist als `isAdmin`/`isSquad`/`staffHas(...)` in den Fällen verdrahtet. | `packages/shared/src/permissions.ts` |
| Rollenprüfungen außerhalb von `can()` | 3 Stellen prüfen Rollen direkt | `helpers.controller.ts:41`, `transfers.controller.ts:97`, `transfers.controller.ts:108` |
| Empfänger von Mails | „Admins“ und „Trainerstab“ fest per Rollenname | `packages/db/src/events.ts` (`clubAdminIds`, `staffOrAdminIds`) |
| Rollen im Datenmodell | `club_role` (admin, squad_manager, Altlast team_manager), `staff_role` je Team (head_coach, assistant_coach, team_manager), Eltern und Spieler als Verknüpfungen | `packages/db/src/schema.ts` |
| Last pro Anfrage | 4 Abfragen „zu welchen Vereinen gehört das Konto“ + 6 für den Rechte-Kontext, ohne Cache | `auth.guard.ts`, `actor-context.ts` |
| Verwaltungsliste | `GET /admin/users` lädt alle Personen, Rollen, Kinder, Einladungen des Vereins auf einmal; die Seite zeigt sie ungefiltert | `admin.controller.ts` `users()`, `apps/web/app/admin/page.tsx` |
| Elternrechte pro Kind | Spalten `can_rsvp`, `can_view_injury_notice` usw. gibt es, niemand kann sie ändern | `parent_player_links` |

**Folgerung:** Die Last ist kein Problem (10 einfache Abfragen über Indizes, auch bei 5.000 Personen je Verein). Engpässe sind (1) jede neue Rolle braucht Änderungen an vielen Fällen von `can()`, (2) die Verwaltung wird ab einigen hundert Personen unbedienbar, (3) niemand sieht auf einen Blick, wer was darf.

## Ziel

1. Eine Rolle ist ein **benanntes Bündel von Rechten** mit Geltungsbereich (Verein oder Team). Eine neue Rolle ist eine Zeile im Katalog plus Tests, nicht ein Umbau von `can()`.
2. Admins sehen eine **Rechte-Übersicht** („Wer darf was“), erzeugt aus demselben Katalog, also nie veraltet.
3. Die **Verwaltung skaliert**: Suche, Filter (Team, Rolle, Status), seitenweise Liste, Massenaktionen.
4. `can()` bleibt die einzige Prüfstelle; Verhalten heutiger Rollen bleibt bit-genau gleich (Rechte-Matrix-Test vorher/nachher).

## Entscheidungen für Nico

| ID | Frage | Optionen | Empfehlung |
|---|---|---|---|
| D1 | Wo liegt der Rollenkatalog? | **A** im Code (feste Rollen, Katalog als Tabelle in `permissions.ts`, neue Rollen per Release) · **B** in der Datenbank, Vereine stellen eigene Rollen aus festen Rechten zusammen | **A, entschieden (Nico, 14.12. 15:21 UTC)**: gleiche Wirkung für Skalierung, kein Risiko, dass ein Verein sich versehentlich Gesundheitsdaten freigibt, kein Migrationsballast. B lässt sich später auf A aufsetzen (Katalog wird Startwert der Tabelle). |
| D2 | Welche neuen Rollen gleich mit? | **A** keine, erst Fundament · **B** „Vorstand (nur lesen)“ · **C** B plus „Betreuer je Team“ (Termine sehen, Dienste verwalten, keine Kaderdaten) | **A, entschieden (Nico, 14.12. 15:21 UTC)**: Es gibt noch keinen echten Verein, der sie braucht. Mit dem Katalog ist jede Rolle danach ein kleiner PR. |

Beide Entscheidungen sind gefallen (jeweils A).

## Architektur

```
                 ┌──────────────── packages/shared/src/permissions.ts ────────────────┐
 Anfrage ──▶ AuthGuard ──▶ ActorContext ──▶ can(actor, action, resource)              │
                 │                         │                                         │
                 │                         ├─ grantsOf(actor) : [{role, scope}]       │
                 │                         │     Verein: admin, squad_manager         │
                 │                         │     Team:   head_coach, assistant_coach, │
                 │                         │             team_manager                 │
                 │                         ├─ ROLE_PERMISSIONS[role] : Set<Action>    │
                 │                         │     (Katalog, eine Tabelle)              │
                 │                         └─ Sonderregeln, die keine Rolle sind:     │
                 │                               Eltern (Flags, Altersgrenze, Opt-in) │
                 │                               Spieler selbst, Teamzugehörigkeit    │
                 │                               zum Terminbeginn                     │
                 └────────────────────────────────────────────────────────────────────┘
 GET /club/permissions ──▶ Rechte-Übersicht aus demselben Katalog (nur Admin)
```

- **Katalog**: `ROLE_PERMISSIONS: Record<Role, { scope: "club" | "team"; label: string; actions: Action[] }>`. Rollen-Rechte, die heute in `can()` verstreut sind (z. B. `event:create` für Admin und Trainerstab), wandern dorthin. `can()` fragt zuerst „hat der Nutzer eine Rolle mit dieser Aktion für diesen Geltungsbereich“, danach die Sonderregeln für Eltern und Spieler.
- **Eltern und Spieler bleiben Sonderregeln**, keine Katalog-Rollen: Ihre Rechte hängen an Kind, Zeit, Altersgrenze und Opt-in, das passt nicht in ein festes Bündel. So bleibt der heikelste Teil unverändert.
- **3 Stellen außerhalb von `can()`** werden auf `can()` umgestellt (neue Aktion `helper:view_all` bzw. vorhandene `transfer:request`), damit es wirklich nur eine Prüfstelle gibt.
- **Mail-Empfänger** (`clubAdminIds`, `staffOrAdminIds`) bleiben, wie sie sind; sie fragen „wer ist zuständig“, nicht „wer darf“. Bei neuen Rollen wird das je Rolle entschieden.
- **Kein Datenbankumbau.** `club_roles` und `staff_assignments` bleiben, keine Migration (bei D1 = A).

## Verwaltung skalierbar

| Teil | API | Oberfläche (baut M9 PR C bzw. Folge-PR, nach DESIGN.md) |
|---|---|---|
| Suche + Filter + Seiten | `GET /admin/users?q=&teamId=&role=&status=&cursor=&limit=50` (Suche über Name/E-Mail, `lower() like`, Sortierung Name + ID als Cursor) | Suchfeld, Filterchips Team/Rolle/Status, „Mehr laden“ |
| Personenzähler | `GET /admin/users/summary` (Zahl je Rolle und Status) | Kopfzeile „312 Personen · 18 eingeladen“ |
| Massenaktionen | `POST /admin/users/bulk` `{ userIds[≤200], op: "reinvite" \| "club-role:add" \| "club-role:remove" \| "remove", role? }`, alles in einer Transaktion, Ergebnis je Person | Auswahl per Checkbox, Aktion mit Rückfrage und Zusammenfassung |
| Rechte-Übersicht | `GET /club/permissions` aus dem Katalog | Tabelle Rolle × Bereich, verständliche Texte, „Wer sieht das?“ |

`GET /admin/users` ohne Parameter bleibt bis zum Umbau der Seite rückwärtskompatibel (liefert wie heute alles), mit Parametern seitenweise.

## Code-Qualität

- Größtes Risiko ist ein unbemerkt geändertes Recht beim Umzug in den Katalog. Darum zuerst ein **Rechte-Matrix-Snapshot-Test**: alle Rollen-Fixtures × alle Aktionen × typische Ressourcen (eigenes Team, fremdes Team, fremder Verein, Termin vor/nach Teamwechsel) → Tabelle als Datei. Der Snapshot entsteht auf dem alten Code und darf sich beim Umbau nicht ändern.
- Keine neue Abhängigkeit. Eine Rechte-Bibliothek (z. B. CASL) wurde erwogen: sie würde die Eltern-/Altersregeln nicht abbilden und eine zweite Denkweise einführen. Bleibt draußen.
- Massenaktionen nutzen dieselben Funktionen wie die Einzelaktionen (`removeFromClub`, `assertNotLastAdmin` aus PR 62), keine zweite Logik.

## Tests

- `permissions.test.ts`: Matrix-Snapshot (vorher/nachher gleich), Katalog-Vollständigkeit (jede Aktion in `WRITE_ACTIONS` gehört zu mindestens einer Rolle oder Sonderregel; keine Rolle hat Aktionen außerhalb ihres Geltungsbereichs).
- API: Suche/Filter/Seiten (Grenzen: leere Suche, Umlaute, 0 Treffer, letzte Seite, Cursor eines anderen Vereins → leer), Massenaktion (letzter Admin in der Auswahl → ganze Aktion 409, nichts geändert; fremde ID in der Liste → 404 ohne Änderung; 201 IDs → 400), Rechte-Übersicht nur Admin.
- Mandantentrennung für jeden neuen Endpunkt (Admin anderer Verein).
- E2E: Suche findet Person, Filter Team, Massen-„Einladung erneut senden“.

## Performance

- Liste: eine Abfrage für die Seite (50 Personen) plus je eine für Rollen/Teams/Kinder dieser 50 (`inArray`), statt alles. Index `users(lower(email))` gibt es indirekt über Better Auth nicht garantiert → bei Bedarf `pg_trgm` später; für ≤ 5.000 Personen reicht `like` ohne Index (< 10 ms).
- `can()` mit Katalog: Set-Lookup statt `switch`, gleich schnell. Keine neuen Abfragen pro Anfrage.

## Fehlerfälle

| Weg | Realistischer Fehler | Abdeckung |
|---|---|---|
| Katalog-Umbau | Recht ändert sich still (z. B. Teammanager darf plötzlich Kader sehen) | Matrix-Snapshot, Test schlägt fehl |
| Massenaktion | Auswahl enthält die letzte Admin-Person | 409, nichts geändert, Test |
| Massenaktion | Fehler bei Person 37 von 50 | eine Transaktion, alles zurück, klare Meldung |
| Seiten | Person wird zwischen zwei Seiten entfernt | Cursor nach Name+ID, keine Doppelten/Lücken außer der entfernten |

Keine Lücke ohne Test und ohne Meldung.

## Nicht im Umfang

- Eigene Rollen je Verein (D1 = B): erst, wenn ein Verein es braucht.
- Neue Rollen (D2 = B/C): je ein kleiner Folge-PR auf dem Katalog.
- Elternrechte pro Kind einstellbar machen: Produktfrage, eigener Plan.
- Physio/medizinische Rolle: erst mit den Gesundheitsdaten nach der Rechtsprüfung (M16).
- Umbau der Seite `/admin` selbst: M9 PR C; dieser Plan liefert API und Bausteine.

## Parallelisierung

| Schritt | Module | Hängt ab von |
|---|---|---|
| A Matrix-Snapshot + Katalog in `can()` | packages/shared, apps/api (3 Stellen) | PR 62 |
| B Liste mit Suche/Filter/Seiten + Zähler | apps/api, apps/e2e | PR 62 |
| C Massenaktionen | apps/api | B |
| D Rechte-Übersicht-Endpunkt | apps/api | A |

Lane 1: A → D. Lane 2: B → C. Beide parallel möglich, keine gemeinsamen Dateien außer `admin.controller.ts` (B/C) – A berührt ihn nicht. Oberfläche danach mit M9 PR C.

## Implementation Tasks

- [ ] **T1 (P1, Mensch ~1 Tag / CC ~30 min)** — Rechtekern — Matrix-Snapshot-Test auf altem Stand. Dateien: `permissions.test.ts`, `fixtures.ts`.
- [ ] **T2 (P1, ~1 Tag / ~45 min)** — Rechtekern — `ROLE_PERMISSIONS`-Katalog, `can()` darauf umstellen, Snapshot unverändert. Datei: `permissions.ts`.
- [ ] **T3 (P1, ~2 h / ~10 min)** — API — 3 direkte Rollenprüfungen auf `can()`. Dateien: `helpers.controller.ts`, `transfers.controller.ts`.
- [ ] **T4 (P1, ~1 Tag / ~40 min)** — API — `GET /admin/users` mit Suche/Filter/Cursor + `summary`. Datei: `admin.controller.ts`, Tests.
- [ ] **T5 (P2, ~1 Tag / ~40 min)** — API — `POST /admin/users/bulk`. Datei: `admin.controller.ts`, Tests.
- [ ] **T6 (P2, ~2 h / ~15 min)** — API — `GET /club/permissions` aus dem Katalog.
- [ ] **T7 (P2)** — Web — Suche/Filter/Massenaktion/Rechte-Übersicht in M9 PR C (Absprache mit Thread „/design-review“).
- [ ] **T8 (P3)** — Doku — README, TOM (Rechte-Übersicht), CHANGELOG.

## GSTACK REVIEW REPORT

- Step 0 Scope Challenge: 8+ Dateien → Strukturfrage nach Empfehlung entschieden (Katalog im bestehenden `permissions.ts`, keine neue Service-Klasse, keine Migration). Umfang angenommen; D1/D2 an Nico.
- Architektur: 3 Befunde (verstreute Rollenrechte, 3 Prüfungen außerhalb `can()`, keine Rechte-Übersicht).
- Code-Qualität: 1 Befund (Risiko stiller Rechteänderung → Snapshot zuerst).
- Tests: Testliste oben, 0 Lücken.
- Performance: 1 Befund (Verwaltungsliste ohne Seiten), gelöst über Cursor.
- Fehlerfälle: 0 kritische Lücken.
- Entscheidungen: D1 = A, D2 = A (Nico, 14.12.). Keine offenen Entscheidungen.
- Outside Voice: in dieser Umgebung nicht verfügbar.
- Parallelisierung: 2 Spuren.
