# Karrieredatei: Stationen, Statistik, Tests und Erfolge mitnehmen

Die Karrieredatei gehört dem Spieler. Wer den Verein wechselt oder aufhört, lädt sie herunter und gibt sie selbst weiter; Vereine tauschen
nichts direkt aus. Das Format ist offen: Andere Programme dürfen es lesen und schreiben. Einlesen kann OpenHockey die Datei noch nicht, das
folgt mit Teil B ([Plan](M24-Plan.md)).

**Herunterladen:** Spieler und Eltern unter **Mein Konto → Meine Daten**, dort „Karrieredatei“. Hat die Familie kein Konto, lädt ein Admin sie im
Spielerprofil unter „Karriere“ herunter und übergibt sie. Jeder Abruf steht im Audit-Log.

**Stationen und Erfolge** im Spielerprofil unter „Karriere“ pflegen die Familie oder wer die Stammdaten des Spielers pflegt (`player:manage`). Teams im eigenen
Verein erscheinen dort von selbst.

## Was drin ist

- Stationen: Team, Saison, Zeitraum, Art der Zugehörigkeit und Position
- Statistik je Team und Saison aus beendeten Spielen
- Ergebnisse der Leistungstests mit allen Versuchen
- Erfolge

**Nicht enthalten:** Gesundheit, Spielfähigkeit, Wellness, Belastung, Körper- und Vitalwerte, Einschätzungen des Trainerstabs, Videos, Anwesenheit, Gegner,
Namen anderer Personen. Alles, was OpenHockey über einen Spieler speichert, steht in der Auskunft („Daten von …“), nicht in dieser Datei.

Die Datei ist nicht unterschrieben und lässt sich ändern. Wer sie bekommt, behandelt sie als Angabe des Spielers.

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

- `sections`: ein Abschnitt je Verein, der Angaben erhoben hat. `id` bleibt je Spieler und Verein gleich, `updatedAt` ist der Zeitpunkt der Ausfuhr.
- `stations`: `club` steht nur bei Stationen in anderen Vereinen, die von Hand eingetragen sind. `to` ist der letzte Tag, ohne `to` läuft die Station noch. `kind`: `primary` (Stammteam),
  `secondary` (Zweitteam), `guest` (Gast). `position`: `goalie`, `defense`, `forward`.
- `metrics` beschreibt jeden Wert der Datei. `better`: `higher`, `lower`, `none`. `valueType` sagt, wie der Wert angezeigt wird: `count`, `number`, `time` (Sekunden),
  `percent`, `scale`, `bool`. Unbekannte Arten wie `number` behandeln.
- `standard: true` heißt: Schlüssel aus der Vorlage von OpenHockey, überall gleich gemeint. Bei `false` hat der Verein den Wert selbst angelegt; derselbe
  Schlüssel kann anderswo etwas anderes bedeuten.
- `pick` sagt bei Tests, welcher Versuch zählt: `best`, `avg` (Mittel), `last`, `avg_best2` (Mittel der besten zwei).
- `enteredBy`: von wem ein Eintrag von Hand stammt, `family` oder `club`.
- Fehlt ein Wert, gibt es ihn nicht (zum Beispiel eine Schussquote ohne Schuss). `null` steht nur bei `unit`.

Das maschinenlesbare Schema liegt in [karrieredatei.schema.json](karrieredatei.schema.json). Zusätzlich gilt: Jeder Schlüssel in `values` und jedes `metric` muss in `metrics`
desselben Abschnitts stehen.

**Grenzen:** Datei bis 1 MB, 20 Abschnitte, je Abschnitt 200 Stationen, 300 Werte, 100 Saisons mit Statistik, 2.000 Testergebnisse mit je 10 Versuchen und 100 Erfolge.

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
