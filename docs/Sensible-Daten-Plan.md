# Schutz sensibler Daten (Paket 1 und 2)

**Baustand:** Paket 1 (Teile A, B, C) ist gebaut, zusammen mit diesem Plan in einem PR. Paket 2 (D, E, F) ist gebaut, in einem zweiten PR. Beim Bau geändert: Personen erkennt die Löschliste am Zustand statt am Audit-Log (ein Konto ohne Verein hinterlässt dort keine Zeile), und Listen bleiben liegen, bis keine Sicherung mehr so alt sein kann (sonst brächte eine zweite Wiederherstellung Widerrufenes zurück).

Stand: 26.12.2026, Plan aus `/plan-eng-review`, geprüft gegen main 39ec341 (v0.10.1). Der Code wurde gelesen, nicht im laufenden Betrieb angegriffen.
Alle heutigen Funktionen bleiben erhalten. Ohne eingeschaltete sensible Bereiche ändert sich für Vereine nur der Betrieb (Port, Mail, Wiederherstellung).

## 1. Auftrag

Aus dem Vorschlag „HTTPS und sensible Daten in OpenHockey“ (26.12.) werden zwei Pakete geplant:

- **Paket 1, sofort:** kleine Lücken in Protokoll, Einwilligung, Wiederherstellung, Port, Mail und Zwischenspeicher schließen.
- **Paket 2, bevor ein Verein sensible Bereiche einschaltet:** zweiter Faktor, Verschlüsselung von Platte und Sicherung, Leseprotokoll für Wellness, Belastung und Fitnessdaten, Auskunft ohne Gesundheitsteil für Admins, Hinweis bei neuem Zugriff.

„Sensibel“ heißt hier: die Bereiche `wellness`, `load`, `fitness`, `health` und `vital`. Video gehört nicht dazu, weil Teamvideos ohnehin das ganze Team sieht; dort bleiben Einwilligung und Freigaben die Schutzmaßnahme.

Grundsätze: später ohne Verlust ausbaubar, Werte variabel statt fest verdrahtet, kürzeste Löschfrist ohne gesetzliche Pflicht, etablierte Bibliotheken statt Eigenbau.

## 2. Was es schon gibt

| Bereich | Bestand | Lücke |
|---|---|---|
| Anmeldung | Better Auth in `apps/api/src/auth.ts`, Sitzung 14 Tage | kein zweiter Faktor |
| Rechte | `grantsOf()` in `packages/shared/src/permissions.ts:512` ist die eine Quelle aller Rechtebündel, `packages/db/src/actor-context.ts` lädt sie | keine Bedingung „nur mit zweitem Faktor“ |
| Audit-Log | `writeWithAudit` speichert Aktion und IDs | die Spielfähigkeit steht im Klartext darin (`apps/api/src/player-health.controller.ts:143`) und überlebt den Widerruf |
| Einwilligung | `consents.text_version` | nur für die allgemeine Einwilligung gefüllt, bei sensiblen Zwecken leer |
| Lesezugriffe | `health_access_log`, `vital_access_log` | Wellness, Belastung und Fitnessdaten ohne Protokoll |
| Auskunft | `GET players/:id/export` in `apps/api/src/privacy.controller.ts` | Admins bekommen Verletzungen, Vitalwerte und Wellness mit |
| Wiederherstellung | `scripts/restore.sh` prüft, legt neu an, migriert, startet | seitdem erledigte Löschungen und Widerrufe leben wieder auf; das Audit-Log, auf das die Doku verweist, wird mit zurückgesetzt |
| Sicherung | Dienst `backup` mit Rotation 7/4/3, Dateien nur für root lesbar | unverschlüsselt auf der Platte |
| Mail | `apps/api/src/mailer.ts`, Microsoft-365-Weg verlangt TLS | SMTP fällt still auf unverschlüsselt zurück, wenn der Server kein STARTTLS anbietet |
| Web-Port | `WEB_PORT`, Anleitung für TLS-Proxy | Voreinstellung ist von außen offen (`docker-compose.yml`, Dienst `web`) |
| HSTS | `apps/web/next.config.mjs:45` | keine |

## 3. Umfang (Scope Challenge)

Der Auftrag berührt mehr als acht Dateien. Deshalb **sechs kleine PRs**, jeder für sich nützlich und einzeln zurückzunehmen, statt eines großen.

| PR | Inhalt | Paket | Migration |
|---|---|---|---|
| A | Audit-Log bereinigen, Fassung der Einwilligungstexte, `no-store` | 1 | ja |
| B | Port nur lokal, Caddy als Zusatzdienst, Mail nur verschlüsselt | 1 | nein |
| C | Löschungen und Widerrufe überstehen eine Wiederherstellung | 1 | nein |
| D | Zweiter Faktor | 2 | ja |
| E | Leseprotokoll, Auskunft für Admins, Hinweis bei neuem Zugriff | 2 | ja |
| F | Sicherung mit age verschlüsseln, LUKS in die Checkliste | 2 | nein |

Migrationen nehmen beim Bau die nächste freie Nummer (heute wäre das 0047); M22 und andere Arbeiten brauchen ebenfalls welche.

**Neue Abhängigkeiten:** `uqr` (MIT, keine eigenen Abhängigkeiten) für den QR-Code. Das 2FA-Plugin ist in Better Auth (MIT) enthalten. Als eigene Programme im Container: Caddy (Apache-2.0), age (BSD-3-Clause). Alle sind mit AGPL-3.0 verträglich.

## 4. Paket 1

### 4.1 PR A: Protokoll, Einwilligung, Zwischenspeicher

**Audit-Log.** `setStatus` schreibt nur noch `{ playerId, op: "status" }`. Der aktuelle Wert mit Zeitpunkt steht weiter in `player_fitness_status`. Migration für alte Zeilen:

```sql
UPDATE audit_log SET subject = subject - 'status'
WHERE action = 'health:record' AND subject->>'op' = 'status';
```

Ein Test legt für alle Schreibwege der Aktion `health:record` fest, welche Schlüssel im Protokoll stehen dürfen (`playerId`, `op`, `recordId`). Alte Sicherungen enthalten den Wert bis zum Ende der Rotation, also höchstens etwa drei Monate.

**Fassung der Einwilligungstexte.** Die Texte stehen in den Sprachdateien. Damit später belegbar ist, welcher Text galt, liegt jede Fassung zusätzlich als Datei vor: `packages/shared/consent-texts/<zweck>/v1.de.txt` und `v1.en.txt`. Eine Konstante nennt die aktuelle Nummer je Zweck. Ein Test vergleicht die Sprachdateien mit der aktuellen Fassung: Wer den Text ändert, muss eine neue Fassung anlegen, alte Dateien bleiben liegen.

- Zwecke: `wellness`, `load`, `fitness:csv`, `fitness:polar` (seit #171), `vital`, `health`, `video`.
- Die Oberfläche schickt die Nummer mit, die sie anzeigt. Stimmt sie nicht mit der aktuellen überein (alter Tab), antwortet die API mit 409 und bittet um Neuladen. Fehlt sie, ist es eine ungültige Eingabe. Sonst stünde ein Text im Nachweis, den niemand gesehen hat.
- Alte Einwilligungen behalten `NULL` und stehen in der Auskunft ohne Nummer (`textVersion: null`). Sie gelten weiter; eine neue Fassung macht bestehende Einwilligungen nicht ungültig.

**`no-store`.** Eine Zeile Middleware ganz am Anfang von `apps/api/src/setup.ts` (vor Better Auth) setzt `Cache-Control: no-store`. Übungsbilder, Video-Stücke und Kalender-Abo überschreiben den Wert wie bisher mit ihrem eigenen.

### 4.2 PR B: Zugang und Mail

**Port.** Voreinstellung in `docker-compose.yml` und `.env.example` wird `127.0.0.1:3000`. Wer `WEB_PORT=3000` schon in `.env` stehen hat, behält es. `scripts/update.sh` warnt deshalb, wenn `WEB_PORT` keine Adresse nennt und `WEB_URL` mit `https://` beginnt. Der CHANGELOG und „Update von …“ nennen den einen Fall, der bricht: `WEB_PORT` nicht gesetzt und Proxy auf einem **anderen** Rechner.

**Caddy als Zusatzdienst.** Neuer Dienst `caddy` mit Profil `tls`, Image mit festem Digest, Ports 80 und 443, eigenes Volume für Zertifikate, `docker/Caddyfile`. Als Adresse dient `WEB_URL`, es gibt also keine zweite Angabe, die abweichen kann. Kombinierbar mit Video: `COMPOSE_PROFILES=tls,video`. Das Schwärzen der Kalender-Abo-Links und die Aufbewahrung der Zugriffsprotokolle von 7 Tagen kommen aus der heutigen Anleitung in die Datei. Wer schon einen eigenen Proxy hat, ändert nichts.

**Mail.** In Produktion setzt `mailer.ts` für `smtp://` immer `requireTLS`. Ausgenommen sind `localhost`, `127.0.0.1` und Dienstnamen im Compose-Netz (ein Name ohne Punkt, z. B. `mailpit`), also dieselbe Regel wie heute bei `S3_ENDPOINT` (`apps/api/src/config.ts:136`); beide Stellen nutzen danach eine gemeinsame Funktion. Angaben in der URL dürfen die Pflicht nicht aufheben (`ignoreTLS`, `requireTLS=false`, abgeschaltete Zertifikatsprüfung): Die Konfiguration lehnt sie beim Start ab. Bietet ein Mailserver kein TLS, scheitert der Versand sichtbar (Hinweis in der Verwaltung, den es schon gibt), statt Einladungslinks offen zu verschicken.

### 4.3 PR C: Löschungen überstehen eine Wiederherstellung

```
restore.sh
  Datei prüfen ─► Rückfrage ─► api/web/backup stoppen
        │
        ▼
  läuft die alte Datenbank noch?
     ├─ ja ──► Löschliste schreiben (nur IDs) ─► backups/pending/erasures-<zeit>.jsonl (600)
     └─ nein ► liegt schon eine Liste in backups/pending?
                 ├─ ja ──► diese verwenden
                 └─ nein ► deutlich warnen, zweite Rückfrage OHNE-LOESCHLISTE
        │
        ▼
  dropdb ─► einspielen ─► migrieren
        │
        ▼
  Nacharbeiten (API-Image, VOR dem Start der API, eine Transaktion je Eintrag)
     1. Spieler anonymisieren, Konten löschen oder deaktivieren
     2. Widerrufe eintragen, zugehörige Daten löschen
     3. einzeln gelöschte Gesundheitseinträge löschen
     4. alle Sitzungen und vertrauten Geräte löschen
     5. offene Mails und Pushs aus der Sicherung verwerfen
        │
        ├─ Fehler ► API startet NICHT, Liste bleibt liegen, erneuter Aufruf setzt fort
        ▼
  Liste nach pending/erledigt ─► starten
```

Entscheidungen dazu:

- **Quelle** sind `audit_log` (`privacy:erase`, `account:delete`, `account:deactivate`, `health:record` mit `op=delete`) und `consents` mit `revoked_at`. Der Export läuft als SQL über `psql` im Datenbank-Container, weil der Code auf dem Server älter sein kann als die laufende Datenbank (Rückweg nach einem Update).
- **Kein Zeitfenster.** Exportiert werden alle Löschungen und Widerrufe, nicht nur die seit der Sicherung. Der Dateiname einer Tagessicherung nennt nur den Tag, ein Vergleich wäre ungenau. Beim Anwenden zählt der Zustand: Wer schon anonymisiert ist oder dessen Einwilligung dort schon widerrufen ist, wird übersprungen.
- **Liste nie überschreiben.** Bricht der erste Versuch nach `dropdb` ab, ist die Datenbank leer. Ein zweiter Lauf darf daraus keine leere Liste machen; vorhandene Listen in `pending` werden immer mit angewendet.
- **Erneute Einwilligung nach einem Widerruf** seit der Sicherung geht verloren und muss neu gegeben werden. Das ist die sichere Seite.
- **Vorhandene Funktionen** anwenden: `anonymizePlayer`, `anonymizeAccount`, `revokeAndDelete` und die Gegenstücke für Gesundheit und Video. Nachweise bekommen ihren ursprünglichen Zeitpunkt.
- **Rest-Risiko:** Ist der Server ganz verloren, fehlen Löschungen seit der letzten Kopie außer Haus, bei täglicher Kopie bis zu einem Tag. Das steht so in `docs/Betrieb.md` und im Löschkonzept; die falsche Aussage „das Audit-Log zeigt sie“ entfällt an beiden Stellen.

## 5. Paket 2

### 5.1 PR D: Zweiter Faktor

Better-Auth-Plugin `twoFactor` mit Authenticator-App und Sicherungscodes. Codes per Mail bleiben aus (`/two-factor/send-otp` und `/two-factor/verify-otp` in `disabledPaths`), weil die Mail auch den Weg zum Passwort öffnet.

**Wer braucht ihn (D1, entschieden am 27.12.2026):** Sobald im Verein ein sensibler Bereich an ist, alle Admins und alle, deren Rolle oder Gruppe sensible Daten öffnet. Für alle anderen, auch Eltern und Spieler, ist er freiwillig.

**Was ohne ihn passiert:** Das Konto wird nicht gesperrt. Nur die betroffenen Rechte ruhen, bis der zweite Faktor eingerichtet ist.

```
actor-context.ts lädt: sensibler Bereich an?  zweiter Faktor aktiv?
        │                        └─► actor.mfaMissing = an && !aktiv
        ▼
grantsOf(actor)  (eine Stelle, alle Endpunkte und Menüs folgen)
   ├─ Admin-Bündel         ─ mfaMissing ► ruht ganz
   ├─ Trainerstab, Gruppen ─ mfaMissing ► ohne SENSITIVE_ACTIONS, Rest bleibt
   └─ eigene Daten, Kinder ─ unberührt (läuft nicht über Bündel)
```

- So kann ein Trainer am Spieltag weiter Aufstellung und Zusagen bearbeiten, auch wenn der Admin gerade „Wellness“ eingeschaltet hat.
- Das Admin-Bündel ruht ganz, weil ein Admin sich sonst über eine Gruppe selbst Zugriff geben könnte.
- `SENSITIVE_ACTIONS`: `wellness:view`, `load:view`, `fitness:import`, `health:record`, `health:status`. Vitalwerte hängen an den allgemeinen Test-Rechten; dort prüfen alle Lese- und Schreibwege der Kategorie `vital` zusätzlich `mfaMissing`, damit normale Leistungstests weiterlaufen.
- `mfaMissing` ist im Typ Pflicht. Ein Ladeweg, der es vergisst, fällt beim Bauen auf. Das Kalender-Abo zeigt keine sensiblen Daten und setzt es auf `false`.
- `/me` meldet den Zustand; die App zeigt ein Band „Zweiten Faktor einrichten“ mit Link statt leerer Menüs.
- Einen sensiblen Bereich einschalten darf nur, wer den zweiten Faktor selbst schon hat. Sonst würde sich der Admin mit dem Klick selbst die Rechte nehmen.

**Anmeldung.** Better Auth antwortet bei aktivem Faktor mit 200 und `twoFactorRedirect`, ohne Sitzung. `apps/web/app/page.tsx` behandelt heute jedes `res.ok` als angemeldet und bekommt einen zweiten Schritt (Code oder Sicherungscode, „diesem Gerät 30 Tage vertrauen“).

**Einrichten** unter „Mein Konto“: Passwort, QR-Code (`uqr`, als `<path>` gezeichnet, kein eingefügtes HTML), Schlüssel zum Kopieren und Link für die App auf demselben Handy, Code bestätigen, Sicherungscodes einmal zeigen. Beim Aktivieren enden alle anderen Sitzungen der Person: Sie sind ohne zweiten Faktor entstanden, `twoFactorEnabled` würde sie sonst mit freischalten.

**Handy verloren.**

| Lage | Weg |
|---|---|
| Sicherungscode vorhanden | damit anmelden, neu einrichten |
| keiner mehr, Konto gehört nur zu diesem Verein | ein anderer Admin setzt zurück |
| Konto gehört zu mehreren Vereinen, oder einziger Admin | Betreiber: `pnpm mfa:reset <mail>` auf dem Server |

Ein Konto gilt über Vereine hinweg. Dürfte jeder Admin zurücksetzen, könnte Verein B den Schutz von Verein A aufheben. Jedes Zurücksetzen beendet Sitzungen und vertraute Geräte, steht im Audit-Log und geht als Mail an die Person.

**Daten.** Tabelle `two_factors` (Geheimnis und Codes verschlüsselt durch das Plugin), Spalte `users.two_factor_enabled`. Folgen: Eintrag im Löschkonzept, Löschen in `anonymizeAccount`, Ausschluss aus der Testverein-Datei. Wer `APP_SECRET` wechselt, macht alle zweiten Faktoren ungültig; das kommt in `docs/Betrieb.md`.

**Entwicklung und Tests.** `MFA_ENFORCE=0` schaltet nur die Pflicht ab und wird in Produktion ignoriert. So laufen vorhandene Tests mit sensiblen Bereichen weiter; eigene Tests prüfen den eingeschalteten Zustand.

### 5.2 PR E: Leseprotokoll, Auskunft, Hinweis

**Leseprotokoll.** Neue Tabelle `sensitive_access_log`: Verein, Spieler, lesende Person, Zweck (`wellness`, `load`, `fitness:csv`), Ansicht (`team`, `player`, `survey`, `export`), Tag, letzter Zeitpunkt, Anzahl. Eindeutig je Person, Spieler, Zweck, Ansicht und Tag; ein erneutes Öffnen am selben Tag erhöht die Anzahl.

- Protokolliert wird nur der Trainerstab, nicht der eigene Zugriff, und nur für Spieler, von denen tatsächlich Werte in der Antwort stehen.
- Lesewege: `load.controller.ts` (Team, Spieler), `wellness.controller.ts` (Team-Tag, Spieler), `surveys.controller.ts` (Ergebnisse sensibler Fragebögen). Schlägt das Protokoll fehl, gibt es keine Werte, wie heute bei Gesundheit.
- Familien sehen das Protokoll unter „Mein Konto“ zusammen mit dem für Gesundheit und Vitalwerte, das sie bei Vitalwerten heute nur über die Auskunft bekommen.
- Frist wie bei den vorhandenen Protokollen, geprüft durch `docs-sync.test.ts`. Die zwei vorhandenen Tabellen bleiben, wie sie sind.

**Auskunft.** Exportiert ein Admin, der nicht selbst die Person oder ein Elternteil ist, fehlen Gesundheitseinträge, Spielfähigkeit, Vitalwerte, Wellness, Belastung, Fitnessdaten und Antworten sensibler Fragebögen samt Protokollen. Die Datei nennt im Feld `omitted`, was fehlt und wie die Familie es bekommt. Die Regel arbeitet als Positivliste der Teile, die Admins bekommen; ein neuer Bereich ist damit zuerst draußen.

Damit das Recht auf Auskunft erfüllbar bleibt:

1. Familien mit Konto laden den vollständigen Export selbst.
2. Familien ohne Konto lädt der Admin ein (gibt es schon).
3. Will die Familie kein Konto, erstellt der Betreiber ihn auf dem Server mit `pnpm player:export <id>`; das steht mit im Protokoll.

**Hinweis bei neuem Zugriff.** Bekommt eine Person über eine Gruppe ein Recht aus `SENSITIVE_ACTIONS`, das sie vorher nicht hatte, geht eine Mail an alle Admins, auch an den, der es gerade getan hat (falls dessen Konto missbraucht wird). Eine Funktion vergleicht in derselben Transaktion die Berechtigten vorher und nachher. Aufrufstellen: Mitglied aufnehmen, Rechte der Gruppe ändern, Einladung anwenden (`applyGrants`). Der Saisonwechsel überträgt nur vorhandene Zugriffe und meldet nichts. Rollen im Trainerstab melden ebenfalls nichts, sie sind in der Verwaltung sichtbar und Alltag.

### 5.3 PR F: Sicherung und Platte

**Sicherung.** `BACKUP_AGE_RECIPIENT` in `.env` schaltet die Verschlüsselung ein. Ohne die Angabe bleibt alles wie heute, und `backup-now.sh` und `update.sh` weisen darauf hin.

- Abgeleitetes Image: heutiges Sicherungs-Image (gleicher Digest) plus `age`, ein Aufsatz für `pg_dump` und ein Hook `post-backup`.
- `BACKUP_SUFFIX=.sql.gz.age`; der Dump läuft direkt durch `age` nach `<datei>.tmp`, der Kopf wird geprüft, dann bekommt die Datei ihren Namen. So liegt nie Klartext auf der Platte, auch nicht nach einem Abbruch. (Beim Bauen geändert: Der erste Entwurf verschlüsselte erst danach im Hook.)
- **Falle beim Umschalten:** Die Rotation des Images löscht nur Dateien mit der eingestellten Endung. Alte `.sql.gz` blieben für immer liegen, im Klartext und über die Löschfrist hinaus. Der Hook verschlüsselt sie deshalb beim ersten Lauf mit und behält ihr Änderungsdatum. Wird die Verschlüsselung wieder ausgeschaltet, räumt er die `.age`-Dateien nach denselben Fristen ab.
- Scheitert Dump oder Verschlüsselung, bleibt keine Datei liegen und der Dienst meldet einen Fehler.
- `restore.sh` bekommt `--identity <schlüsseldatei>`; entschlüsselt wird im Container, der Schlüssel wird nur lesend eingehängt.
- Der Schlüssel entsteht auf dem Rechner des Betreibers und liegt an zwei Orten außerhalb des Servers. Ohne ihn ist jede Sicherung wertlos, das steht fett in der Anleitung, und die Checkliste verlangt eine Probe-Wiederherstellung **mit** dem Schlüssel.
- Folge für Updates: `update.sh` kann seine Sicherung nicht selbst zurückspielen. Der Hinweis zum Zurückgehen nennt `--identity`.

**Platte.** LUKS richtet der Betreiber beim Aufsetzen des Servers ein, nicht OpenHockey. `docs/Betrieb.md` und `docs/Server-Anforderungen.md` führen es als Pflichtpunkt vor sensiblen Bereichen, mit dem Hinweis, dass nach einem Neustart jemand das Passwort eingeben muss.

## 6. Prüfung

Findings aus dem Review, alle in den Plan eingearbeitet:

**Architektur (4)**

- [CRITICAL] (confidence: 9/10) `apps/web/app/page.tsx` — mit aktivem zweitem Faktor antwortet die Anmeldung mit 200 ohne Sitzung; die Seite hielte das für eine erfolgreiche Anmeldung. Siehe 5.1.
- [CRITICAL] (confidence: 9/10) `scripts/restore.sh` — ein zweiter Lauf nach einem Abbruch läse aus der leeren Datenbank eine leere Löschliste. Siehe 4.3, `pending`.
- [CRITICAL] (confidence: 8/10) `docker-compose.yml`, Dienst `backup` — nach dem Umschalten auf age würden alte Klartext-Sicherungen nie mehr gelöscht. Siehe 5.3.
- [INFORMATIONAL] (confidence: 8/10) `packages/shared/src/permissions.ts:512` — eine Sperre des ganzen Kontos im `AuthGuard` träfe Trainer mitten im Spieltag; die Bedingung gehört an die Rechtebündel. Siehe 5.1.

**Code (2)**

- [INFORMATIONAL] (confidence: 9/10) `apps/api/src/config.ts:136` — die Regel „unverschlüsselt nur im Compose-Netz“ gäbe es sonst zweimal; eine gemeinsame Funktion.
- [INFORMATIONAL] (confidence: 8/10) `apps/api/src/privacy.controller.ts` — eine Liste der verbotenen Teile im Export veraltet mit jedem neuen Bereich; stattdessen Positivliste.

**Leistung (1)**

- [INFORMATIONAL] (confidence: 8/10) `apps/api/src/load.controller.ts` — eine Protokollzeile je Aufruf und Spieler wüchse mit jedem Neuladen; daher eine Zeile je Tag, als ein einziges `INSERT … ON CONFLICT` für alle Spieler.

### Tests

```
PR A  setStatus ohne Wert im Protokoll ............... API
      Migration bereinigt nur op=status .............. API
      Einwilligung: richtige / alte / keine Fassung .. API
      Sprachtext = aktuelle Fassung (de, en) ......... shared
      no-store auf /me; Bild und Kalender behalten ... API
PR B  requireTLS: extern an, mailpit aus, URL-Trick .. API
      Compose mit Profil tls: Weiterleitung, echte
      Client-IP im Anmelde-Limit ..................... Smoke
PR C  Sichern ► löschen + widerrufen ► zurückspielen
      ► bleibt gelöscht, Sitzungen weg ............... Smoke
      Abbruch nach dropdb ► zweiter Lauf wendet an ... Smoke
      zweimal anwenden ändert nichts ................. API
PR D  Matrix: Rolle x Bereich an/aus x Faktor ........ shared
      Anmeldung mit Code, falschem Code, Sicherungscode  API + E2E
      Aktivieren beendet andere Sitzungen ............ API
      Zurücksetzen: fremder Verein abgelehnt ......... API
      Trainer ohne Faktor: Aufstellung geht, Wellness nicht  API
PR E  jeder Leseweg schreibt genau eine Zeile je Tag . API
      eigener Zugriff schreibt nichts ................ API
      Admin-Export ohne, Eltern-Export mit Gesundheit  API
      Mail nur bei neuem Zugriff, 3 Aufrufstellen .... API
PR F  Datei ist age, alle vier Kopien, kein Klartext . Smoke
      alte .sql.gz werden mit verschlüsselt .......... Smoke
      Wiederherstellen mit / ohne / falschem Schlüssel  Smoke
```

Heute hat keiner dieser Wege einen Test; alle 22 oben genannten entstehen mit dem jeweiligen PR. Pflicht vor dem Merge sind besonders die zwei Smoke-Tests zu PR C und die Rechte-Matrix zu PR D.

### Was im Betrieb schiefgehen kann

| Weg | Fehler | Behandlung | Test |
|---|---|---|---|
| Mail | Server ohne STARTTLS | Versand scheitert, Hinweis in der Verwaltung | ja |
| Port | Proxy auf anderem Rechner, `WEB_PORT` nicht gesetzt | App nicht erreichbar; CHANGELOG und Update-Hinweis | nein, Doku |
| Wiederherstellung | Nacharbeiten scheitern | API startet nicht, Liste bleibt | ja |
| Wiederherstellung | Datenbank tot, keine Liste | Warnung und zweite Rückfrage | ja |
| Zweiter Faktor | einziger Admin verliert Handy und Codes | Befehl auf dem Server | ja |
| Zweiter Faktor | Uhr des Handys geht falsch | Code abgelehnt, Text nennt die Uhrzeit als Ursache | nein, Text |
| Leseprotokoll | Schreiben scheitert | keine Werte, Fehlermeldung | ja |
| Sicherung | `age` scheitert | Datei gelöscht, Fehler im Protokoll des Dienstes | ja |
| Sicherung | Schlüssel verloren | nicht heilbar; Probe in der Checkliste | nein, Doku |

Keine Lücke, die zugleich ungetestet, unbehandelt und unsichtbar wäre.

### Belege

REALITY: premise-table pass Aussagen zum Bestand am Code gelesen, Spielfähigkeit im Audit-Log apps/api/src/player-health.controller.ts:143
REALITY: already-done pass origin/main seit 39ec341 unverändert, nichts davon schon gebaut 39ec341
REALITY: surface-check pass 2FA-Endpunkte im installierten Plugin gelesen; neue Befehle mfa:reset und player:export entstehen erst im Bau, Vorbild club:create apps/api/package.json:11
REALITY: binding-decisions pass Fristen 7/4/3 und Löschfristen bleiben docker-compose.yml:121
REALITY: numbers pass keine gemessenen Zahlen im Plan, Fristen stehen im Compose docker-compose.yml:121
REALITY: deferred-asks pass kein Issue verknüpft; aus dem Vorschlag fehlt nur Paket 3, begründet unter „Nicht im Umfang“ docs/Roadmap.md:1
REALITY: pr-count finding sechs PRs statt einem, weil jeder einzeln zurücknehmbar sein soll docs/Roadmap.md:1

## 7. Reihenfolge

| Schritt | Bereiche | Hängt ab von |
|---|---|---|
| A | apps/api, packages/shared, packages/db, apps/web | – |
| B | docker, scripts, apps/api (Mail, Konfiguration) | – |
| C | scripts, apps/api (Befehl) | A (Widerrufe) |
| D | packages/shared, packages/db, apps/api, apps/web | A (Migration) |
| E | apps/api, packages/db, apps/web | D (`SENSITIVE_ACTIONS`) |
| F | docker, scripts | C (`restore.sh`) |

Zwei Spuren sind gleichzeitig möglich: A, D, E (App) und B, C, F (Betrieb). C wartet auf A. Gemeinsame Stelle beider Spuren ist nur `docs/Betrieb.md`.

## 8. Nicht im Umfang

- **Verschlüsselung einzelner Felder** und kürzere Sitzung oder erneute Anmeldung für sensible Seiten: Paket 3, erst nach Erfahrung mit dem Pilotverein.
- **Passkeys:** Better Auth kann sie später ergänzen, der zweite Faktor steht dem nicht im Weg.
- **Zweiter Faktor per SMS oder Mail:** SMS kostet und braucht einen Dienstleister, Mail ist kein unabhängiger Weg.
- **Zusammenlegen der drei Protokolltabellen:** kein Nutzen für Vereine, Risiko für vorhandene Nachweise.
- **Verschlüsselung der Videos in der Sicherung:** Videos sind nicht Teil der nächtlichen Sicherung.
- **Bearbeiten alter Sicherungen:** bleibt bei der Rotation von etwa drei Monaten.

## 9. Rechtlich offen (Anwalt, nicht durch Code zu lösen)

- Reicht die Auskunft durch den Admin ohne Gesundheitsteil, wenn die Datei den Weg zum Rest nennt?
- Dürfen widerrufene Daten bis zu drei Monate in alten Sicherungen bleiben?
- Gemeinsame Einwilligung von Eltern und Jugendlichen ab 14, Absprache zwischen Verein und Praxis.

Diese Punkte gehören in die Prüfung zu Issue #33 und halten den Bau nicht auf.

## Decision ledger

| Nr. | Frage | Entscheidung | Status |
|---|---|---|---|
| R1 | Ein PR oder mehrere | sechs, einzeln zurücknehmbar | nach Empfehlung |
| R2 | Bestehende Einwilligungen ohne Fassung | gelten weiter, „Fassung unbekannt“ | nach Empfehlung |
| R3 | Umfang der Löschliste | alles ohne Zeitfenster, Zustand zählt | nach Empfehlung |
| R4 | Ohne zweiten Faktor | nur betroffene Rechte ruhen, Admin-Bündel ganz | nach Empfehlung, D1 entschieden |
| R5 | Zurücksetzen durch Admins | nur bei Konten allein in diesem Verein | nach Empfehlung |
| R6 | Admin-Auskunft | ohne Gesundheitsteil, drei Wege für Familien | aus dem Vorschlag vom 26.12. |
| R7 | Sicherung mit age | freiwillig per `.env`, Pflichtpunkt vor sensiblen Bereichen | nach Empfehlung |
| **D1** | **Ab wann ist der zweite Faktor Pflicht?** | sobald ein sensibler Bereich an ist, für Admins und alle mit Zugriff; sonst freiwillig | **entschieden, 27.12.2026** |

„Nach Empfehlung“ heißt: im Review selbst entschieden, gemäß der Arbeitsweise vom 14.12., und mit einem Satz änderbar.

Approval readiness: PASS für R1 bis R7; D1 am 27.12.2026 entschieden.

## Implementation Tasks

- [ ] **T1 (P1, klein)** — PR A — Spielfähigkeit aus dem Audit-Log, Migration
  - Surfaced by: Bestand, `player-health.controller.ts:143`
  - Verify: `pnpm --filter @openhockey/api test player-health`
- [ ] **T2 (P1, mittel)** — PR A — Fassungen der Einwilligungstexte, Prüfung beim Einwilligen
  - Surfaced by: Bestand, `consents.text_version` leer
  - Verify: Tests in `packages/shared` und `apps/api`
- [ ] **T3 (P2, klein)** — PR A — `no-store` als Voreinstellung
  - Surfaced by: Bestand, `apps/api/src/setup.ts`
  - Verify: API-Test auf Kopfzeilen
- [ ] **T4 (P1, klein)** — PR B — Port lokal, Warnung in `update.sh`, Mail nur mit TLS
  - Surfaced by: Code, gemeinsame Regel mit `S3_ENDPOINT`
  - Verify: API-Test Konfiguration, `scripts/smoke-compose.sh`
- [ ] **T5 (P2, mittel)** — PR B — Caddy als Profil `tls`
  - Surfaced by: Umfang
  - Verify: Smoke-Test mit Profil
- [ ] **T6 (P1, groß)** — PR C — Löschliste, Nacharbeiten, Doku berichtigen
  - Surfaced by: Architektur, zweiter Lauf nach Abbruch
  - Verify: zwei Smoke-Tests aus Abschnitt 6
- [ ] **T7 (P1, groß)** — PR D — Zweiter Faktor mit Pflicht, Anmeldung, Einrichtung, Zurücksetzen
  - Surfaced by: Architektur, Anmeldung ohne Sitzung und Rechtebündel
  - Verify: Rechte-Matrix, API- und E2E-Tests
- [ ] **T8 (P1, mittel)** — PR E — Leseprotokoll mit Anzeige für Familien
  - Surfaced by: Leistung, eine Zeile je Tag
  - Verify: ein API-Test je Leseweg
- [ ] **T9 (P1, mittel)** — PR E — Admin-Auskunft als Positivliste, `player:export`
  - Surfaced by: Code, Positivliste
  - Verify: API-Test Admin und Eltern
- [ ] **T10 (P2, klein)** — PR E — Mail bei neuem Zugriff
  - Surfaced by: Umfang
  - Verify: API-Test je Aufrufstelle
- [x] **T11 (P2, mittel)** — PR F — Sicherung mit age, `--identity`, LUKS in der Checkliste
  - Surfaced by: Architektur, alte Klartext-Sicherungen
  - Verify: Smoke-Tests aus Abschnitt 6

## Completion summary

- Step 0: Scope Challenge — Umfang wie vorgeschlagen, auf sechs PRs verteilt
- Reality rows: 7 von 7
- Architecture Review: 4 Punkte
- Code Quality Review: 2 Punkte
- Test Review: Übersicht erstellt, 22 fehlende Tests eingeplant
- Performance Review: 1 Punkt
- NOT in scope und What already exists: geschrieben (Abschnitte 8 und 2)
- TODOS.md updates: None
- Failure modes: 0 kritische Lücken
- Unresolved decisions: 0 (D1 entschieden am 27.12.2026)
- Outside voice: unavailable
- Parallelization: 2 Spuren
- Lake Score: N/A

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | – | – |
| Outside Review | `/plan-eng-review`, codex | Independent 2nd opinion | 0 | unavailable | – |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | issues_open | 7 Punkte, alle eingearbeitet; 22 Tests eingeplant; D1 entschieden |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | – | – |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | – | – |

- **OUTSIDE COVERAGE:** codex ist in der Cloud-Umgebung nicht installiert, und der Ersatz mit Zeitgrenze (Hintergrund-Agent) ist dort nicht verfügbar. Es gab keine unabhängige zweite Meinung.
- **VERDICT:** ENG geprüft. PR A, B und C sind baureif, PR D und E nach D1, PR F nach C.

**UNRESOLVED DECISIONS:**
- Keine. D1 (ab wann der zweite Faktor Pflicht ist) am 27.12.2026 entschieden: sobald ein sensibler Bereich eingeschaltet ist.
