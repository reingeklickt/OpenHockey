# Mitmachen bei OpenHockey

Danke für dein Interesse. Beiträge sind willkommen: Code, Dokumentation, Übersetzungen, Ideen aus dem Vereinsalltag.

## Ablauf

1. Eröffne zuerst ein Issue (Fehler, Idee oder Frage), bevor du größere Änderungen angehst.
2. Forke das Repo, arbeite auf einem eigenen Branch und öffne einen Pull Request gegen `main`.
3. Halte Pull Requests klein und beschreibe, was sich ändert und warum.
4. Neuer Code bekommt Tests. `pnpm test` startet die API- und Paket-Tests (Einrichtung siehe [README](README.md#entwickeln)), `pnpm --filter @openhockey/e2e e2e` die Oberflächentests (siehe [E2E-Tests](docs/E2E-Tests.md)). Beides läuft auch in der CI, dazu ein Geheimnis-Scan mit gitleaks über die ganze Historie (bekannte Testwerte stehen in `.gitleaks.toml`).
5. `pnpm lint` (ESLint) und `pnpm deadcode` (knip) laufen ohne Funde, ebenso `shellcheck -x scripts/*.sh docker/backup/*`, wenn du Skripte änderst. Alles drei prüft auch die CI. Ältere Funde, vor allem `any`, stehen je Datei gezählt in `eslint-suppressions.json`; diese Zahlen sollen nur sinken. Hast du welche behoben, trägt `pnpm lint --prune-suppressions` das aus.

## Bausteine der CI und Images erneuern

Jeder Baustein in `.github/workflows/` steht mit vollem Commit-SHA und der Version als Kommentar da, die Container für ShellCheck und gitleaks mit Digest. Ebenso die Basis-Images in den Dockerfiles und in `docker-compose.yml`. Ausgenommen sind die Testdatenbank `postgres:16` der CI und der Teststand `docker/portainer-stack.yml`, den Dependabot nicht erneuern kann. So ändert ein verschobener Tag nicht unbemerkt, was in unserer CI läuft.

- Dependabot öffnet einmal im Monat je einen gesammelten Pull Request für Actions, npm-Pakete und Images, samt neuem SHA oder Digest (`.github/dependabot.yml`). Große Versionssprünge schlägt es nicht vor. Vor dem Zusammenführen die Versionshinweise lesen und prüfen, ob der SHA zum Tag im Repo des Bausteins gehört.
- Die beiden Container erneuerst du von Hand: Version im `docker run` ändern und den Digest dazu eintragen (`docker buildx imagetools inspect <Image>:<Version>`).
- Neue Bausteine nur mit vollem SHA aufnehmen. `packages/shared/src/ci-pins.test.ts` prüft das.

## Regeln

- Mandantentrennung zwischen Vereinen und der Rechtekern haben Vorrang. Änderungen daran bitte vorab im Issue besprechen.
- Fremddienste (zum Beispiel hockeydata) nur über austauschbare Adapter, Zugangsdaten gehören dem Verein und liegen in dessen Konfiguration. Siehe Abschnitt 5b im [Architektur-Konzept](docs/V1-Architektur-Konzept.md).
- Keine echten personenbezogenen Daten in Issues, Tests oder Beispieldaten. Besonders Kinder und Jugendliche sind zu schützen.
- Sichtbare Texte gehören in die Sprachdateien (`packages/shared/messages/`, Deutsch und Englisch im selben Pull Request), nicht direkt in den Code. Siehe [Mehrsprachigkeit](docs/Mehrsprachigkeit.md).
- Mit deinem Beitrag stimmst du zu, dass er unter der [AGPL-3.0](LICENSE) veröffentlicht wird.
- Jeder Commit trägt eine Sign-off-Zeile (`git commit -s`, ergibt `Signed-off-by: Name <E-Mail>`). Damit bestätigst du das [Developer Certificate of Origin 1.1](https://developercertificate.org/): Du hast das Recht, den Beitrag unter der Projektlizenz einzureichen. So bleibt nachvollziehbar, wer welche Rechte am Code hat.

## Verhalten

Es gilt der [Verhaltenskodex](CODE_OF_CONDUCT.md).
