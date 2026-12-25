# Testpakete: Tests, Testsets und Richtwerte aus einer Datei

Unter **Tests → Richtwerte → Testpaket einlesen** übernimmt der Verein Tests, Testsets und Richtwerte aus einer JSON-Datei, zum Beispiel
die Vorgaben seines Verbands. Berechtigt ist, wer den Testkatalog pflegt (`metric:manage`: Admin oder eine Gruppe mit dem Recht
„Wertekatalog pflegen“). Vor dem Übernehmen zeigt OpenHockey, was neu ist und was ersetzt wird. Das Paket enthält keine Personendaten.

OpenHockey liefert keine Richtwerte eines Verbands mit. Wer ein Paket weitergibt, klärt vorher, ob er die Werte verbreiten darf.

## Regeln

- **Tests:** Ein neuer Schlüssel legt einen Test an. Gibt es den Schlüssel schon, setzt das Paket nur Kennzeichnung und Alter; Einheit,
  Richtung und Zählregel müssen übereinstimmen, sonst wird das ganze Paket abgelehnt. Schlüssel mit `test_`, `body_`,
  `wellness_`, `load_` oder `vital_` sind für Vorlagen reserviert und gehen nicht für neue Tests. Ausgeblendete Tests werden wieder eingeblendet.
- **Testsets:** Dasselbe Paket noch einmal einlesen ersetzt seine Testsets (über `key`), eigene Testsets bleiben. Auch ein anderes
  Paket mit demselben `key` ersetzt das Testset, deshalb eindeutige Schlüssel wählen.
- **Richtwerte:** Ersetzt werden je Test nur Werte derselben Position und desselben Bereichs. Alles andere bleibt.
- **Mädchen und Frauen:** Werte mit `"variant": "women"` gelten für den Bereich, den der Verein beim Einlesen wählt (z. B. „Mädchen und
  Damen“). Ohne Auswahl bleiben sie weg. Ein Geschlechtsfeld im Profil gibt es nicht.
- Übernommen wird ganz oder gar nicht.
- **Grenzen:** je Paket höchstens 60 Tests, 30 Testsets (je bis 40 Tests) und 2.000 Richtwerte, je Test im Verein höchstens 120 Richtwerte. Dateien bis 2 MB.

## Aufbau (alle Zahlen erfunden)

```json
{
  "format": "openhockey-testpaket",
  "version": 1,
  "name": "Beispielpaket",
  "source": "Woher die Werte stammen",
  "tests": [
    { "key": "beispiel_lauf", "name": "Beispiellauf", "short": "BL", "unit": "s", "valueType": "time", "better": "lower",
      "attempts": 2, "pick": "best", "min": 1, "max": 60, "decimals": 1, "group": "athletic",
      "prescribed": true, "ageFrom": 9, "ageTo": 12 },
    { "key": "test_broad_jump", "existing": true, "prescribed": true, "ageFrom": 9, "ageTo": 12 }
  ],
  "programs": [
    { "key": "kinder", "name": "Beispielset", "ageFrom": 9, "ageTo": 12, "keys": ["beispiel_lauf", "test_broad_jump"], "prescribed": true }
  ],
  "targets": [
    { "test": "beispiel_lauf", "ageFrom": 9, "ageTo": 10, "value": 11, "minValue": 14 },
    { "test": "beispiel_lauf", "variant": "women", "ageFrom": 9, "ageTo": 10, "value": 12, "minValue": 15 }
  ]
}
```

- `valueType`: `time`, `number`, `count`. `better`: `higher`, `lower`. `pick`: `best`, `avg`, `last`, `avg_best2`.
  `group`: `ice`, `athletic`, `endurance`, `strength`, `balance`, `technique`.
- `"existing": true` kennzeichnet einen Test, den der Verein schon hat (auch aus der Vorlage), ohne ihn neu zu beschreiben.
- `prescribed`: vom Verband vorgegeben. `ageFrom` und `ageTo` gehören zusammen; ohne sie passt ein Test zu jedem Alter.
- `value` ist der Zielwert, `minValue` der Mindestwert (optional), `position` optional `all`, `skater` oder `goalie`.

Schnittstelle: `POST /tests/packages` mit `package` (Inhalt der Datei), `womenAreaId` (Bereich für die Werte `women`, optional) und `apply`
(`false` = nur Vorschau, Standard).
