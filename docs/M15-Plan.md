# M15 Spiel und Statistik

Stand: 17.12.2026, Plan aus `/plan-eng-review` (GStack). Milestone „M15 Spiel und Statistik“, Issues #23, #24, #25, #26, #41, #42, #43, #44.

Status: **Entwurf.** Vorgabe Nico 17.12.: Statistik nach den im Eishockey üblichen Werten und Definitionen (Abschnitt „Übliche Eishockey-Statistik“). D3 entschieden (Nico 17.12.: bis Austritt plus Archiv). D4 entschieden (Nico 17.12.: Schalter je Team, Standard nur eigene Werte). D1, D2 nach Empfehlung A (Abschnitt 6). Bau ab Migration 0027.

Ziel: Ein Team führt seine Spiele in OpenHockey. Spiele hängen an Terminen (mit Zusagen wie bisher) und gehören zu einem Wettbewerb. Der Trainerstab stellt die Aufstellung mit Reihen aus den Zusagen zusammen. An der Bande erfasst eine Person am Handy mit großen Knöpfen Tore, Vorlagen, Schüsse, Bullys und Strafen, auch wenn das Netz in der Halle wegbricht. Aus diesen Rohdaten rechnet der Server alle Werte: Spielerstatistik je Position, Torhüter, Team. Welche Werte ein Verein erfasst und zeigt, legt er selbst fest (Grundsatz Nico 16.12., `docs/Ausbau-Plan.md` Abschnitt 7). Spielplan und Berichte vom Verband kommen später über einen austauschbaren Adapter.

## 0. Wichtigste Befunde vorab

1. **M15 legt das gemeinsame Wertemodell fest.** `docs/Ausbau-Plan.md` Abschnitt 7 verlangt: Wertekatalog je Verein, eine Messungstabelle für alle Bereiche, berechnete Werte als Katalogeinträge, Spieleransicht über alle Bereiche, Festlegung vor M15. M16 (Tests), M18 (Wellness) und M19 (Belastung) bauen darauf. Fehler im Katalog kosten später am meisten, deshalb ist er hier der Kern, nicht die Spielseiten.
2. **Spiele sind heute nur Termine.** `events.type` kennt `training`, `game`, `tournament` (`packages/db/src/schema.ts:13`), aber kein Gegner, kein Ergebnis, kein Wettbewerb. Ein Turnier hat mehrere Spiele an einem Termin. Deshalb eine eigene Tabelle `games` mit Verweis auf den Termin (n:1), nicht neue Spalten an `events`.
3. **Kein Offline-Betrieb bisher.** Der Service Worker macht nur Push (`apps/web/public/sw.js:1`: „Kein Cache, kein Offline-Betrieb“). Live-Erfassung ohne Netz (#41) ist der erste Offline-Weg und braucht IDs vom Gerät, damit Nachsenden nichts doppelt anlegt.
4. **Verbandsdaten sind ungeklärt.** Der Schlüssel liegt schon verschlüsselt je Verein (`club_settings.hockeydata_api_key_encrypted`, `schema.ts:106`), aber laut `docs/V1-Design-Dokument.md` ist offen, ob es eine reine Datenschnittstelle gibt und was die Nutzungsbedingungen erlauben. Ohne Schlüssel und Doku ist kein Adapter testbar (D1).
5. **Statistik über Kinder ist heikel.** Rangfolgen (Torschützenliste) im Nachwuchs sind etwas anderes als bei Erwachsenen. Wer welche Werte sieht, ist eine Produktfrage (D4).
6. **Gegner sind keine Personen im System.** Gegnerische Spieler werden nur mit Rückennummer erfasst, nie mit Namen. Das hält Daten Dritter draußen.

## 1. Scope-Check

| Teil | Issues | Inhalt | Neue Tabellen |
| --- | --- | --- | --- |
| A Wettbewerbe, Spiele, Aufstellung | #23, #24 | Wettbewerb (Liga, Pokal, Turnier, Freundschaftsspiel) je Team und Saison. Spiel am Termin mit Gegner, Heim/Auswärts, Drittel, Ergebnis. Aufstellung mit Reihen und Torhütern, vorbelegt aus Zusagen, Teilgruppen als Vorlage. | `competitions`, `games`, `game_lineups` |
| B Wertekatalog und Erfassung | #41, #25 | Wertekatalog mit Vorlage Eishockey, Messungen. Spielereignisse mit Beteiligten. Live-Seite mit großen Knöpfen und Warteschlange ohne Netz. Spielbericht zum Nachtragen und Korrigieren. | `metric_definitions`, `measurements`, `game_events`, `game_event_players` |
| C Statistik und Auswahl | #42, #43, #44, #25 | Ein Statistik-Endpunkt für Feldspieler, Torhüter, Team; Werte passend zur Position im Spielerprofil; je Team wählbar, was erfasst und gezeigt wird. | `team_stat_settings` |
| D Verbandsdaten | #26 | Adapter-Schnittstelle, Spielplan per CSV als Ersatzweg; Anbieter-Adapter nach D1. | keine |

**Was es schon gibt (wird genutzt, nicht neu gebaut):**

- Termine, Zusagen, Regel „eingeladen“ (`invitedSql` in `packages/db/src/events.ts`), Kader zum Terminbeginn (`teamPlayersAt`), Nominierungen (`event_nominations`).
- Position je Spieler (M10) und je Team (`team_memberships.position`, M14), Rückennummer je Team (`player_numbers`).
- Teilgruppen (`team_subgroups`, M14) als Vorlage für Reihen.
- Rechte: `can()`, Rechtebündel für Gruppen (`GRANTABLE_ACTIONS`), Modulschalter (`packages/shared/src/modules.ts`, `RequiresModule`).
- Datenschutz: Auskunft, Anonymisieren (`privacy.controller.ts`), Löschlauf (`retention.ts`), `docs-sync.test.ts` prüft jede Modultabelle im Löschkonzept.
- Verschlüsselter Schlüssel je Verein (`secretbox.ts`, `club_settings`).

**Minimaler Weg:** Spiele, Aufstellung und Ereignisse als Rohdaten speichern, Werte nur beim Lesen rechnen (kein zweites Speichern derselben Zahl). Der Katalog beschreibt Werte als Daten (Zählregel, Quotient, Summe), nicht als Code je Wert. Keine frei eingegebenen Formeln. Gespeicherte eigene Auswertungen kommen später; der Statistik-Endpunkt ist aber schon so gebaut, dass eine gespeicherte Auswertung nur seine Parameter ablegt.

**Komplexität:** deutlich über 8 Dateien und 2 Klassen. Deshalb drei Bau-PRs (Abschnitt 7), jeder für sich nutzbar.

## 2. Architektur

### Modul

Neues schaltbares Modul `games` („Spiele und Statistik“), `default: true`, `requires: []`. Tabellen siehe unten. Ausgeschaltet: Seiten weg, API 404, Daten bleiben. Termine vom Typ Spiel funktionieren weiter wie heute.

### Datenmodell

```
Migration 0027 ergänzt zuerst die Gegenstücke für zusammengesetzte Fremdschlüssel (heute fehlen sie):
  unique events (id, team_id), unique players (id, club_id), unique seasons (id, club_id)
  -- Muster wie teams_id_club_uq und team_subgroups_id_team_uq; ohne sie lehnt PostgreSQL die FKs unten ab

competitions                                    -- Migration 0027
  id, club_id → clubs (cascade), team_id, season_id
  FK (season_id, club_id) → seasons(id, club_id)
  name text (1..80), kind text check in ('league','cup','tournament','friendly')
  archived_at null
  FK (team_id, club_id) → teams(id, club_id)    -- Mandantentrennung wie bei groups

games                                           -- Migration 0027
  id, club_id, event_id → events (cascade), team_id
  competition_id null → competitions (set null)
  opponent text (1..80), home boolean null      -- null = neutral (Turnier)
  starts_at null                                -- nur bei mehreren Spielen an einem Termin
  periods int default 3 (1..5), period_minutes int default 20 (5..30)
  overtime_minutes int null (1..20)             -- Länge einer Verlängerung (z. B. 5); null = keine Verlängerung
  status text check in ('scheduled','live','final','cancelled') default 'scheduled'
  goals_for int null, goals_against int null    -- Endstand; aus Ereignissen gerechnet oder von Hand
  score_source text check in ('events','manual') default 'events'
  overtime text null check in ('ot','so')
  external_id text null, source text default 'manual'   -- Adapter: eindeutig (club_id, source, external_id)
  FK (event_id, team_id) → events(id, team_id)  -- Spiel gehört zum Team des Termins
  index (team_id, status), (competition_id)

game_lineups                                    -- Migration 0027
  game_id → games (cascade), club_id, player_id
  FK (player_id, club_id) → players(id, club_id)
  line int null (1..4), slot text check in ('LW','C','RW','LD','RD','G','X')  -- X = Ersatz ohne feste Reihe
  dressed boolean default true                  -- im Spielbericht (zählt als Spiel); false = nur Kader
  goalie_order int null                         -- 1 = Starter, 2 = Ersatz
  PK (game_id, player_id)

metric_definitions                              -- Migration 0028 (Wertekatalog, keine Personendaten)
  id, club_id → clubs (cascade)
  key text (a-z0-9_, 1..40), unique (club_id, key)    -- stabiler Bezug für Formeln und gespeicherte Auswertungen
  name text, short text (1..8), unit text null
  value_type text check in ('count','number','time','percent','scale','bool')
  better text check in ('higher','lower','none')
  category text check in ('game','test','body','wellness','load')
  origin text check in ('event','computed','recorded','adapter')
  positions text[] default '{}'                 -- leer = alle; sonst goalie/defense/forward
  scope text check in ('player','goalie','team')
  definition jsonb not null                     -- siehe „Werte als Daten“, Schema mit zod geprüft
  template_key text null                        -- aus welcher Vorlage, für spätere Vorlagen-Updates
  sort int, archived_at null                    -- nie löschen, nur archivieren

measurements                                    -- Migration 0028 (eine Tabelle für alle Bereiche)
  id, club_id, metric_id → metric_definitions, player_id
  FK (player_id, club_id) → players(id, club_id); Katalogeintrag desselben Vereins prüft der Server
  measured_at timestamptz, value numeric
  game_id null → games (cascade), event_id null → events (cascade)   -- Bezug; M16 ergänzt test_day_id
  source text check in ('manual','adapter','device'), recorded_by → users (set null), recorded_at
  unique (metric_id, player_id, game_id) where game_id is not null
  index (player_id, metric_id, measured_at)

game_events                                     -- Migration 0028 (Rohdaten)
  id uuid                                       -- vom Gerät erzeugt (Nachsenden ohne Doppelte)
  club_id, game_id → games (cascade)
  type text check in ('goal','shot','faceoff','penalty','block','goalie_change','tally')
  tally_key text null                           -- bei 'tally': Katalogschlüssel eines vereinseigenen Knopfs
  side text check in ('for','against')
  period int (1..periods+5), clock_sec int null -- Spielzeit optional; period > periods = Verlängerung (Play-offs: mehrere)
  seq int                                       -- Reihenfolge im Spiel, vom Gerät, Server ordnet neu bei Gleichstand
  strength text null check in ('even','pp','sh')  -- immer aus Sicht des EIGENEN Teams, auch bei side = 'against'
  empty_net boolean default false               -- Tor ins leere Tor (eigenes Feld, kann mit pp/sh zusammenfallen)
  shot_kind text default 'regular' check in ('regular','penalty_shot','shootout')
  shot_result text null check in ('goal','saved','missed','blocked')
  penalty_minutes int null (2,4,5,10,20,25)
  penalty_kind text null check in ('minor','double_minor','major','misconduct','game_misconduct','match')  -- Überzahl ja/nein
  coincidental boolean default false            -- gleichzeitige Strafe beider Teams, hebt sich auf (keine Über-/Unterzahl)
  opponent_number int null                      -- Gegner nur als Nummer
  source text check in ('live','report','import'), external_id text null
  recorded_by → users (set null), recorded_at, deleted_at null   -- Löschen = Markieren (Nachsenden überschreibt nicht)

game_event_players                              -- Migration 0028
  event_id → game_events (cascade), club_id, player_id
  FK (player_id, club_id) → players(id, club_id)
  role text check in ('scorer','assist1','assist2','shooter','faceoff_win','faceoff_loss','penalized','blocker','goalie_in','goalie_out','on_ice','goalie_on_ice','actor')
  PK (event_id, player_id, role), index (player_id)

team_stat_settings                              -- Migration 0029
  team_id PK → teams (cascade), club_id
  captured text[]                               -- Ereignistypen und Knöpfe, die die Live-Seite zeigt
  shown_metrics text[]                          -- Katalogschlüssel in der Teamstatistik, Reihenfolge
  player_visibility text check in ('own','team') default 'own'  -- D4: own = Spieler/Eltern nur eigene Werte
```

**Warum nicht Spalten je Wert:** Tore, Vorlagen, Bullys als Spalten an einer Spielerzeile wären schnell gebaut, aber jeder neue Wert hieße Migration plus Code. Ein Ereignis mit Beteiligten ist die eine Wahrheit, aus der jede Zahl folgt, auch später neue.

**Warum `definition` als JSON:** Die Definition wird immer ganz gelesen und ganz geschrieben, nie einzeln abgefragt. Was einzeln gefiltert wird (Kategorie, Position, Archiv), hat eigene Spalten.

### Werte als Daten (Formeln ohne Formelsprache)

Ein Katalogeintrag sagt, wie der Server rechnet. Fünf Arten reichen für alle Werte aus `docs/Ausbau-Plan.md` Abschnitt 4:

| Art | Beispiel | Definition |
| --- | --- | --- |
| `event_count` | Tore, Vorlagen, Schüsse, Bullys gewonnen, Überzahltore, Strafminuten | `{ type: "goal", role: ["scorer"], side: "for", strength?: ["pp"], sum?: "penalty_minutes" }` |
| `plus_minus` | Plus/Minus | eingebaut, `strength` aus Sicht des eigenen Teams: Tor `for` bei `even` oder `sh` gibt +1, Tor `against` bei `even` oder `pp` (Gegner in Unterzahl) gibt −1, jeweils für alle `on_ice`; `penalty_shot` und `shootout` zählen nie, `empty_net` ändert nichts |
| `games` | Spiele, Einsätze, Siege, Spiele ohne Gegentor | `{ from: "lineup" | "goalie", filter?: "win" | "shutout" }` |
| `combine` | Punkte, Schussquote, Fangquote, Bullyquote, Gegentorschnitt | `{ op: "sum" | "ratio" | "diff" | "per60", terms: ["goals","assists"], scale?: 100 }` |
| `recorded` | Eiszeit, vereinseigene Werte | Wert aus `measurements` je Spiel, Verdichtung `sum` oder `avg` |

Tore im Penaltyschießen (`shot_kind = 'shootout'`) zählen nur für Sieg und Endstand, nie als Tor, Punkt oder Gegentor eines Spielers; Penaltys im Spiel (`penalty_shot`) zählen als Tor, aber nicht für Plus/Minus. Torhüterminuten rechnet der Server aus `goalie_change`, Drittellänge und `overtime_minutes`; ohne Spielzeit zählt ein Drittel ganz. Eine Verlängerung endet mit dem entscheidenden Tor: mit `clock_sec` zählt die Zeit bis dahin, ohne Spielzeit die ganze Verlängerung. Das Penaltyschießen zählt nicht zur Spielzeit. Siegtreffer folgt aus Endstand und Reihenfolge (`seq`). Formeln dürfen nur auf andere Schlüssel desselben Vereins zeigen; Zyklen und fehlende Schlüssel lehnt das zod-Schema beim Speichern ab (Topologische Sortierung, Tiefe höchstens 3).

### Übliche Eishockey-Statistik (Vorgabe Nico 17.12.)

Die Statistik folgt den im Eishockey üblichen Werten, Kürzeln und Definitionen. Die Vorlage ist deshalb kein Vorschlag zum Umbauen, sondern der feste Standard; „variabel“ heißt: Der Verein wählt je Team aus, welche Standardwerte er erfasst und zeigt (Nachwuchs weniger), und ergänzt eigene Werte. Standardwerte umdefinieren kann er nicht.

| Für | Werte (Kürzel in der Tabelle) |
| --- | --- |
| Feldspieler | Spiele (Sp), Tore (T), Vorlagen (V), Punkte (P), Plus/Minus (+/−), Strafminuten (SM), Überzahltore (ÜT), Überzahlpunkte (ÜP), Unterzahltore (UT), Unterzahlpunkte (UP), Siegtore (ST), Schüsse aufs Tor (S), Schussquote (S%), Bullys gewonnen/verloren (BG/BV), Bullyquote (B%), geblockte Schüsse (GS), Eiszeit (EZ, nur wenn erfasst) |
| Torhüter | Spiele (Sp), Spiele von Beginn (SvB), Siege (S), Unentschieden (U), Niederlagen (N), Niederlagen nach Verlängerung oder Penaltyschießen (NV), Minuten (Min), Schüsse gegen (SG), Paraden (Par), Gegentore (GT), Fangquote (Fq%), Gegentorschnitt (GTS), Spiele ohne Gegentor (SoG) |
| Team | Bilanz S-U-N-NV (U nur bei Spielen ohne Verlängerung, z. B. Freundschaftsspiel, Nachwuchs), Tore und Gegentore je Drittel und gesamt, Schüsse und Schüsse gegen, Überzahlgelegenheiten, Überzahlquote (ÜZ%), Unterzahlsituationen, Unterzahlquote (UZ%), Strafminuten, Bullyquote |

Definitionen (so rechnet der Server, Tests je Zeile):

- Höchstens zwei Vorlagen je Tor. Punkte = Tore + Vorlagen; Überzahl-/Unterzahlpunkte = Tore + Vorlagen in dieser Stärke.
- Plus/Minus wie oben (`plus_minus`): +1 bei eigenem Tor in gleicher Stärke oder Unterzahl, −1 bei Gegentor in gleicher Stärke oder eigener Überzahl, nichts bei Überzahltoren für und gegen das Team, Penalty und Penaltyschießen.
- Siegtor: das Tor, mit dem das Team ein Tor mehr hat als der Gegner am Ende insgesamt (bei 5:2 das dritte Tor). Im Penaltyschießen gibt es kein Siegtor eines Spielers.
- Schussquote = Tore ÷ Schüsse aufs Tor; ein Tor ist immer auch ein Schuss aufs Tor. Geblockte und danebengegangene Schüsse zählen nicht als Schuss aufs Tor.
- Fangquote = Paraden ÷ Schüsse gegen; Paraden = Schüsse gegen − Gegentore. Gegentorschnitt = Gegentore × 60 ÷ Minuten. Tore ins leere Tor zählen nicht gegen den Torhüter.
- Sieg und Niederlage bekommt der Torhüter, der beim entscheidenden Tor im Tor stand; NV bei Niederlage nach Verlängerung oder Penaltyschießen. Endet ein Spiel unentschieden (Endstand gleich, `overtime` leer), gibt es kein Siegtor; U bekommt der Torhüter mit der meisten Einsatzzeit. Spiel ohne Gegentor nur, wenn ein Torhüter das ganze Spiel gespielt hat.
- Überzahlgelegenheit = jede Strafe des Gegners mit `penalty_kind` `minor`, `double_minor`, `major` oder `match`, die nicht als gleichzeitig (`coincidental`) markiert ist; eine 2+2 zählt als eine Gelegenheit. Unterzahlsituation = dasselbe für eigene Strafen. `strength` am Strafereignis wird dafür nicht genutzt (es beschreibt nur bei Toren die Stärke im Moment des Tors). Überzahlquote = Überzahltore ÷ Überzahlgelegenheiten; Unterzahlquote = 1 − Überzahlgegentore ÷ Unterzahlsituationen.
- Strafminuten: 2, 2+2, 5, 10 (Disziplinarstrafe), 20 (Spieldauer-Disziplinarstrafe), 25 (Matchstrafe) wie erfasst. Disziplinar- und Spieldauer-Disziplinarstrafen lösen keine Überzahl aus; die Matchstrafe schon (5 Minuten, verbüßt von einem Ersatzspieler).
- Spiele (Sp) eines Spielers: in der Aufstellung des Spiels (nicht Ersatz ohne Einsatz, Feld `dressed`). Dazu zählt immer, wer in einem Ereignis des Spiels vorkommt (Spiele ohne oder mit unvollständiger Aufstellung). Torhüter: Spiele mit Einsatzzeit, SvB = Starter.

Folgen für das Datenmodell: `games.overtime` bleibt (`ot`, `so`) für NV; `game_lineups` bekommt `dressed boolean default true`; Strafereignisse tragen `penalty_kind` (`minor`, `double_minor`, `major`, `misconduct`, `game_misconduct`, `match`) statt nur Minuten und `coincidental` für gleichzeitige Strafen, damit Überzahlgelegenheiten und Disziplinarstrafen sauber getrennt sind; `games.overtime_minutes` gibt die Länge der Verlängerung für Torhüterminuten und Gegentorschnitt. Die deutschen Kürzel stehen in der Vorlage (`short`) und sind je Verein umbenennbar.

**Vorlage Eishockey:** eine Datei `packages/shared/src/metric-templates.ts` mit allen Werten aus #42 bis #44, eingespielt über eine Funktion `seedMetricTemplate(clubId)` (idempotent: `on conflict (club_id, key) do nothing`). Aufrufe: beim Anlegen eines Vereins (`club-create.ts`), beim Einschalten des Moduls und für bestehende Vereine beim ersten Laden des Katalogs (wie Spiele beim ersten Öffnen eines Termins). Die SQL-Migration legt nur Tabellen an, damit die Vorlage eine Quelle hat (die TS-Datei). Der Verein kann umbenennen, ausblenden (archivieren), Positionen ändern und eigene Werte anlegen: einen eigenen Knopf (`tally`, z. B. „Check“) oder einen eigenen erfassten Wert (`recorded`). Standardwerte der Vorlage ändert er nicht inhaltlich (übliche Definitionen, sonst stimmen alte Zahlen nicht mehr); er kann sie umbenennen, ausblenden und je Team abwählen und für Eigenes neue Einträge anlegen.

### Zwei Formen (Design-twice) für die Statistik

| | Form A: feste Seiten je Statistik | Form B: ein Endpunkt, Werte aus dem Katalog |
| --- | --- | --- |
| Schnittstelle | `GET teams/:id/stats/skaters`, `.../goalies`, `.../team` | `GET stats?team=&season=&competition=&group=player|game|team&metrics=goals,assists,…` |
| Neuer Wert | Code in drei Abfragen | Katalogeintrag |
| Gespeicherte Auswertungen später | eigene Logik | Parameter ablegen |
| Risiko | wenig Code am Anfang | Rechenkern muss sauber getestet sein |

**Gewählt: B.** Die Seiten für Feldspieler, Torhüter und Team sind dann nur vordefinierte Parameter (Vorlagen-Ansichten im Code). Rechenkern in `apps/api/src/stats/engine.ts`: holt Ereignisse mit Beteiligten und Aufstellungen für die gewählten Spiele in zwei Abfragen, rechnet in TypeScript als reine Funktion (`computeStats(events, lineups, games, definitions)`). Reine Funktion heißt: in `packages/shared` testbar ohne Datenbank, und M16/M19 hängen weitere Arten an dieselbe Stelle.

### Live-Erfassung ohne Netz (Teil B)

```
Handy (Seite /spiele/[id]/live)                Server
  Knopf „Tor“ → Formular (Schütze, Vorlagen,
  auf dem Eis vorbelegt aus aktueller Reihe)
  → Ereignis mit id = crypto.randomUUID()
  → Warteschlange in IndexedDB  ──online──▶  PUT games/:gid/events/:id   (idempotent, gleiche id = gleiche Zeile)
  ◀── Antwort, Eintrag aus Warteschlange
  offline: Zähler „3 warten aufs Senden“,
  erneuter Versuch bei 'online' und alle 10 s
  alle 5 s GET games/:gid/events?since=      ◀── zweites Gerät sieht neue Ereignisse
```

- Bibliothek `idb-keyval` (Apache-2.0, 6.3.0) für die Warteschlange statt eigener IndexedDB-Hülle (D2).
- Die Seite muss einmal mit Netz geöffnet sein (vor dem Spiel in der Kabine). Kein Offline-Start der App, kein Seiten-Cache im Service Worker (D2).
- `PUT` mit derselben ID überschreibt nur, wenn die Zeile zum selben Spiel (`game_id` aus der URL) und Verein gehört, vom selben Konto stammt und nicht gelöscht ist; sonst 409 (kein stilles Überschreiben fremder Korrekturen, kein Umhängen einer Zeile in ein anderes Spiel).
- Nach Spielende (`status = 'final'`) nimmt der Server Nachgesendetes noch 24 Stunden an, danach 409 mit Hinweis „im Spielbericht nachtragen“.

### Aufstellung (Teil A)

Vorbelegung als reine Funktion `suggestLineup(players, rsvps, subgroups, positions)` in `packages/shared`: zugesagte Spieler nach Position, Teilgruppen mit Namen wie „1. Reihe“ als Reihen, Torhüter nach Zusage. Der Trainerstab verschiebt danach per Auswahlfeld (kein Ziehen mit der Maus nötig, am Handy bedienbar). Spieler außerhalb der Einladung (Gast) nur über Nominierung (M14), damit Regel „eingeladen“ die eine Quelle bleibt.

### Rechte

| Aktion | Ressource | Wer | Vergebbar |
| --- | --- | --- | --- |
| `game:manage` | Team | Trainer, Co-Trainer, Teammanager, Admin | ja |
| `game:record` (Live, Spielbericht) | Team | wie oben plus Betreuer | ja (z. B. Gruppe „Statistik“) |
| `stats:view` (Teamstatistik mit Namen) | Team | Trainerstab, Kaderverantwortlich, Admin | ja |
| `metric:manage` (Katalog) | Verein | Admin | ja |

Spieler und Eltern: eigene Werte über die bestehende Regel `selfOrParentMay` (wie `availability:view`), Teamstatistik nach D4. Das Ergebnis eines Spiels sieht, wer den Termin sieht. Torschützen und Vorlagen mit Namen im Spielbericht folgen ebenfalls D4: bei `player_visibility = 'own'` sehen Spieler und Eltern nur die eigene Beteiligung (sonst ließe sich die Torschützenliste aus den Einzelspielen zusammenzählen), bei `'team'` alle Namen; Trainerstab (`stats:view`) und Erfassende (`game:record`) sehen immer alle.

### Verbandsdaten (Teil D)

Schnittstelle `GameDataAdapter` in `apps/api/src/adapters/game-data.ts`: `listFixtures(teamRef, season)`, `fetchReport(externalId)`, beide liefern ein eigenes, neutrales Format (Spiele, Ereignisse mit Rückennummern). Zuordnung zu Spielern über Rückennummer je Team (`player_numbers`), Unklares landet in einer Liste „bitte zuordnen“. Import ist idempotent über `(club_id, source, external_id)`. Eingebauter Adapter in M15: CSV-Spielplan (Datum, Uhrzeit, Gegner, Heim/Auswärts, Halle) als Ersatzweg laut `docs/V1-Architektur-Konzept.md` 5b. Anbieter-Adapter siehe D1.

### Sicherheit

- Alle neuen Tabellen tragen `club_id` und zusammengesetzte Fremdschlüssel auf (team, club), (season, club), (player, club) bzw. (event, team), damit ein Spiel nie an einem fremden Termin und ein Wert nie an einem fremden Spieler hängt. Die dafür nötigen Unique-Indizes legt Migration 0027 an.
- `game_event_players.player_id` muss zum Spielzeitpunkt eingeladen oder in der Aufstellung sein; Server prüft beim Schreiben, nicht nur die Oberfläche.
- Live-Endpunkt: Rate-Limit über den vorhandenen `@nestjs/throttler` (60 Schreibvorgänge je Minute und Konto).
- Katalog-Definition: zod-Schema mit fester Liste von Arten, Feldern und Schlüsseln; kein `eval`, keine Formelsprache.
- Standardwerte bleiben Standard: Bei Einträgen mit `template_key` lehnt die API Änderungen an `definition`, `value_type`, `scope`, `better` und `key` ab (400); erlaubt sind Name, Kürzel, Positionen, Reihenfolge und Archivieren.
- CSV-Import nutzt den Parser aus M4 (`csv-import.ts`) mit denselben Grenzen.
- Adapter-Schlüssel bleibt verschlüsselt und wird nie ausgegeben (heutiger Stand).

### Datenschutz

- Neue Personendaten: Aufstellung, Spielereignisse mit Beteiligten, Messungen. Zweck: Spielbetrieb und sportliche Entwicklung.
- Auskunft: eigene Aufstellungen, Ereignisse, Messungen und die daraus gerechneten Werte.
- Anonymisieren: Spielerzeile wird wie heute anonymisiert, Ereignisse bleiben (Teamzahlen stimmen weiter), die Person erscheint als „ehemaliger Spieler“.
- Frist (D3, Nico 17.12.): solange der Spieler im Verein ist; nach Austritt mit dem vorhandenen Archiv (12 Monate) anonymisiert, Teamzahlen bleiben.
- Löschkonzept und Verarbeitungsverzeichnis bekommen einen Abschnitt; `docs-sync.test.ts` erzwingt die Tabellen.

### Ein realistischer Fehlerfall je neuem Weg

| Weg | Fehler | Abgedeckt durch |
| --- | --- | --- |
| Live ohne Netz | Gerät sendet dasselbe Tor zweimal | ID vom Gerät, `PUT` idempotent, Test |
| Zwei Geräte erfassen | beide tragen dasselbe Tor ein | Ereignisliste alle 5 s, Hinweis „Max erfasst gerade auch“ (zuletzt schreibendes Konto in den letzten 2 Minuten), Korrektur im Bericht |
| Korrektur und Nachsenden | Bericht löscht Tor, altes Handy sendet es später | `deleted_at` bleibt, `PUT` auf gelöschte Zeile 409, Test |
| Spieler wechselt Team mitten in der Saison | Statistik zählt Spiele doppelt oder gar nicht | Werte hängen an Spiel und Spieler, nicht an Mitgliedschaft; Teamstatistik filtert nach Spielen des Teams |
| Formel zeigt auf archivierten Wert | Rechnung bricht | Archivierte Werte rechnen weiter, nur Anzeige und Auswahl blenden sie aus |
| Ergebnis von Hand und Ereignisse widersprechen sich | Spielbericht zeigt 3:2, Tore ergeben 2:2 | `score_source`, Warnhinweis im Bericht, Statistik nutzt Ereignisse, Siege nutzen Endstand |
| Adapter liefert unbekannte Nummer | Tor ohne Schütze | Zuordnungsliste, Tor zählt für das Team, nicht für einen Spieler |

## 3. Codequalität

- Rechenkern als reine Funktion in `packages/shared/src/stats.ts`, Datenbankteil nur Laden. Eine Stelle für alle Werte.
- Katalog-Schema (zod) in `packages/shared/src/metrics.ts`, von API und Oberfläche genutzt.
- Live-Warteschlange in einer Datei `apps/web/lib/outbox.ts`, damit M18 (Wellness-Check-in) sie wiederverwenden kann, falls nötig. Kein vorweggenommenes Allzweck-Framework.
- Ereignis-Formular ist dieselbe Komponente für Live und Spielbericht (nur Layout unterschiedlich).
- Oberfläche nach `DESIGN.md`: CSS-Module, Tokens, große Ziele auf der Live-Seite (mindestens 56 px), dunkle Ansicht für helle Hallen prüfen.

## 4. Tests

| Ebene | Was |
| --- | --- |
| shared (vitest) | `computeStats`: jede Art mit Grenzfällen (leere Spiele, Überzahltor ohne Plus/Minus, Unterzahl-Gegentor ohne Minus, Überzahl-Gegentor des Gegners mit Minus, Empty-Net, Penaltyschießen zählt nur für den Sieg, Torhüterwechsel im 2. Drittel, Penalty, Siegtreffer bei Verlängerung, kein Siegtor bei Unentschieden und im Penaltyschießen, Torhüterminuten mit Verlängerung bis zum entscheidenden Tor, Überzahlgelegenheiten mit Matchstrafe, 2+2 und gleichzeitigen Strafen, Spiel ohne Gegentor bei zwei Torhütern, Teilen durch null → leer statt 0). `suggestLineup`. Katalog-Schema: Zyklus, fehlender Schlüssel, Tiefe. Standardwert mit geänderter Definition abgelehnt. Vorlage Eishockey vollständig für #42 bis #44 (Schnappschuss). |
| API | Rechte-Matrix für vier neue Aktionen; Mandantentrennung (fremdes Spiel 404, fremder Spieler per FK abgelehnt); idempotentes `PUT` (gleiche ID mit anderem Spiel 409); Torschützen im Bericht nach D4; 409 nach Löschen und nach 24 h; Spieler außerhalb der Einladung abgelehnt; Import doppelt = keine Doppelten; Auskunft enthält neue Daten; Anonymisieren lässt Teamzahlen gleich; Modul aus = 404. |
| E2E | Spiel anlegen, Aufstellung aus Zusagen, Live: Tor mit zwei Vorlagen, Netz aus (Playwright `context.setOffline`), weiteres Tor, Netz an, beide da; Bericht korrigiert; Spielerprofil zeigt Werte passend zur Position; Eltern sehen nach D4. |
| Regression | Bestehende Spieltermine ohne Spiel bleiben bedienbar; Zusagen, Erinnerungen, Kalender-Abo unverändert (vorhandene Tests). |

## 5. Performance

Rechnen beim Lesen ist billig: Eine Saison eines Teams hat rund 30 Spiele mit je 100 bis 200 Ereignissen, also unter 6000 Zeilen. Zwei Abfragen mit Index (`game_events.game_id`, `game_event_players.player_id`), Rechnen im Speicher. Kein Zwischenspeichern in M15. Spielerprofil über mehrere Saisons lädt nur Ereignisse mit diesem Spieler. Wenn ein Verein über 50 000 Ereignisse je Abfrage kommt, Grenze wie beim Kalender (`CALENDAR_LIMIT`) und Hinweis „Zeitraum verkleinern“.

## 6. Entscheidungen (offen bei Nico)

| | Frage | Empfehlung | Alternativen |
| --- | --- | --- | --- |
| D1 | Verbandsdaten-Adapter in M15? | **A:** Schnittstelle und CSV-Spielplan in M15, Anbieter-Adapter erst, wenn ein Verein einen Schlüssel hat und die Bedingungen geklärt sind (eigenes Issue unter „Später“). Ohne Schlüssel nicht testbar. | B: Anbieter-Adapter jetzt nach öffentlicher Doku bauen (ungetestet). C: Teil D ganz verschieben. |
| D2 | Wie weit offline? | **A:** Warteschlange auf der Live-Seite (Seite einmal mit Netz öffnen), `idb-keyval` (Apache-2.0). | B: zusätzlich App-Hülle im Service Worker zwischenspeichern, damit die Seite ohne Netz startet (mehr Aufwand, Risiko alter Versionen nach Update). |
| D3 | Wie lange bleiben Spielwerte mit Namen? | **Entschieden A (Nico 17.12.):** solange der Spieler im Verein ist; nach Austritt mit dem vorhandenen Archiv (12 Monate) anonymisiert, Teamzahlen bleiben. Saisonvergleich und Entwicklung über Jahre sind der Zweck. | B: 24 Monate wie Anwesenheit, danach nur Teamzahlen. |
| D4 | Wer sieht die Teamstatistik mit Namen? | **Entschieden B (Nico 17.12.):** Schalter je Team, Standard „Spieler und Eltern sehen nur eigene Werte“; Trainerstab kann „ganzes Team sieht die Statistik“ einschalten (z. B. Erwachsene). | A: immer nur Trainerstab plus eigene Werte. C: immer ganzes Team. |

## 7. Reihenfolge (drei PRs)

1. **PR A** (Migration 0027, #23, #24): Modul `games`, Wettbewerbe, Spiele am Termin (bestehende Spieltermine bekommen beim ersten Öffnen ein Spiel, kein Massen-Anlegen in der Migration), Aufstellung mit Vorbelegung, Ergebnis von Hand. Nutzbar ohne B und C.
2. **PR B** (Migration 0028, #41, #25): Wertekatalog mit Vorlage Eishockey, Messungen, Spielereignisse, Live-Seite mit Warteschlange, Spielbericht, Ergebnis aus Ereignissen.
3. **PR C** (Migration 0029, #42, #43, #44, #26): Rechenkern, Statistik-Seiten (Feldspieler, Torhüter, Team), Werte im Spielerprofil, Einstellungen je Team, Katalog pflegen, Adapter-Schnittstelle und CSV-Spielplan.

Nach jedem PR: `/review`, `/security-review`; nach PR C `/qa` für M15.

## 8. NOT in scope

- Gespeicherte eigene Auswertungen und Export als CSV (Parameter-Form ist vorbereitet, Bau mit „Auswertungen und Export“ unter „Später“).
- Eiszeit aus Wechseln an der Bande (Schichterfassung); Eiszeit nur als erfasster Wert oder vom Adapter.
- Überzahl- und Unterzahlreihen als eigene Einheiten in der Aufstellung.
- Schussorte auf einer Eisfläche, Videomarker aus Ereignissen (kommt mit M17 Video I, `game_events.id` ist der Anker).
- Anbieter-Adapter für Verbandsdaten (nach D1).
- Statistik gegnerischer Spieler, Tabellen und Ligatabellen.
- Leistungstests, Körpermaße als Verlauf (M16, nutzen `metric_definitions` und `measurements`).

## 9. Was es schon gibt

Siehe Abschnitt 1. Zusätzlich: `players.position`, `team_memberships.position` für „Werte passend zur Position“; `player_numbers` für die Zuordnung beim Import; `@nestjs/throttler` für das Rate-Limit; `csv-import.ts` für den Spielplan.

## 10. Prüfzeilen (Reality rows)

- REALITY: Termintypen ohne Gegner/Ergebnis, `packages/db/src/schema.ts:13` `eventTypeEnum … ["training", "game", "tournament"]`.
- REALITY: kein Offline-Cache, `apps/web/public/sw.js:1` „Kein Cache, kein Offline-Betrieb“.
- REALITY: Schlüssel für Verbandsdaten schon da, `packages/db/src/schema.ts:106` `hockeydataApiKeyEncrypted`.
- REALITY: Modul „Leistungstests“ als `planned` im Katalog, `packages/shared/src/modules.ts` `tests: { … planned: true }`; M15 ergänzt `games` daneben.
- REALITY: vergebbare Aktionen als Positivliste, `packages/shared/src/permissions.ts:122` `GRANTABLE_ACTIONS`.
- REALITY: Position je Team seit M14, `packages/db/src/schema.ts` `team_memberships.position`.

## Fehlerarten

Siehe Tabelle „Ein realistischer Fehlerfall je neuem Weg“. Kritische Lücke ohne Test: keine (jeder Weg hat einen Test in Abschnitt 4).

## Worktree-Parallelisierung

PR A und der Rechenkern aus PR C (`packages/shared/src/stats.ts`, nur reine Funktion mit Testdaten) können parallel entstehen. Live-Seite und Spielbericht hängen an den Tabellen aus PR B und folgen danach.

## Implementation Tasks

1. Migration 0027: Unique-Indizes `events (id, team_id)`, `players (id, club_id)`, `seasons (id, club_id)`; `competitions`, `games`, `game_lineups`, Fremdschlüssel, Modul `games`.
2. API Wettbewerbe und Spiele, Spiel am Termin, Aufstellung, Rechte `game:manage`.
3. `suggestLineup` (shared) mit Tests, Oberfläche Spiel und Aufstellung auf der Terminseite.
4. Migration 0028: `metric_definitions`, `measurements`, `game_events`, `game_event_players`; `seedMetricTemplate` (Verein anlegen, Modul einschalten, erster Katalogaufruf).
5. Katalog-Schema (zod) mit Zyklusprüfung; API Ereignisse (idempotentes `PUT`), Rechte `game:record`.
6. Live-Seite mit `outbox.ts` (`idb-keyval`), Spielbericht, Ergebnis aus Ereignissen.
7. Rechenkern `computeStats` mit Tests; Statistik-Endpunkt, Rechte `stats:view`.
8. Migration 0029: `team_stat_settings`; Seiten Feldspieler, Torhüter, Team; Werte im Spielerprofil; Katalog pflegen (`metric:manage`).
9. Adapter-Schnittstelle und CSV-Spielplan.
10. Datenschutz: Auskunft, Anonymisieren, Löschkonzept, Verarbeitungsverzeichnis, Datenschutzhinweise-Vorlage.
11. E2E inklusive Netz aus und an.

## Ausbaufähigkeit (Grundsatz Nico 16.12.)

| Später | Anknüpfung ohne Verlust |
| --- | --- |
| M16 Leistungstests | `metric_definitions` mit Kategorie `test`, `measurements` mit neuer Spalte `test_day_id` |
| M17 Video I | Marker verweisen auf `game_events.id` und `games.id` |
| M19 Belastung | Art `combine` um `acwr` erweitern; Messungen mit Quelle `device` |
| Auswertungen und Export | Parameter des Statistik-Endpunkts speichern |
| Eiszeit aus Wechseln | neuer Ereignistyp `shift`, Wert `ice_time` wechselt von `recorded` auf eine neue Art |

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope Challenge | 8 Issues, vier Teile, drei Bau-PRs; Anbieter-Adapter und eigene Auswertungen bewusst draußen |
| Architektur | Spiele als eigene Tabelle am Termin; Ereignisse als Rohdaten; Werte als Katalogdaten mit fünf Arten (Form B) |
| Codequalität | ein Rechenkern als reine Funktion, eine Warteschlange, ein Ereignis-Formular |
| Tests | shared, API, E2E mit Netz aus/an, Regression Spieltermine |
| Performance | unkritisch, Rechnen beim Lesen, Grenze wie Kalender |
| Entscheidungen | D3, D4 von Nico entschieden (17.12.), D1, D2 nach Empfehlung |
| /review Eishockey-Statistik (17.12.) | 5 Funde behoben: Matchstrafe löst Überzahl aus, Länge der Verlängerung für Torhüterminuten, gleichzeitige Strafen eigenes Feld statt `strength`, Unentschieden in Bilanz, Standardwerte serverseitig gesperrt |

VERDICT: bereit zum Bau (Teil A zuerst).
