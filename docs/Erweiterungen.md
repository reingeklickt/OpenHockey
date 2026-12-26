# Erweiterungen (#56)

Vereine brauchen manchmal etwas, das nicht in OpenHockey gehört: eine Anzeigetafel in der Halle, eine Auswertung für den eigenen Verband. Dafür gibt es Erweiterungen von außen.

## Grundsatz: eigener Dienst, kein fremder Code im Kern

Eine Erweiterung ist ein **eigenes Programm neben OpenHockey**. OpenHockey lädt nur ihre Beschreibung, nie ihren Code. Ein Paket im selben Prozess hätte vollen Zugriff auf die Datenbank, alle Vereine und alle Gesundheitsdaten; kein Rechtekern könnte das verhindern. Als eigener Dienst bekommt sie nur, was die Schnittstelle hergibt.

| Frage | Antwort |
|---|---|
| Wer installiert? | Der Betreiber des Servers, als Ordner in `extensions/`. |
| Wer schaltet ein? | Jeder Verein selbst (Admin), Standard aus. Er sieht vorher Lizenz, Quellcode, Datenzugriff und Löschfrist und bestätigt genau diesen Zugriff. |
| Was darf sie lesen? | Nur bestätigte Daten eingeschalteter Vereine: Teams, Termine (ohne Notizen und Zusagen), Spieler (Name, Position, Rückennummer, Team). Will eine neue Version mehr, muss der Admin neu zustimmen. |
| Was nie? | Kontakte, Geburtsdaten, Zusagen, Einwilligungen, Gesundheit, Wellness, Belastung, Tests, Einschätzungen, Video. Schreiben kann sie nichts. |
| Wer darf ihre Seite öffnen? | `admins`, `staff` (Trainerstab und Verein) oder `members` (alle im Verein). OpenHockey prüft beim Öffnen und noch einmal beim Einlösen. |
| Trennung der Vereine | Jede Anfrage nennt einen Verein; ist die Erweiterung dort aus, kommt 404. |
| Lizenz | Nur freie Lizenzen, die zu AGPL-3.0 passen (`EXTENSION_LICENSES`). Andere lädt OpenHockey nicht. |
| Löschen | Pflichtangabe, was sie speichert und wie lange. OpenHockey meldet Ausschalten und Löschungen. Ob sie wirklich löscht, kann OpenHockey nicht prüfen. |

## Installieren (Betreiber)

1. Quellcode, Lizenz und Anbieter prüfen. Läuft die Erweiterung nicht auf dem eigenen Server, braucht der Verein einen Vertrag zur Auftragsverarbeitung. Mit `players:read` bekommt sie Namen von Kindern.
2. Ordner anlegen, der Name ist der Schlüssel aus der Beschreibung: `extensions/<key>/extension.json`.
3. Geheimnis erzeugen und dem Dienst dieselbe Datei geben: `openssl rand -hex 32 > extensions/<key>/secret`. Die Datei muss für den Nutzer im Container (Kennung 1000) lesbar sein: `chown 1000 extensions/<key>/secret && chmod 600 extensions/<key>/secret`.
4. Den Dienst starten, zum Beispiel als weiteren Dienst in `docker-compose.override.yml`. Er erreicht OpenHockey im Compose-Netz unter `http://api:3001`. Eine Erweiterung auf einem anderen Server nutzt `https://<Adresse der App>/api/ext/v1`. **Diese Adresse ist also auch aus dem Internet erreichbar und nur durch das Geheimnis geschützt.** Ist es in falsche Hände geraten, sofort ein neues erzeugen und die API neu starten. Die Seite der Erweiterung braucht eine eigene HTTPS-Adresse.
5. API neu starten: `docker compose restart api`. Im Protokoll steht, welche Erweiterungen geladen sind und warum eine nicht.
6. Der Admin des Vereins schaltet sie unter **Einstellungen → Erweiterungen** ein und ergänzt Verarbeitungsverzeichnis, Datenschutzhinweise und Löschkonzept.

Entfernen: erst in allen Vereinen ausschalten und warten, bis die Meldung angekommen ist, dann den Ordner löschen und die API neu starten.

## Beschreibung `extension.json`

Vorlage mit allen Feldern: [`examples/extension/example/extension.json`](../examples/extension/example/extension.json). Geprüft wird sie durch `packages/shared/src/extensions.ts`; unbekannte Felder werden abgelehnt.

- `openhockey`: Fassung der Schnittstelle, heute `1`.
- `service`: Adresse des Dienstes für Meldungen, `https://` oder `http://` im Compose-Netz (Dienstname ohne Punkt).
- `page` (optional): Adresse für Menschen (`https://`) und wer sie öffnen darf.
- `scopes`: `teams:read`, `events:read`, `players:read`.
- `privacy`: was sie selbst speichert (Deutsch und Englisch) und Löschfrist in Tagen, `0` für nichts.

## Schnittstelle, Fassung 1

Alle Anfragen tragen `Authorization: Bearer <Geheimnis>`, alle außer `clubs` und `session` dazu `X-Club-Id`.

| Anfrage | Antwort | Braucht |
|---|---|---|
| `GET /ext/v1/clubs` | Vereine, die sie eingeschaltet haben | – |
| `GET /ext/v1/teams` | aktive Teams | `teams:read` |
| `GET /ext/v1/events?from=…&to=…` | Termine, höchstens 400 Tage und 5.000 Einträge | `events:read` |
| `GET /ext/v1/players` | Spieler mit laufendem Team | `players:read` |
| `POST /ext/v1/session` | tauscht den Schlüssel aus der Adresse (`?token=`) einmal gegen Verein, Rolle, Teams als Trainerstab, Sprache und eine Kennung der Person | – |

Der Schlüssel gilt eine Minute. Die Kennung `person` gilt nur für diese Erweiterung und diesen Verein; Name und E-Mail erfährt sie nicht. Neue Felder können dazukommen, bestehende bleiben in Fassung 1 gleich.

### Meldungen

OpenHockey schickt `POST <service>/openhockey/events`, signiert nach „Standard Webhooks“ (HMAC-SHA256 mit dem Geheimnis, Kopfzeilen `webhook-id`, `webhook-timestamp`, `webhook-signature`). Die Signatur immer prüfen. Jede Antwort mit 2xx gilt als angenommen, sonst folgt ein neuer Versuch, höchstens 30 Tage lang. Dieselbe Meldung kann zweimal kommen (`webhook-id` vergleichen).

| `type` | Was die Erweiterung tun muss |
|---|---|
| `club.enabled` | nichts, bei Bedarf Daten holen |
| `club.disabled` | alle Daten des Vereins löschen |
| `player.erased` | alle Daten zu `data.playerId` löschen |
| `person.erased` | alle Daten zu `data.person` löschen (unbekannte Kennungen ignorieren) |

## Ausprobieren

`examples/extension` ist eine vollständige Erweiterung ohne Abhängigkeiten:

```bash
openssl rand -hex 32 > examples/extension/example/secret
EXTENSIONS_DIR=$PWD/examples/extension pnpm --filter @openhockey/api dev
(cd examples/extension && node server.mjs)
```

## Bewusst nicht enthalten

Schreibzugriff, eingebettete Fenster in OpenHockey und ein Verzeichnis fremder Erweiterungen. Jedes davon braucht eine eigene Sicherheitsprüfung und erst einen echten Bedarf.
