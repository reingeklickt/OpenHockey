# Mitmachen bei OpenHockey

Danke für dein Interesse. Beiträge sind willkommen: Code, Dokumentation, Übersetzungen, Ideen aus dem Vereinsalltag.

## Ablauf

1. Eröffne zuerst ein Issue (Fehler, Idee oder Frage), bevor du größere Änderungen angehst.
2. Forke das Repo, arbeite auf einem eigenen Branch und öffne einen Pull Request gegen `main`.
3. Halte Pull Requests klein und beschreibe, was sich ändert und warum.
4. Neuer Code bekommt Tests. `pnpm test` startet die API- und Paket-Tests (Einrichtung siehe [README](README.md#entwickeln)), `pnpm --filter @openhockey/e2e e2e` die Oberflächentests (siehe [E2E-Tests](docs/E2E-Tests.md)). Beides läuft auch in der CI.

## Regeln

- Mandantentrennung zwischen Vereinen und der Rechtekern haben Vorrang. Änderungen daran bitte vorab im Issue besprechen.
- Fremddienste (zum Beispiel hockeydata) nur über austauschbare Adapter, Zugangsdaten gehören dem Verein und liegen in dessen Konfiguration. Siehe Abschnitt 5b im [Architektur-Konzept](docs/V1-Architektur-Konzept.md).
- Keine echten personenbezogenen Daten in Issues, Tests oder Beispieldaten. Besonders Kinder und Jugendliche sind zu schützen.
- Mit deinem Beitrag stimmst du zu, dass er unter der [AGPL-3.0](LICENSE) veröffentlicht wird.

## Verhalten

Es gilt der [Verhaltenskodex](CODE_OF_CONDUCT.md).
