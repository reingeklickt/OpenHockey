# Karrieredatei: Stationen, Statistik, Tests und Erfolge mitnehmen

Die Karrieredatei gehört dem Athleten. Wer den Verein wechselt oder aufhört, lädt sie herunter und gibt sie selbst weiter; Vereine tauschen
nichts direkt aus. Das Format ist offen: Andere Programme dürfen es lesen und schreiben. Plan: [M24](M24-Plan.md).

**Herunterladen:** Athleten und Eltern unter **Mein Konto → Meine Daten**, dort „Karrieredatei“. Hat die Familie kein Konto, lädt ein Admin sie im
Athletenprofil unter „Karriere“ herunter und übergibt sie. Jeder Abruf steht im Audit-Log.

**Einlesen:** an denselben beiden Stellen, durch die Familie oder den Verein (`player:manage`). OpenHockey zeigt zuerst, was die Datei bringt; gespeichert wird erst
mit „Übernehmen“, ganz oder gar nicht. Die Regeln stehen unter [Einlesen](#einlesen).

**Stationen und Erfolge** im Athletenprofil unter „Karriere“ pflegen die Familie oder wer die Stammdaten des Athleten pflegt (`player:manage`). Teams im eigenen
Verein erscheinen dort von selbst.

## Was drin ist

- Stationen: Team, Saison, Zeitraum, Art der Zugehörigkeit und Position
- Statistik je Team und Saison aus beendeten Spielen
- Ergebnisse der Leistungstests mit allen Versuchen
- Erfolge
- Abschnitte früherer Vereine, die hier eingelesen wurden, unverändert

**Nicht enthalten:** Gesundheit, Spielfähigkeit, Wellness, Belastung, Körper- und Vitalwerte, Einschätzungen des Trainerstabs, Videos, Anwesenheit, Gegner,
Namen anderer Personen. Alles, was OpenHockey über einen Athleten speichert, steht in der Auskunft („Daten von …“), nicht in dieser Datei.

Die Datei ist nicht unterschrieben und lässt sich ändern. Wer sie bekommt, behandelt sie als Angabe des Athleten.

## Aufbau (alle Angaben erfunden)

```json
{
  "format": "openhockey-karriere",
  "version": 1,
  "exportedAt": "2027-06-30T10:00:00.000Z",
  "player": { "firstName": "Mia", "lastName": "Beispiel", "birthDate": "2013-03-14" },
  "sections": [
    {
      "id": "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
      "club": "EC Beispiel",
      "updatedAt": "2027-06-30T10:00:00.000Z",
      "stations": [
        { "team": "U15", "season": "2026/27", "from": "2026-08-01", "to": "2027-06-30", "kind": "primary", "position": "defense" },
        { "club": "SC Muster", "team": "U13", "season": "2024/25", "enteredBy": "family" }
      ],
      "metrics": {
        "goals": { "name": "Tore", "unit": null, "valueType": "count", "better": "higher", "standard": true },
        "test_sprint_30": { "name": "Sprint 30 m", "unit": "s", "valueType": "time", "better": "lower", "pick": "best", "decimals": 2, "standard": true }
      },
      "seasonStats": [{ "team": "U15", "season": "2026/27", "position": "defense", "values": { "goals": 7 } }],
      "tests": [{ "metric": "test_sprint_30", "heldOn": "2026-08-25", "attempts": [5.21, 5.18] }],
      "honours": [{ "title": "Meister Landesliga", "season": "2026/27", "team": "U15", "enteredBy": "club" }]
    }
  ]
}
```

- `sections`: ein Abschnitt je Verein, der Angaben erhoben hat. `id` bleibt je Athlet und Verein gleich, `updatedAt` ist der Zeitpunkt der Ausfuhr.
- `stations`: `club` steht nur bei Stationen in anderen Vereinen, die von Hand eingetragen sind. `to` ist der letzte Tag, ohne `to` läuft die Station noch. `kind`: `primary` (Stammteam),
  `secondary` (Zweitteam), `guest` (Gast). `position`: `goalie`, `defense`, `forward`.
- `metrics` beschreibt jeden Wert der Datei. `better`: `higher`, `lower`, `none`. `valueType` sagt, wie der Wert angezeigt wird: `count`, `number`, `time` (Dauer, `unit` sagt `s` oder `min`),
  `percent`, `scale`, `bool`. Unbekannte Arten wie `number` behandeln.
- `standard: true` heißt: Schlüssel aus der Vorlage von OpenHockey, überall gleich gemeint. Bei `false` hat der Verein den Wert selbst angelegt; derselbe
  Schlüssel kann anderswo etwas anderes bedeuten.
- `pick` sagt bei Tests, welcher Versuch zählt: `best`, `avg` (Mittel), `last`, `avg_best2` (Mittel der besten zwei).
- `enteredBy`: von wem ein Eintrag von Hand stammt, `family` oder `club`.
- Fehlt ein Wert, gibt es ihn nicht (zum Beispiel eine Schussquote ohne Schuss). `null` steht nur bei `unit`.

Das maschinenlesbare Schema liegt in [karrieredatei.schema.json](karrieredatei.schema.json). Zusätzlich gilt: Jeder Schlüssel in `values` und jedes `metric` muss in `metrics`
desselben Abschnitts stehen, jede `id` kommt nur einmal vor, alle Daten liegen zwischen Geburtstag und heute (ein Tag Spielraum für Zeitzonen), Zahlen höchstens eine Milliarde (auch negativ), und Texte enthalten kein Nullzeichen.

**Grenzen:** Datei bis 1 MB, 20 Abschnitte, je Abschnitt 200 Stationen, 300 Werte, 100 Statistiken (je Team und Saison), 2.000 Testergebnisse mit je 10 Versuchen und 100 Erfolge.

## Einlesen

- **Person:** Passt das Geburtsdatum nicht, lehnt OpenHockey die Datei ab; der Verein (`player:manage`) kann es ausdrücklich bestätigen. Ein anderer Vorname braucht immer eine
  Bestätigung (Zwillinge), ein anderer Nachname ergibt nur einen Hinweis. Liest der Verein ein, bestätigt er, dass die Familie das wünscht.
- **Abschnitte** erkennt OpenHockey an `id`. Neuer als vorhanden (`updatedAt`): ersetzt, die Vorschau nennt den Stand davor und danach und was wegfällt. Gleich oder älter: bleibt, wie es ist.
  Der Abschnitt des eigenen Vereins wird übersprungen, die Originale sind schon da.
- **Anzeige:** im Athletenprofil je früherem Verein, mit dem Hinweis „nicht geprüft“. Stationen und Erfolge sieht, wer das Profil sieht. Statistik und Tests sehen die Familie und
  wer sie im aktuellen Team sehen darf (`stats:view`, `test:view`), und nur solange der Bereich eingeschaltet ist.
- **Nie verrechnet:** Eingelesene Werte zählen nicht für Teamstatistik, Richtwerte oder Nominierungen.
- **Ändern** lässt sich ein Abschnitt nicht, nur als Ganzes entfernen. Beim Anonymisieren wird er gelöscht.
- **Weitergeben:** Die ganze Karriere muss wieder in eine Datei passen. Wird sie zu groß, lehnt OpenHockey schon das Einlesen ab.

Schnittstelle: `POST /players/{id}/career/import` mit `{ "file": …, "apply": false, "confirmed": [] }`. `apply: false` ist die Vorschau. Sie nennt in `needs`, was beim Übernehmen in `confirmed`
stehen muss (`birthDate`, `firstName`, `family`). Höchstens 20 Aufrufe je Konto in 15 Minuten. `DELETE /players/{id}/career/sections/{id}` entfernt einen Abschnitt.

## Vor dem Löschen

Nach dem Anonymisieren gibt es die Datei nicht mehr. Deshalb erinnert OpenHockey die Familie eines Ehemaligen per E-Mail daran, sie zu laden: einmal von selbst 30 Tage vor
„Löschung fällig“, wenn der Verein eine Frist gesetzt hat, und jederzeit über „Familie erinnern“ unter „Stammdaten“. Die Mail bekommt nur, wer die Datei auch laden darf. Gibt es
niemanden, lädt der Admin sie herunter und übergibt sie. Die E-Mail enthält den Link zum Profil, nicht die Datei.

## Versionen

Neue freiwillige Felder ändern die Version nicht; Programme überlesen, was sie nicht kennen. Eine neue Version gibt es nur, wenn sich die Bedeutung ändert.

## Schlüssel der Vorlage

Diese Schlüssel werden nicht umbenannt und nicht umgedeutet, es können neue dazukommen. In Klammern die Einheit.

<!-- schluessel -->
**Spielwerte:** `gp`, `goals`, `assists`, `points`, `plus_minus`, `pim` (min), `ppg`, `ppa`, `ppp`, `shg`, `sha`, `shp`, `gwg`,
`shots_saved`, `shots`, `shot_pct`, `fo_won`, `fo_lost`, `fo_total`, `fo_pct`, `blocks`, `toi` (min), `g_gp`, `g_gs`, `g_w`, `g_t`,
`g_l`, `g_otl`, `g_min` (min), `g_saves`, `g_ga`, `g_sa`, `g_sv_pct`, `g_gaa`, `g_so`

**Tests:** `test_sprint_ice_fwd` (s), `test_sprint_ice_bwd` (s), `test_agility_ice` (s), `test_sprint_30` (s), `test_shuttle_5_10_5`
(s), `test_broad_jump` (cm), `test_pushups` (Anzahl), `test_pullups` (Anzahl), `test_shuttle_run` (Stufe), `test_plank` (s),
`test_pushups_cadence` (Anzahl), `test_shuttle_300_off` (s), `test_shuttle_300_ice` (s), `test_tech_transition` (Punkte),
`test_tech_edges` (Punkte), `test_tech_puck` (Punkte), `test_tech_skater` (Punkte), `test_tech_goalie` (Punkte), `test_jump_cmj` (cm),
`test_jump_sj` (cm), `test_hop_single` (cm), `test_intermittent_run` (m), `test_squat_3rm` (kg), `test_bench_3rm` (kg),
`test_deadlift_3rm` (kg), `test_core_chain` (s), `test_balance_y` (%), `test_ankle_wall` (cm)
<!-- /schluessel -->
