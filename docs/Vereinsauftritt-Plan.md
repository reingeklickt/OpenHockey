# Vereinsauftritt: Logo und bis zu drei Farben

Stand: 31.12.2026, Plan aus `/plan-eng-review`. Baut auf der Vereinsfarbe aus M9 auf.

## 1. Auftrag

Nico (31.12.): „Auch fehlt mir das Vereinslogo, viele Vereine haben bis zu drei Farben.“ Entschieden am selben Tag: **eine Hauptfarbe, zwei als Akzent**. Knöpfe und Links bleiben in der Hauptfarbe. Die anderen Farben erscheinen am Vereinskopf mit Logo, am Trikot-Symbol und auf Ausdrucken.

## 2. Was es schon gibt

| Baustein | Stelle | Nutzung |
|---|---|---|
| Hauptfarbe mit Kontrastrechnung | `packages/shared/src/color.ts`, `club_settings.color` | bleibt unverändert |
| Bild verkleinern, Metadaten entfernen | `apps/api/src/exercise-image.ts` | wird auch für das Logo genutzt (kleinere Kante, Transparenz bleibt) |
| Rohe Bytes hochladen, 5-MB-Grenze | `apps/api/src/setup.ts` | ein weiterer Pfad |
| Rahmen aller Seiten samt Druckansicht | `apps/web/lib/shell` | Vereinskopf an einer Stelle, wirkt überall |

## 3. Aufbau

```
Einstellungen ── PUT /club/appearance {color, accents?} ──▶ club_settings.color, .accent_colors
              ── PUT|DELETE /club/logo (Bytes) ──▶ sharp ──▶ club_logos
/me ──▶ club.tint, club.accents, club.logoVersion ──▶ Shell: Seitenleiste, Handy-Kopf, Druckkopf, Trikot
<img src="/api/clubs/:clubId/logo?v=…"> ──▶ nur für Mitglieder dieses Vereins
```

- **Akzentfarben als Liste** (`text[]`, höchstens zwei): Reihenfolge zählt, keine Lücken, mehr Farben brauchen später keine Migration.
- **Logo in eigener Tabelle**, damit Abfragen der Einstellungen keine Bilddaten laden. In Postgres, damit die Sicherung es mitnimmt.
- **Verein in der Adresse des Logos**: Ein `<img>` schickt keinen Vereins-Header mit, und der Browser darf so je Verein zwischenspeichern.
- **`accents` ist beim Speichern freiwillig**: Fehlt es, bleiben die Akzente, wie sie sind (ältere, noch offene App-Fenster).

## 4. Prüfpunkte

| Fall | Verhalten |
|---|---|
| Kein Logo, keine Akzente | alles sieht aus wie bisher |
| Logo mit dunkler Schrift im Dunkelmodus | steht immer auf heller Fläche |
| Weiß als Vereinsfarbe | der Farbstreifen hat einen feinen Rand |
| SVG, PDF oder zu große Datei | verständliche Meldung, nichts wird gespeichert (SVG kann Skripte enthalten) |
| Logo eines fremden Vereins | 404 |
| Akzentfarbe mit schlechtem Kontrast | unkritisch: auf Akzenten steht nie Text, sie sind nie klickbar |
| Versehentlich geändert | Farben: „Rückgängig“. Logo entfernen: Rückfrage, weil das Bild danach weg ist |

## 5. Nicht enthalten

- **E-Mails**: gehen heute als reiner Text hinaus. Ein Logo braucht HTML-Mails, das ist ein eigener Schritt.
- **App-Symbol je Verein**: Eine Installation hat ein Symbol für alle Vereine darauf.
- **Logos von Gegnern**: Bildrechte liegen nicht beim Verein.
- **Vereinsdatei (Testverein)**: Farben ja, Logo nein (wie alle Bilder).

## 6. Tests

API: Rechte, ungültige Werte, Mitglied und Fremder, Ersetzen und Löschen, Metadaten weg, Transparenz bleibt. Web: Farbstreifen und Vereinskopf mit und ohne Logo. E2E: Logo hochladen, Farben setzen, Rückgängig, Druckansicht.
