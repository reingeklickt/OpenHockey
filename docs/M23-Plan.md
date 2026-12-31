# M23 Austauschbare Anschlüsse, Verbandsdaten und Spielerpass

Stand: 31.12.2026, Plan aus `/plan-eng-review` gegen main 87b4d3e. Baut auf M15 (Spiele, `GameDataAdapter`), dem Datenimport und den
Fitness-Anbietern (#171) auf. Alle heutigen Wege (Spielplan per CSV, Datenimport, Handeingabe) bleiben und gehen auch ohne Anschluss.

## 1. Auftrag

Nico (31.12.): „Das Tool muss modular sein, sich an verschiedene Schnittstellen anschließen und auch mit mehreren Schnittstellen
kommunizieren können.“ Aktuell ein Modul für hockeydata, künftig ein anderes System; andere Verbände haben ggf. ein eigenes, das ebenfalls
anbindbar sein soll. Von dort sollen Spieler, Leistungsdaten und Lizenznummern kommen.

Zweite Vorgabe (Nico, 31.12.): OpenHockey ist die eigene Lösung in der Mitte und verbindet auch andere Systeme, die ein Verein schon nutzt, etwa für
Leistungsdaten oder Teamorganisation. Der Kern ist deshalb nicht auf Verbände zugeschnitten: Ein Verband ist eine Art von Anschluss unter mehreren.

Ergebnis für den Verein: Der Admin verbindet einen oder mehrere Verbände. Spielplan und Ergebnisse kommen von selbst als Vorschlag, der
Trainerstab übernimmt sie mit einem Tipp. Die Passnummer mit Gültigkeit steht am Spieler und überlebt jeden Wechsel des Verbandssystems.

## 2. Was es schon gibt

| Bereich | Bestand | Lücke |
|---|---|---|
| Adapter für Spiele | `GameDataAdapter` in `apps/api/src/adapters/game-data.ts`, eine Umsetzung (CSV) | `source: "import"` fest im Typ, nur `listFixtures()`, keine Verbindung, kein Abruf |
| Spiele importieren | zweimal: `games.controller.ts` (`importFixtures`) und `data-import/kinds.ts` (`games`) | verschiedene Regeln für „dasselbe Spiel“; eine dritte Fassung droht |
| Herkunft am Spiel | `games.source`, `games.external_id`, eindeutig je Verein | nur eine Kennung je Spiel, CHECK `source IN ('manual','import')` |
| Abruf bei Fremddiensten | `fitness-sync.ts` (Belegen über `next_sync_at`, `reauth`/`unavailable`, erneute Prüfung unter Sperre) | hängt an Spielern und Einwilligungen, nicht am Verein |
| Zugangsdaten | `encryptSecret`/`decryptSecret` (AES-256-GCM), Muster `fitness_providers` | `club_settings.hockeydata_*` ist angelegt, aber von keinem Code benutzt und kennt nur ein System |
| Erweiterungen | eigene Dienste, nur lesend (`docs/Erweiterungen.md`) | dürfen nichts schreiben, also kein Weg für Verbandsdaten |
| Pass- oder Lizenznummer | nur Trainerlizenzen in `person_profiles.licenses` | am Spieler fehlt sie |

## 3. Was wir über hockeydata wissen

Gelesen in der öffentlichen Beschreibung (apidocs.hockeydata.net, 31.12.2026):

- Ein Schlüssel für Apps kommt nur mit **schriftlicher Bestätigung der Liga oder des Verbands** und ist an die Adresse der Webseite gebunden.
- Beschrieben sind Bausteine für Webseiten. Der Spielplan nennt Spiel-ID, Datum, Uhrzeit, beide Teams, Tore, Spielort und Liga und lässt sich
  nach Division und Team filtern. Die Spielerliste nennt Name, Rückennummer, Position, Größe, Gewicht und Schusshand.
- **Passnummer und Geburtsdatum stehen nicht in der Spielerliste.** Der Aufbau der Antworten ist nicht beschrieben.
- Ob ein Server (statt eines Browsers) abrufen und speichern darf, steht nirgends. Das muss die Bestätigung ausdrücklich erlauben.
- Der deutsche Verband hat angekündigt, sein System zur Saison 2027/28 zu wechseln, auch das Passwesen. Eine Schnittstelle für Vereine
  im neuen System ist nicht bekannt.
- Für sein Statistiksystem nennt der Anbieter außerdem eine dokumentierte JSON/XML-Schnittstelle. Die Dokumentation ist nicht öffentlich; bei der Anfrage
  nach dem Schlüssel gleich mit anfordern. Einen Testzugang oder Testschlüssel gibt es öffentlich nicht (Suche vom 31.12.2026).
- **Passwesen je Landesverband verschieden:** In Bayern laufen Anträge per E-Mail, Pässe kommen als PDF, Kader mit Passnummern gehören in ein Onlineportal des
  Verbands; Nordrhein-Westfalen arbeitet mit Formularen. Teil A setzt deshalb kein bestimmtes System voraus.
- **Vereinsportal von hockeydata** (öffentliche Seiten, 31.12.2026, ohne Anmeldung gelesen): Vereine pflegen dort ihre Spieler, Lizenzen, Transfers und
  Kaderlisten; Name und Geburtsdatum sind Pflicht. Dort liegen also am ehesten die Lizenzdaten. Eine Schnittstelle oder ein Export
  wird nicht erwähnt, ebenso wenig, welche Verbände das Portal nutzen. Ob eine Passnummer und ein Datei-Export vorhanden sind, zeigt nur ein Blick mit Vereinszugang.

Folgen: OpenHockey meldet sich nie mit dem Portal-Zugang eines Vereins an und liest keine Portalseiten aus: Das Passwort gehört einer Person, der Zugang reicht
weiter als nötig, und jede Änderung der Seite bräche den Abruf. Bietet das Portal eine Datei an, liest der CSV-Bereich „Spielerpässe“ sie ein; Name und
Geburtsdatum reichen dort für die Zuordnung. Passnummern kommen vorerst per Datei oder Hand. Über die Webseiten-Bausteine lassen sich Spieler nur über Name und Nummer vorschlagen, nie sicher zuordnen.

## 4. Umfang (Scope Challenge)

| Teil | Inhalt | Wartet auf |
|---|---|---|
| A Spielerpass | Tabelle, Anzeige, Pflege, CSV-Bereich „Spielerpässe“ | nichts |
| B Anschluss-Kern | Verbindungen je Verein, Zuordnung der Teams, Abruf, Vorschläge für Spiele, Einstellungen, Nachbau eines Anbieters für Tests | nichts |
| C Modul hockeydata | Umsetzung der Schnittstelle aus Teil B, Zuordnung der Spieler | Schlüssel, Bestätigung der Liga und echte Beispielantworten (D1) |

Je Teil ein PR, geschätzt 18 (A), 24 (B) und 8 Dateien (C) `[estimated]`. Teil B wird erst mit Teil C oder einem anderen echten Anschluss für
Vereine sichtbar: Das Modul ist normal eingetragen (Standard aus), lässt sich aber erst einschalten, wenn mindestens ein Anbieter eingebaut ist.
Tests hängen ihren Nachbau in dieselbe Liste ein. (`planned` ginge nicht: Geplante Module sind nie aktiv, ihre Seiten antworten immer mit 404.)

**Kleinere Anordnung geprüft:** Teil B und C in einem PR spart keinen Baustein und hält den Kern auf, bis ein Schlüssel da ist. Eine Tabelle
für alle Zuordnungen (`kind`, `id`) spart zwei Tabellen, verliert aber die Fremdschlüssel, die Vereine voneinander trennen.

## 5. Aufbau

```
 hockeydata      künftiges System     System eines anderen Verbands
     │                  │                        │
 ┌───┴──────────────────┴────────────────────────┴───┐
 │ ConnectionProvider (eine Datei je Anbieter)      │  übersetzt in ein neutrales Format,
 │ apps/api/src/adapters/connections/<id>.ts         │  verwirft fremde Personen
 └───────────────────────┬───────────────────────────┘
                         │ RemoteGame[], RemotePlayer[]
 connection-sync.ts      ▼
   Verbindung belegen (next_sync_at) → abrufen → vergleichen → Vorschlag speichern
                         │
                         ▼
 connection_game_links (Eingang)  ──„Übernehmen“──▶  game-import.ts ──▶ events, games, competitions
                                                          ▲
              CSV-Spielplan, Datenimport ─────────────────┘  (derselbe Weg)
```

```ts
interface ConnectionProvider {
  readonly id: string;                       // "hockeydata"
  readonly credentials: z.ZodType;           // Felder für die Einstellungen
  readonly needsApproval: boolean;           // schriftliche Bestätigung nötig (Liga, Verband)
  listTeams(c: Credentials, scope: string): Promise<RemoteTeam[]>;
  readonly read: {                           // fehlt ein Eintrag, kann der Anbieter diese Datenart nicht
    games?(c: Credentials, team: RemoteTeamRef): Promise<RemoteGame[]>;
    players?(c: Credentials, team: RemoteTeamRef): Promise<RemotePlayer[]>;
  };
}
```

`RemoteGame`: Kennung, Beginn als Zeitpunkt, `timeConfirmed`, Gegner, heim/auswärts/neutral, Ort, Wettbewerb, Status (geplant, beendet,
abgesagt), Tore, Verlängerung/Penalty. Ein Ende liefert der Verband nicht: Neue Spiele bekommen `DEFAULT_GAME_MINUTES`, verlegte behalten ihre Dauer.
`RemotePlayer`: Kennung, Name, Nummer, Position. Geprüft mit Zod in `packages/shared/src/connections.ts`; was nicht passt, wird Fehler
`unavailable`, nie ein halber Datensatz.

**Erweitern ohne Umbau:** Weitere Datenarten (Termine, Leistungsdaten) kommen als neuer Eintrag in `read` mit eigenem neutralem Format, eigenem Eingang
und eigener Voraussetzung (Modul, Einwilligung) dazu. Schreiben nach außen bekäme einen zweiten Block `write`; in M23 gibt es ihn nicht. Verbindung,
Schlüssel, Abruf-Takt und Fehlerzustände sind für alle gleich. Gebaut wird in M23 nur, was Spiele und Spieler brauchen.

| Art des Anschlusses | Stand der Prüfung | Richtung | Folge |
|---|---|---|---|
| Verbandssystem | Abschnitt 3 | lesen | Teil B und C |
| Leistungsdaten-System des Vereins | Export-Schnittstelle (OData) mit technischem Benutzer, wird je Kunde vom Anbieter freigeschaltet; Datenarten nicht beschrieben; der Benutzer sieht alles ohne Rollenfilter | lesen | eigener Plan mit Datenschutzprüfung: nur nötige Endpunkte, Gesundheits- und Leistungsdaten nur mit Einwilligung je Spieler |
| Team-Organisation | keine offizielle Schnittstelle gefunden; Kalender-Abo laut Anbieter im Bezahltarif, CSV-Export dort nur für Kassendaten | lesen | Termine per Kalender-Abo, ohne Zusagen; Mitglieder per Datenimport |

Überall gilt: kein Anmelden mit dem Passwort einer Person, kein Auslesen von Webseiten.

**Zweite Form geprüft (design-twice): Anschluss als eigener Dienst**, der wie eine Erweiterung über HTTP schreibt.

| | Datei im Projekt (gewählt) | Eigener Dienst |
|---|---|---|
| Neuer Verband | ein PR mit einer Datei und Tests | jeder kann ihn ohne PR betreiben |
| Schreibrechte von außen | keine | neue, aus dem Internet erreichbare Schreib-Schnittstelle, eigene Sicherheitsprüfung |
| Betrieb | nichts Zusätzliches | weiterer Container je Verband |

Gewählt ist die Datei im Projekt: gleiches Muster wie `fitness-cloud.ts`, kleinste Angriffsfläche. Das neutrale Format bleibt dabei die
Grenze; ein späterer Dienst kann als weiterer Provider andocken, ohne dass sich Kern oder Daten ändern.

## 6. Datenmodell

Migrationen ab 0060 (0059 gehört zum Vereinsauftritt). Alle Tabellen mit `club_id` und zusammengesetzten Fremdschlüsseln.

`player_passes` (Teil A): `id`, `club_id`, `player_id`, `association` (Text, z. B. Name des Verbands), `number` (Text, führende Nullen bleiben),
`valid_from`, `valid_to` (null = unbefristet, CHECK), `updated_by`, `updated_at`. Eindeutig `(club_id, lower(association), lower(number))`; eine Verlängerung mit gleicher Nummer ändert die Gültigkeit in derselben Zeile. Bereits
benutzte Verbandsnamen werden zur Auswahl angeboten, damit nicht Kürzel und voller Name nebeneinander stehen.
Der Status (gültig, läuft in 30 Tagen ab, abgelaufen, fehlt) wird gerechnet, nicht gespeichert. Mehrere Pässe je Spieler sind möglich (zwei
Verbände, neue Nummer). **Keine Verbindung zum Anbieter:** Der Pass gehört dem Spieler und übersteht den Wechsel des Systems.

`connections` (Teil B): `id`, `club_id`, `provider`, `name`, `credentials_enc`, `approved_on` (Tag der schriftlichen Bestätigung,
Pflicht zum Einschalten, wenn der Anbieter `needsApproval` verlangt), `enabled`, `next_sync_at`, `last_sync_at`, `last_error` (`reauth` | `unavailable`). **Kein Unique auf
`(club_id, provider)`:** Zwei Verbände können dasselbe System mit eigenem Schlüssel nutzen.

`connection_team_links`: `connection_id`, `team_id`, `remote_competition_id`, `remote_team_id`, `label`. Ein Team hat mehrere (Liga, Pokal).
Teams gelten je Saison, also auch die Zuordnung; der Saisonwechsel weist darauf hin.

`connection_game_links`: `connection_id`, `remote_game_id`, `team_id` (zusammen Primärschlüssel: Spielen zwei eigene Teams gegeneinander, braucht jedes
seinen Eintrag), `game_id` (null, solange nicht übernommen), `accepted` (jsonb, zuletzt übernommener Stand), `proposal_kind`
(`new` | `link` | `changed` | `cancelled` | `missing`), `proposal` (jsonb, neuer Stand; leer bei `missing`), `dismissed_kind` und `dismissed` (abgelehnt), `seen_at`.
Wird das Spiel in OpenHockey gelöscht, wird `game_id` null und der letzte Stand gilt als abgelehnt, damit es nicht von selbst wiederkommt.
Übernommene Spiele haben `source='import'` und `external_id=null`; die Herkunft steht nur im Link. Der CHECK bleibt unverändert.
JSON passt hier, weil jeder Stand immer als Ganzes geschrieben und verglichen wird. Ein Spiel darf Links zu mehreren Verbindungen haben,
wichtig im Übergang zwischen zwei Systemen.

`connection_player_links` (Teil C): `connection_id`, `player_id`, `remote_player_id`, eindeutig in beide Richtungen.

`club_settings.hockeydata_*`: Kein Code schreibt oder liest die Spalten. Sie bleiben in M23 unverändert im Schema (als veraltet
markiert) und werden eine Version später samt Eintrag in `club-file.ts` gelöscht. Sonst scheitert nach einem Zurückgehen auf 0.12 jedes Lesen der
Einstellungen. Nur aus dem Code nehmen geht nicht: Die nächste erzeugte Migration würde sie dann löschen.

## 7. Ablauf und Regeln

```
Abruf je Verbindung (alle 6 Stunden, „Jetzt abrufen“ höchstens alle 10 Minuten)
  ├─ Modul aus, Verbindung aus, Bestätigung fehlt ─────────▶ nichts abrufen
  ├─ 401/403 ─▶ last_error=reauth, in 24 h erneut, Hinweis an Admins
  ├─ Netz, 5xx, unerwartete Antwort ─▶ unavailable, in 1 h erneut, Daten bleiben
  └─ Antwort gültig ─▶ je Spiel vergleichen
        ├─ unbekannt, ähnliches Spiel vorhanden ─▶ Vorschlag „verknüpfen“ (Trainer wählt)
        ├─ unbekannt ────────────────────────────▶ Vorschlag „neues Spiel“
        ├─ gleich wie accepted oder dismissed ───▶ nichts
        ├─ anders ───────────────────────────────▶ Vorschlag „geändert“ (ersetzt den alten)
        ├─ abgesagt ─────────────────────────────▶ Vorschlag „beim Verband abgesagt“
        └─ fehlt in einer nicht leeren Antwort ──▶ Vorschlag „beim Verband nicht mehr gelistet“
```

1. **Der Abruf ändert nie Termine oder Spiele.** Er schreibt nur in den Eingang. Übernehmen ist ein Klick mit Person und Protokoll (D2).
2. **Übernehmen prüft erneut:** Zeile gesperrt, Vorschlag noch derselbe (sonst 409 mit neuem Stand), Rechte `game:manage` und
   `event:create` bzw. `event:update` für das Team. Zweimal tippen ergibt ein Spiel.
3. **Von Hand Geändertes gewinnt.** Weicht ein Feld im Termin von `accepted` ab, zeigt der Vorschlag beide Werte, das Feld ist nicht vorgewählt.
4. **Ergebnisse** füllen nur Spiele ohne Ereignisse und ohne Endstand. Live Erfasstes wird nie überschrieben.
5. **Nie automatisch absagen oder löschen.** „Abgesagt“ führt zur normalen Absage des Termins, die eine Person auslöst. Eine leere Antwort gilt als
   Störung, nicht als „alle Spiele weg“.
6. **Eine Nachricht statt vieler:** Neue Spiele melden wie der CSV-Import einmal. Mehrere Änderungen in einem Schritt ergeben je Person eine
   Sammelnachricht; dafür gibt `updateEvent` die Angaben zurück, der Aufrufer verschickt.
7. **Zeitzone:** Der Provider liefert einen Zeitpunkt. Angaben ohne Zone gelten in der Zone des Vereins, umgerechnet mit `localToUtc`.
8. **Zwei Verbindungen, ein Spiel:** Namen der Gegner schreiben sich je System anders („1b“, „Ib“), ein sicheres Erkennen gibt es nicht. Hat das Team am
   selben Tag schon ein Spiel oder in ±7 Tagen eines mit ähnlichem Gegner, heißt der Vorschlag „möglicherweise vorhanden“. Er ist von
   „Alle neuen übernehmen“ ausgenommen, der Trainer wählt das Spiel zum Verknüpfen oder legt bewusst ein neues an.
9. **Turniere:** Mehrere Spiele teilen einen Termin. Eine geänderte Uhrzeit ändert nur `games.starts_at` dieses Spiels (`checkStart`), nie den Termin.
   Liegt sie außerhalb des Turniers, kommt eine Meldung statt einer Änderung.
10. **Uhrzeit offen** (`timeConfirmed=false`): Die Uhrzeit ist nicht vorgewählt; ohne eingetragene Uhrzeit lässt sich das Spiel nicht übernehmen.

## 8. API und Oberfläche

- `POST /players/:id/passes`, `PUT/DELETE /players/:id/passes/:passId`, gelesen wird mit dem Profil; CSV-Bereich `passes` in `data-import/kinds.ts` (Name, Geburtsdatum, Verband, Nummer, von, bis).
- `GET/POST/PATCH/DELETE /club/connections[/:id]`, `GET …/:id/teams?competition=`, `PUT …/:id/team-links`, `POST …/:id/sync`.
- `GET /teams/:id/game-proposals`, `POST /game-proposals/apply` (Liste mit Stand), `POST /game-proposals/dismiss`.
- Spielerprofil: Abschnitt „Spielerpass“. Kader: Hinweis bei „fehlt“ oder „abgelaufen“, sonst nichts.
- Einstellungen → „Anschlüsse“: Liste der Verbindungen, letzter Abruf, Fehler mit nächstem Schritt.
- Spiele: Leiste „3 Vorschläge vom Verband“, darunter Liste mit alt und neu, „Alle neuen übernehmen“.
- Texte in `de.json` und `en.json`, Gestaltung nach DESIGN.md.

**Rechte:** Pässe pflegen `player:manage`; Nummer sehen diese Personen, der Trainerstab des Teams und die Familie selbst, nie andere Familien.
Verbindungen nur `club:settings`. Modul `connections`: Standard aus. Jede Datenart braucht ihr eigenes Modul, Spiele also `games`. Der Spielerpass gehört zum Kern.

## 9. Sicherheit und Datenschutz

- Feste Adressen je Provider im Code, `redirect: "error"`, Zeitlimit 15 s, Antwort höchstens 5 MB. Kein freies Adressfeld für Admins;
  braucht ein Anbieter später eine Adresse je Kunde, prüft der Provider sie gegen seine festen Domains.
- Schlüssel verschlüsselt, in der Oberfläche nur maskiert, nie im Protokoll. Antworten kommen nicht ins Log.
- Zum Anbieter gehen Schlüssel, Division und Team, keine Personendaten.
- Provider geben nur eigene Spieler weiter. Gegner bleiben Teamnamen.
- Anonymisieren löscht Pässe und Zuordnungen, die Auskunft enthält beide. Abgelaufene Pässe löscht der Löschlauf nach 365 Tagen
  (`spielerpass` im Löschkonzept, geprüft in `docs-sync.test.ts`).
- Verbindung entfernen löscht Schlüssel, Zuordnungen und offene Vorschläge; übernommene Spiele bleiben.
- Testverein-Datei: `player_passes` ja (erfundene Nummern), `connections` und `connection_*` nein (`NOT_IN_FILE`).
- Unterlagen: Verarbeitungsverzeichnis, Dienstleister, Datenschutzhinweise, Löschkonzept.

## 10. Funde der Prüfung

**Umfang**
- F1 `[CRITICAL] (9/10)` Auftrag „Lizenznummern von hockeydata“: Die beschriebene Spielerliste enthält keine. Lösung: Teil A unabhängig vom Anschluss.
- F2 `[CRITICAL] (9/10)` Ohne Schlüssel und Beispielantworten wäre das Modul geraten, denn der Aufbau der Antworten ist nicht beschrieben. Lösung: D1.

**Architektur**
- F3 `[CRITICAL] (9/10)` `packages/db/src/schema.ts:123` `hockeydataApiKeyEncrypted` lässt nur ein System je Verein zu. Lösung: `connections`.
- F4 `[CRITICAL] (9/10)` `schema.ts`, `games.externalId`: eine Kennung je Spiel. Beim Systemwechsel überschriebe das neue System das alte oder
  legte doppelte Spiele an. Lösung: `connection_game_links`.
- F5 `[CRITICAL] (8/10)` `events.controller.ts:276-284` verschickt bei geänderter Zeit, Ort oder Teilgruppe künftiger Termine Nachrichten. Ein
  automatischer Abruf mit falschen Daten schriebe allen Familien, und das ist nicht rückholbar. Lösung: Eingang mit Vorschlägen (D2).
- F6 `[INFORMATIONAL] (8/10)` Spalten `hockeydata_*` sofort löschen bricht den Rückweg auf 0.12. Lösung: eine Version später.

**Code**
- F7 `[INFORMATIONAL] (9/10)` `games.controller.ts:162-189` und `data-import/kinds.ts` (`games`) legen Spiele getrennt an. Die erste erkennt nur
  dieselbe Kennung, die zweite auch Team, Tag und Gegner. Lösung: gemeinsames `apps/api/src/game-import.ts` (erkennen, anlegen, Wettbewerbe) mit
  drei Aufrufern. Meldungen bleiben bei den Aufrufern. Gewollte Änderung: Auch der CSV-Spielplan erkennt dann Spiele ohne Kennung und legt sie nicht doppelt an.
- F8 `[INFORMATIONAL] (8/10)` Das Ändern eines Termins steckt in `events.controller.ts` (`update`). „Übernehmen“ braucht dieselben Regeln für Halle,
  Turnierzeiten und Nachrichten. Lösung: `updateEvent(tx, …)` mit **Prüfungen und Schreiben zusammen** herauslösen (abgesagt, Halle, Zeitraum, archiviertes Team liegen
  heute vor der Transaktion), Termin darin gesperrt gelesen. Verhalten der Oberfläche unverändert.
- F9 `[INFORMATIONAL] (7/10)` `CloudAuthError`/`CloudUnavailableError` liegen im Fitness-Adapter. Lösung: nach `adapters/errors.ts`, beide nutzen sie.

**Zweite Prüfung (unabhängiger Durchgang, gleiches Modell):** acht weitere Funde, sieben zum Anschluss-Kern, einer zum Datenmodell.
Alle sind eingearbeitet: Turniere (Regel 9), Spiele eigener Teams gegeneinander, ungenaue Gegnernamen (Regel 8), Modul statt `planned`,
Zustände im Eingang, Grenze von `updateEvent`, fehlendes Ende und offene Uhrzeit (Regel 10), Verlängerung von Pässen und veraltete Spalten.

**Leistung**
- F10 `[INFORMATIONAL] (7/10)` Der Vergleich je Spiel darf nicht einzeln abfragen. Lösung: Links und Spiele eines Teams in je einer Abfrage, Anfragen
  an den Anbieter nacheinander. Größenordnung: rund 15 Teams mit je 40 Spielen `[estimated]`.

## 11. Tests

```
CODE                                                   ABLÄUFE
game-import.ts                                         Admin verbindet Verband
 ├ [★★★] CSV: neu/vorhanden/Fehler  m15c.test.ts:177    ├ [GAP] [→E2E] (browser) Schlüssel, Team zuordnen, abrufen
 ├ [GAP] CRITICAL gleiche Ergebnisse beider Wege        ├ [GAP] falscher Schlüssel: Meldung mit nächstem Schritt
 └ [GAP] Treffer ohne Kennung, zwei Spiele am Tag       └ [GAP] ohne Bestätigung lässt sich nichts einschalten
connection-sync.ts                                    Trainer übernimmt Vorschläge
 ├ [GAP] neu, geändert, gleich, abgelehnt, fehlt        ├ [GAP] [→E2E] (browser) Vorschlag → Spiel im Kalender
 ├ [GAP] leere Antwort ändert nichts                    ├ [GAP] zweimal tippen, zwei Trainer gleichzeitig
 ├ [GAP] 401, 5xx, Zeitlimit, unerwartete Antwort       ├ [GAP] veralteter Vorschlag → 409 mit neuem Stand
 ├ [GAP] zwei Läufe gleichzeitig                        └ [GAP] von Hand geänderte Uhrzeit bleibt
 └ [GAP] zwei Verbindungen, ein Spiel                  Spielerpass
updateEvent()                                           ├ [GAP] fremde Familie sieht keine Nummer
 └ [★★★] Termin ändern, Nachrichten (vorhandene Tests)  ├ [GAP] Anonymisieren, Auskunft, Löschfrist
Vereine getrennt: [GAP] fremde Verbindung → 404          └ [GAP] CSV zweimal einlesen legt nichts doppelt an
```

Dazu aus der zweiten Prüfung, alle [GAP]: Turnierspiel verlegt (Termin bleibt), zwei eigene Teams gegeneinander, „1b“ gegen „Ib“ am selben Tag,
abgelehntes „nicht mehr gelistet“ kommt nicht wieder, gelöschtes Spiel kommt nicht wieder, zehn Änderungen ergeben eine Nachricht, offene Uhrzeit.

Neue Dateien: `m23-pass.test.ts`, `m23-connections.test.ts`, `adapters/connections/hockeydata.test.ts` (Teil C, mit echten, anonymisierten Antworten),
E2E `verbandsdaten.spec.ts`. Der Nachbau des Anbieters ist ein kleiner HTTP-Server im Test, wie bei `fitness-cloud.test.ts`.
**Regression (Pflicht):** Vor dem Zusammenlegen in F7 und F8 laufen die vorhandenen Tests zu CSV-Spielplan, Datenimport und Terminänderung
unverändert grün, danach ebenso.

## 12. Was schiefgehen kann

| Weg | Störung | Verhalten | Sichtbar |
|---|---|---|---|
| Abruf | Anbieter ändert das Format | `unavailable`, Daten bleiben | Einstellungen, nach 3 Tagen Hinweis an Admins |
| Abruf | Schlüssel gesperrt | `reauth` | Hinweis an Admins |
| Vergleich | Spiel verlegt und von Hand geändert | beide Werte, nichts vorgewählt | Vorschlag |
| Übernehmen | Team inzwischen archiviert | 409 | Meldung |
| Systemwechsel | altes und neues System gleichzeitig aktiv | „möglicherweise vorhanden“, nie im Sammelschritt | Vorschlag |

Keine offene Lücke: Jeder Weg hat einen geplanten Test und eine sichtbare Meldung.

## 13. Nicht im Umfang

- Spielberichte und Statistiken Spieler für Spieler: erst, wenn echte Antworten zeigen, was geliefert wird. `game_events.source` erlaubt `import` schon.
- Anschlüsse für Leistungsdaten und Team-Organisation: eigene Pläne, sobald ein Verein Zugang hat (Abschnitt 5). Der Kern ist darauf vorbereitet.
- Daten an den Verband oder ein anderes System senden (Meldungen, Passanträge): eigene Freigabe und eigene Prüfung.
- Anschluss als eigener Dienst mit Schreibrecht: siehe Abschnitt 5.
- Öffentlicher Liveticker und Mitgliedermeldung an den Sportbund: eigene Vorhaben.
- Sperre in der Aufstellung bei fehlendem Pass: erst Hinweis im Kader, Regeln der Verbände unterscheiden sich.

## 14. Entscheidungen

| Nr. | Frage | Empfehlung | Stand |
|---|---|---|---|
| D1 | Womit beginnen, solange kein Schlüssel da ist? | Spielerpass und Anschluss-Kern jetzt, hockeydata-Modul mit echtem Schlüssel | entschieden 31.12.2026: wie empfohlen |
| D2 | Änderungen vom Verband automatisch übernehmen? | als Vorschlag, der Trainerstab bestätigt | entschieden 31.12.2026: wie empfohlen |

Neue Abhängigkeiten: keine.

Größe eines Teils (über 8 Dateien) ist bewusst: Ein neuer Bereich berührt Schema, API, Seiten, Texte und Datenschutz-Unterlagen.

## 15. Aufgaben

- [x] **T1 (P1)** Teil A, gebaut am 31.12.2026 (eigenes Recht `pass:view`, damit Gruppen mit Blick ins Profil wie die Physiotherapie keine Pässe sehen; „fehlt“ im Kader nur in Teams, die Pässe pflegen): `player_passes`, Profil, Kaderhinweis, CSV-Bereich, Auskunft, Anonymisieren, Löschfrist (F1)
      Spalten vorher mit einer Beispieldatei aus dem Vereinsportal abgleichen, falls es einen Export gibt (nur Kopfzeile, keine echten Personen)
- [x] **T2 (P1)** Teil B, gebaut am 31.12.2026: `game-import.ts` mit Regressionstests, CSV-Wege umstellen (F7)
- [x] **T3 (P1)** Teil B, gebaut am 31.12.2026: `updateEvent()` und `adapters/errors.ts` herauslösen (F8, F9)
- [x] **T4 (P1)** Teil B, gebaut am 31.12.2026: Tabellen, Provider-Schnittstelle, Abruf, Vergleich, Eingang (F3, F4, F5, F10)
- [x] **T5 (P1)** Teil B, gebaut am 31.12.2026: Einstellungen „Anschlüsse“, Vorschläge unter „Spiele“, Datenschutz-Unterlagen
- [ ] **T6 (P1)** Teil C: Provider hockeydata, Zuordnung der Spieler, nach D1 (F2)
- [ ] **T7 (P2)** Version danach: Spalten `hockeydata_*` löschen (F6)

Abweichungen beim Bauen von Teil B (Migration 0062):

- `connection_game_links` hat eine eigene `id`; Verbindung, Kennung und Team sind zusammen eindeutig. So bleibt die Adresse eines Vorschlags kurz.
- „Verknüpfen“ ist kein gespeicherter Zustand. Ähnliche Spiele werden beim Anzeigen gesucht, sonst zeigte der Eingang veraltete Treffer.
- Jeder Vorschlag trägt einen Fingerabdruck seines Stands. Wer etwas übernimmt, das sich inzwischen geändert hat, bekommt den neuen Stand gezeigt.
- Der Bereich lässt sich erst einschalten, wenn ein Anbieter eingebaut ist; bis dahin steht er als geplant da.
- Ein Anschluss per Kalender-Abo ist nicht dabei: Er bräuchte frei eingetragene Adressen, und die Adressen der Anbieter sind bewusst fest (Abschnitt 9).

Reihenfolge: T1 ist unabhängig und kann parallel zu T2 und T3 laufen. Danach T4, T5, T6.

## 16. Abgleich mit dem Bestand

```
REALITY: premise-table pass hockeydata-Felder sind angelegt und nur in Schema und Vereinsdatei genannt packages/db/src/schema.ts:123
REALITY: already-done pass Adapter für Spiele gibt es, aber nur für CSV apps/api/src/adapters/game-data.ts:25
REALITY: surface-check finding Zwei getrennte Wege legen Spiele an apps/api/src/games.controller.ts:151
REALITY: binding-decisions pass Fremddienste nur über austauschbare Adapter docs/V1-Architektur-Konzept.md:85
REALITY: numbers pass Mengen sind als geschätzt gekennzeichnet docs/M23-Plan.md:61
REALITY: deferred-asks pass Sicherheitsgrenze für schreibende Erweiterungen bleibt bestehen docs/Erweiterungen.md:14
REALITY: pr-count pass Drei PRs, einer je Teil docs/M23-Plan.md:61
```

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | CLEAR (PLAN) | 10 Funde, alle eingearbeitet, beide Entscheidungen getroffen |
| Outside Voice | in `/plan-eng-review` | unabhängige zweite Sicht | 1 | CLEAR | 8 Funde, alle eingearbeitet |
| CEO Review | `/plan-ceo-review` | Umfang | 0 | — | — |
| Design Review | `/plan-design-review` | Oberfläche | 0 | — | — |

**OUTSIDE COVERAGE:** Zweite Sicht durch ein eigenes Modell derselben Familie; ein anderes KI-System war nicht verfügbar.

**VERDICT:** Teil A und B sind gebaut. Teil C wartet auf Schlüssel, Zustimmung der Liga und echte Beispielantworten.

NO UNRESOLVED DECISIONS
