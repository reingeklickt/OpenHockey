# Testverein aus einer Datei

OpenHockey wird ohne Testdaten installiert. Den Testverein liest man bei Bedarf aus einer Datei ein: beim ersten Öffnen einer leeren Installation
(Einrichtung, siehe [Betrieb.md](Betrieb.md#ersten-verein-anlegen)) oder später als Admin unter **Einstellungen → Testverein**. Die fertige Datei liegt in
[testdaten/testverein.json](../testdaten/testverein.json); sie steckt nicht in den Docker-Images.

Aus der Datei entsteht ein kompletter Verein mit erfundenen Personen: Teams, Spieler,
Eltern, Trainerstab, Termine, Zusagen, Anwesenheit, Spiele mit Statistik, Leistungstests, Mitteilungen und mehr. Der mitgelieferte Verein
„EC Talsee Falken“ zeigt **zwei Saisons**: 2025/26 mit allen Ergebnissen und archivierten Teams, 2026/27 mit Ergebnissen bis heute und dem
restlichen Spielplan. Dazu gehören zwei Eisflächen (Nordhalle und Südhalle), Zugänge und Abgänge in der Wechselfrist, Trainer mit Lizenzen,
Eltern für den Nachwuchs, Dienste bei allen Heimspielen sowie allgemeine und individuelle Trainingspläne. Die Wechselfrist
(1. Juni bis 31. August) ist ein erfundenes Beispiel, keine Vorgabe eines Verbands. Gedacht zum Ausprobieren und
Vorführen, ohne Zugriff auf den Server.

1. Datei auswählen. OpenHockey prüft sie und zeigt, was darin steckt. Angelegt ist noch nichts.
2. Ein Passwort für alle Testkonten festlegen (mindestens 10 Zeichen) und „Testverein anlegen“ wählen.
3. In den Einstellungen: abmelden und mit einem der angezeigten Konten anmelden. Bei der Ersteinrichtung direkt „Als … anmelden“ wählen.

## Regeln

- Der Testverein ist immer ein **neuer, eigener Verein**. Der eigene Verein und seine Personen bleiben unberührt. Gibt es den Namen oder eines
  der Konten schon, wird nichts angelegt.
- **Nur erfundene Personen:** Alle Adressen müssen auf `.test`, `.example` oder `.invalid` enden. Diese Endungen gibt es im Netz nicht.
  E-Mail und Push sind bei den Testkonten aus, auch automatische Hinweise. Nur wer sie im Testverein selbst einlädt, löst eine Mail aus.
- **Nie enthalten** sind Passwörter, Einwilligungen, Verletzungen und Behandlungen, Spielfähigkeit, Kontaktfreigaben, Protokolle, Bilder und Videos.
  Die mitgelieferte Datei enthält als Messwerte nur Testergebnisse. Ein eigener Export nimmt dagegen alle Messwerte des Testvereins mit, auch
  Wellness, Belastung, Körper- und Vitalwerte, falls dort welche erfasst sind.
- **Termine rücken nach:** Ist die Datei älter, verschieben sich alle Termine um ganze Wochen, damit wieder welche in der Zukunft liegen.
  Saison, Geburtsdaten, Vereinswechsel und alles aus archivierten Teams (frühere Saisons) bleiben. Nach dem Ende der Saison in der Datei braucht es eine neue Datei.
- Übernommen wird ganz oder gar nicht. Dateien bis 4 MB. In den Einstellungen höchstens 20 Versuche je Konto in 15 Minuten.
- Lehnt schon der TLS-Proxy die Datei ab (Fehler 413, bei nginx ohne Einstellung ab 1 MB), hilft [Betrieb.md](Betrieb.md#tls-proxy-davor).
- **Löschen** lässt sich ein Verein in der Oberfläche nicht, das gilt auch für den Testverein. In einer Installation mit einem echten Verein also
  nur einlesen, wenn er dauerhaft daneben stehen darf; vorher sichern (siehe [Betrieb.md](Betrieb.md)).

## Schnittstelle

Beide Wege nehmen `file`, `apply` (`false` = nur Vorschau) und zum Anlegen `password`:

- `POST /club/test-club-import`: angemeldet mit dem Recht `club:settings` (Admin).
- `POST /first-run/test-club`: nur in einer leeren Installation, zusätzlich mit `code` (Einrichtungscode). Ob die Einrichtung offen ist, sagt
  `GET /first-run`; `POST /first-run/code` prüft den Code, `POST /first-run/club` legt stattdessen den eigenen Verein an.

## Datei erzeugen

Aus einer Entwicklungsdatenbank mit dem großen Testverein „EC Talsee Falken“ (danach nach `testdaten/` legen):

```bash
pnpm --filter @openhockey/db seed:testverein
pnpm --filter @openhockey/db export:testverein "$PWD/testdaten/testverein.json"
```

Dieselben Daten als CSV-Dateien, eine je Bereich von „Daten importieren“ ([Datenimport.md](Datenimport.md)), liegen in
[testdaten/csv](../testdaten/csv) und entstehen mit `pnpm --filter @openhockey/api export:testverein-csv "$PWD/testdaten/csv"`.

Der Export bricht ab, sobald ein Konto des Vereins eine echte Adresse hat.

## Aufbau

Je Tabelle Spaltennamen und Zeilen, Namen wie in `packages/db/src/schema.ts`. Kennungen sind laufende Nummern, eindeutig in der ganzen Datei;
beim Einlesen bekommt jede eine neue UUID. Eine Nummer, die es in der Datei nicht gibt, führt zur Ablehnung.

```json
{
  "format": "openhockey-testverein",
  "version": 1,
  "referenceDate": "2026-12-01",
  "tables": {
    "users": { "columns": ["id", "email", "name"], "rows": [[1, "admin@beispiel.test", "Greta Beispiel"]] },
    "clubs": { "columns": ["id", "name"], "rows": [[2, "EC Beispiel"]] },
    "club_roles": { "columns": ["userId", "clubId", "role"], "rows": [[1, 2, "admin"]] }
  }
}
```

Neue Tabellen im Schema gehören in `packages/db/src/club-file.ts` entweder in die Liste der Datei oder mit Grund in `NOT_IN_FILE`; ein Test
(`apps/api/src/club-file.test.ts`) verlangt das. Eine ältere Datei bleibt lesbar, solange neue Spalten einen Standardwert haben.
