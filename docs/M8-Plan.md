---
name: OpenHockey M8 Plan (Engineering Review)
status: Entwurf (Umfang und D1 warten auf Nico; Plan folgt der Empfehlung "Pilotbetrieb")
date: 2026-12-13
---

# M8 Pilotbetrieb: Engineering-Review und Plan

Geprüft: `V1-Design-Dokument.md` ("Start mit Dummy-Verein, echter Pilot erst danach", "Datenschutz-Check Pflicht vor erstem echten Verein"), `M4-Plan.md:25` ("Vereinsgründung bleibt ein CLI-Schritt"), `M7-Plan.md:13` (Alternative "Pilotbetrieb" aus der Umfangskarte vom 12.12.), README (Abschnitt "Betrieb mit Docker Compose"), der Code auf `main` aa76487 (nach PR 43).
Ziel: Ein Admin kann OpenHockey auf einem eigenen Server für den ersten echten Verein in Betrieb nehmen, ohne Seed und ohne Datenbankkenntnisse: Verein anlegen, sichern, wiederherstellen, aktualisieren, erkennen, dass etwas nicht läuft. Dazu Unterlagen, die die rechtliche Prüfung vor dem ersten echten Verein braucht.
Durchgeführt mit GStack `/plan-eng-review` (im Cloud-Thread installiert, `~/.claude/skills/gstack`). Fragen an Nico laufen über Entscheidungskarten statt über den interaktiven Fragedialog des Skills. Kein Outside Voice (kein Codex in der Cloud).

Umfang: noch offen (Karte "Was soll M8 umfassen?": Pilotbetrieb [empfohlen] / Komfort und Restpunkte / beides). Dieser Plan beschreibt die Empfehlung.

## 0. Wichtigste Befunde vorab

[KRITISCH] (Korrektheit 9/10) Ein echter Verein lässt sich nicht anlegen. Die einzige Stelle, die `clubs` schreibt, ist der Seed (`packages/db/src/seed.ts:17`, `db.insert(s.clubs).values({ name: "EC Dummy Eisbären" })`), und der ist in Produktion gesperrt (`seed.ts:7`, `NODE_ENV === "production" && ALLOW_SEED !== "1"`). Einen ersten Admin gibt es nur über `invitePerson` (`apps/api/src/admin.controller.ts:81`), und das darf nur ein Admin aufrufen. Wer heute einen echten Verein starten will, müsste SQL von Hand schreiben oder den Dummy-Verein umbenennen (samt Dummy-Konten mit bekanntem Passwort). Fix: Befehl `club:create` (Abschnitt 1, Punkt 1).

[KRITISCH] (Datenverlust 9/10) Es gibt keine Sicherung. Die Daten liegen nur im Volume `dbdata` (`docker-compose.yml`, `volumes: [dbdata:/var/lib/postgresql/data]`). Ein `docker compose down -v`, eine kaputte Platte oder eine fehlgeschlagene Migration, und Termine, Zusagen, Einwilligungen und das Audit-Log sind weg. Fix: Backup-Dienst im Compose mit Rotation, ein Wiederherstellungsskript und ein Test, der beides in der CI wirklich durchspielt (Abschnitt 1, Punkt 2).

[KRITISCH] (Betrieb 8/10) Updates haben keinen sicheren Ablauf. Migrationen laufen nur vorwärts (`packages/db/src/migrate.ts:7`, Drizzle-Migrator ohne Down-Migrationen). Ein Update ohne Sicherung direkt davor lässt sich nicht zurückdrehen. Fix: `scripts/update.sh` sichert zuerst, baut, migriert, wartet auf den Health-Check und sagt bei Fehlern, wie man zurückkommt (Abschnitt 1, Punkt 3).

[WICHTIG] (Betrieb 8/10) Der Health-Check sagt immer "ok". `HealthController` (`apps/api/src/app.controller.ts:14`, `@Get("health") health() { return { status: "ok" }; }`) prüft weder die Datenbank noch den Mail-Worker. Im Compose hat weder `api` noch `web` einen `healthcheck` und keiner der Dienste `restart:`. Nach einem Neustart des Servers bleibt OpenHockey aus; fällt der Worker-Takt aus (`notifications.ts:73`), gehen keine Mails und Erinnerungen mehr raus, und niemand merkt es.

[WICHTIG] (Betrieb 7/10) Kein geordnetes Herunterfahren. `main.ts` ruft `app.enableShutdownHooks()` nicht auf, also läuft `onModuleDestroy` (`notifications.ts:83`) bei `docker compose stop` nie. Dazu startet die API als PID 1 (`docker/api.Dockerfile`, `CMD ["./node_modules/.bin/tsx", "src/main.ts"]`) ohne Init-Prozess: Docker wartet 10 Sekunden und beendet hart. Eine gerade laufende SMTP-Sendung bricht ab; die Outbox schickt sie danach noch einmal (doppelte Mail). Fix: `init: true` im Compose und `enableShutdownHooks()`.

[WICHTIG] (Datenschutz 8/10) Unterlagen für die Prüfung fehlen. Das Projekt hat sich festgelegt, vor dem ersten echten Verein eine Datenschutzprüfung zu machen (V1-Design-Dokument; Repo bleibt bis dahin privat, Nico 11.12.). Was der Verein dafür braucht, steckt heute verstreut im README und in Code-Konstanten: Verarbeitungsverzeichnis, technische und organisatorische Maßnahmen, Löschfristen, Liste der Dienstleister. Fix: `docs/datenschutz/` mit Vorlagen, die aus dem Code belegt sind, plus Impressum- und Datenschutz-Links in der App (Abschnitt 1, Punkte 5 und 6).

[INFORMATIONAL] (Datenschutz 7/10) Das Audit-Log wird nie gelöscht. `audit_log` hat keine Bereinigung (kein `delete(s.auditLog)` außerhalb der Tests; Anonymisieren schwärzt nur `subject`, `privacy.controller.ts:72`). Wie lange es aufbewahrt werden darf, ist eine Rechtsfrage. M8 dokumentiert das im Löschkonzept als offenen Punkt für die Prüfung und baut keine Löschung.

## 1. Scope-Check

**M8 (Vorschlag "Pilotbetrieb"):**

1. **Verein anlegen per Befehl.** `pnpm --filter @openhockey/api club:create --name "EC Musterstadt" --admin-email a@example.org --admin-name "Vorname Nachname" [--timezone Europe/Berlin]`, im Betrieb `docker compose run --rm api pnpm club:create ...`. Eine Transaktion: `clubs`, `club_settings`, erster Admin über das vorhandene `invitePerson(tx, clubId, null, { clubRole: "admin", staff: [], parentOfPlayerIds: [] })` und eine Zeile im Audit-Log (`action: "club:create"`, `actorId: null`). Neue E-Mail: Konto plus Mail "Passwort setzen" (`invite_new`), bestehendes Konto: Einladung zum Bestätigen (`invite_existing`). Die Mail verschickt die laufende API aus der Outbox (Takt 15 s); der Befehl sagt das und warnt, wenn `SMTP_URL` fehlt. Abbruch bei gleichem Vereinsnamen (Schutz gegen doppeltes Ausführen), mit `--force` trotzdem. Zeitzone wird mit `Intl.DateTimeFormat` geprüft. Läuft bewusst auch in Produktion; Ausgabe: Vereins-ID und nächster Schritt ("Saison und Teams unter Stammdaten anlegen"). `--resend --admin-email ...` erzeugt die Einladung für einen bestehenden Verein neu (z. B. Link abgelaufen oder Mail falsch eingestellt); "Passwort vergessen" geht auch, weil das Konto existiert.
2. **Sicherung und Wiederherstellung.**
   - Neuer Dienst `backup` im Compose: Image `prodrigestivill/postgres-backup-local:16` (MIT, [Docker Hub](https://hub.docker.com/r/prodrigestivill/postgres-backup-local), [Quelle](https://github.com/prodrigestivill/docker-postgres-backup-local)), Version fest gepinnt. `SCHEDULE="0 3 * * *"`, `TZ=Europe/Berlin`, Aufbewahrung nach D1 (Empfehlung 7 Tage, 4 Wochen, 3 Monate), Ziel `${BACKUP_DIR:-./backups}` auf dem Host. Format: `pg_dump` als `.sql.gz`, mit allen Schemas. Wichtig: das Schema `drizzle` (Migrationsstand) muss mit, sonst versucht `migrate` nach einer Wiederherstellung alle Migrationen erneut. Der Standard des Images (`POSTGRES_EXTRA_OPTS=-Z1`) schränkt das Schema nicht ein; der Plan setzt den Wert ausdrücklich und der CI-Test prüft es.
   - `scripts/backup-now.sh`: Sicherung sofort (`docker compose exec backup /backup.sh`), gibt die Datei aus. Wird von `update.sh` benutzt.
   - `scripts/restore.sh <datei>`: fragt nach (Eingabe `WIEDERHERSTELLEN`, `--yes` nur für die CI), stoppt `api`, `web` und `backup`, legt die Datenbank leer neu an (`dropdb`/`createdb` im Container `db`), spielt die Datei mit `psql -v ON_ERROR_STOP=1` ein, startet `migrate` (holt eine ältere Sicherung auf den Stand des Codes) und dann den Rest. Bricht ab, wenn die Datei fehlt oder leer ist, bevor irgendetwas gelöscht wird.
   - Die Sicherung liegt auf demselben Server. Eine Kopie außer Haus (verschlüsselt, z. B. restic, BSD-2) beschreibt `docs/Betrieb.md`; eingebaut wird sie nicht (Zugangsdaten und Ziel sind Sache des Vereins, Adapter-Grundsatz).
3. **Update-Ablauf.** `scripts/update.sh <tag>`: prüft sauberen Arbeitsbaum, `git fetch --tags`, `git checkout <tag>`, `backup-now.sh`, `docker compose build`, `docker compose up -d` (der Dienst `migrate` läuft vor `api`, schon heute über `depends_on ... service_completed_successfully`), wartet bis `/api/health` 200 mit der neuen Version liefert (höchstens 3 Minuten). Bei Fehler: Ausgabe der Sicherungsdatei und der zwei Befehle zum Zurückgehen (`git checkout <alter tag>`, `scripts/restore.sh <datei>`). Kein automatisches Zurückrollen: das Einspielen löscht alles seit der Sicherung, das soll ein Mensch entscheiden.
4. **Health-Check und Neustart.**
   - `GET /health` (über das Web `/api/health`) prüft `select 1` (Zeitlimit 2 s) und ob der Worker-Takt in den letzten 60 s lief (Herzschlag in `NotificationWorker`, gesetzt am Anfang jedes 15-s-Takts, unabhängig von der `busy`-Sperre). 200 `{ status: "ok", version }` oder 503 `{ status: "error", checks: { db: "ok"|"fail", worker: "ok"|"stale" } }`. Keine Fehlertexte, keine Hostnamen in der Antwort (der Pfad ist öffentlich erreichbar). In Tests (`NODE_ENV=test`, Worker aus) zählt nur die Datenbank.
   - Compose: `restart: unless-stopped` für `db`, `api`, `web`, `backup`; `init: true` für `api` und `web`; `healthcheck` für `api` (`node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`, das Slim-Image hat kein curl) und `web` (gleich, Port 3000). `web` hängt an `api: service_healthy`.
   - Web-Image: `ENV HOSTNAME=0.0.0.0`. Next.js im Standalone-Modus bindet an `process.env.HOSTNAME`, und Docker setzt `HOSTNAME` auf die Container-ID; der Health-Check über 127.0.0.1 ginge sonst ins Leere. (Mittel sicher 6/10, beim Bau mit dem Smoke-Test prüfen.)
   - `main.ts`: `app.enableShutdownHooks()`.
   - Protokolle: `logging: { driver: json-file, options: { max-size: 10m, max-file: "5" } }` für alle Dienste, damit Logs nicht unbegrenzt wachsen (sie können Fehlertexte mit Personenbezug enthalten).
5. **Impressum und Datenschutzhinweise in der App.** Neue optionale Einstellungen `IMPRINT_URL` und `PRIVACY_URL` (https), Warnung beim Start in Produktion, wenn sie fehlen. Öffentlicher Endpunkt `GET /instance` → `{ imprintUrl, privacyUrl, version }`. Die Web-App zeigt beide Links in einer Fußzeile auf jeder Seite, auch auf Anmeldung, Passwort vergessen und Einladung (ohne Anmeldung erreichbar). Je Instanz, nicht je Verein: eine Instanz hat meist einen Verein (`M4-Plan.md:25`), und Impressum und Datenschutzerklärung gehören zum Betreiber.
6. **Betriebs- und Datenschutzunterlagen** (Vorlagen, keine Rechtsberatung, als Grundlage für die rechtliche Prüfung):
   - `docs/Betrieb.md`: Voraussetzungen, Installation mit TLS-Proxy (Beispiel-Caddyfile, Caddy Apache-2.0, mit Maskierung von `/api/calendar/` im Zugriffslog, siehe README M6), ersten Verein anlegen, Sicherung und Wiederherstellung, Kopie außer Haus, Update und Zurückgehen, Überwachung (Health-URL in einen externen Uptime-Dienst, z. B. Uptime Kuma MIT), Geheimnisse (`APP_SECRET` und VAPID nie wechseln), Protokolle.
   - `docs/datenschutz/README.md` (Zweck, Hinweis "Vorlage, vor Einsatz prüfen lassen"), `Verarbeitungsverzeichnis.md` (Art. 30: Konten, Termine und Zusagen, Ausfallmeldung nur "nicht verfügbar bis", Helfer und Fahrten, Benachrichtigungen per Mail und Push, Kalender-Abo, Auskunft und Löschung; je Tätigkeit Zweck, Betroffene, Daten, Empfänger, Frist), `TOM.md` (Art. 32, nur was der Code wirklich tut, mit Datei-Verweis), `Loeschkonzept.md` (Tabelle aller Fristen, siehe Abschnitt 3), `Dienstleister.md` (Hoster, Mailserver, Push-Dienste von Google, Mozilla, Apple, Microsoft; keine Analyse- oder Tracking-Dienste), `Datenschutzhinweise-Vorlage.md` (für Eltern und Spieler, in einfacher Sprache).
7. **Fehlgeschlagene Mails sichtbar.** In der Verwaltung (nur Admin) ein Hinweis "In den letzten 7 Tagen konnten N Mails nicht zugestellt werden. Bitte den Mailserver (SMTP_URL) prüfen.", wenn N > 0. Eine Zählabfrage auf `notifications` (eigener Verein, Kanal E-Mail, Status `failed`). Ohne das fällt ein falsches SMTP-Passwort erst auf, wenn Eltern sich beschweren.

**Raus (später):** fertige Images in einer Registry (GHCR) statt Bau aus dem Quellcode (sinnvoll erst mit öffentlichem Repo), automatische Kopie außer Haus, Verschlüsselung der lokalen Sicherung, Überwachung mit Metriken (Prometheus o. ä.), mehrere API-Instanzen hinter einem Lastverteiler, Vereinsgründung über die Oberfläche, Löschung nach Austritt und Bereinigung des Audit-Logs (beides Rechtsfragen, erst nach der Prüfung), Komfort und Restpunkte (Serien "ab hier alle", 429 ohne Retry-After, doppelte Saisonnamen, Checkboxen mobil, ISSUE-005 aus QA-Lauf 11, flackernder Test `spieltag.test.ts`).

**Komplexität [estimated]:** etwa 22 geänderte oder neue Dateien: `apps/api/src/club-create.ts` (neu, Befehl), `apps/api/package.json` (Skript), `apps/api/src/app.controller.ts` (Health, `/instance`), `apps/api/src/notifications.ts` (Herzschlag), `apps/api/src/main.ts`, `apps/api/src/config.ts`, `apps/api/src/admin.controller.ts` oder `app.controller.ts` (Zählung fehlgeschlagener Mails), `docker-compose.yml`, `docker/web.Dockerfile`, `.env.example`, `scripts/backup-now.sh`, `scripts/restore.sh`, `scripts/update.sh` (neu), `scripts/smoke-compose.sh`, Web `app/layout.tsx` plus `lib/Footer.tsx` (neu), `app/admin/page.tsx`, `docs/Betrieb.md`, sechs Dateien unter `docs/datenschutz/`, README, CHANGELOG. Tests: `club-create.test.ts`, `health.test.ts`, `docs-sync.test.ts`, E2E-Fußzeile. Die Komplexitätsschranke des Skills (8+ Dateien) greift, gut die Hälfte sind Dokumente und Skripte.

**Struktur (Skill-Frage `plan-eng-review-structure`):**
- Original-Anordnung: eigenes `OpsModule` mit `HealthService`, `InstanceController` und einem `BackupService`, der Sicherungen aus der API heraus anstößt. 3 neue Klassen.
- Kleinere Anordnung (empfohlen): Health und `/instance` im vorhandenen `HealthController`, Herzschlag als Feld im vorhandenen `NotificationWorker`, Sicherung komplett außerhalb der API (Compose-Dienst plus Skripte), `club:create` als Skript ohne Nest-Kontext (nur `createDb` und `invitePerson`). 0 neue Server-Klassen, gleiche Funktionen, gleiche Tests. Die API braucht dafür keinen Zugriff auf Docker oder das Dateisystem des Hosts, das ist auch sicherer.
- Der Plan folgt der kleineren Anordnung. Keine offenen Abhilfen hängen daran.

**Bibliotheken:** keine neue npm-Abhängigkeit. Neu im Compose: `prodrigestivill/postgres-backup-local` (MIT). In der Doku als Beispiele: Caddy (Apache-2.0), restic (BSD-2-Clause), Uptime Kuma (MIT). Alle AGPL-verträglich. [Layer 1]

## 2. Architektur

```
 Betreiber (Shell auf dem Server)
   │
   ├─ club:create ──► Transaktion: clubs + club_settings + invitePerson(admin) + audit_log
   │                    └─ Outbox: invite_new / invite_existing ──► API-Worker (15 s) ──► SMTP
   │
   ├─ update.sh <tag> ──► backup-now.sh ──► build ──► up -d ──► migrate ──► api ──► warten auf /health 200 + Version
   │                        │                                    │ Fehler
   │                        ▼                                    ▼
   │                  backups/last/…sql.gz            Hinweis: git checkout <alt> + restore.sh <datei>
   │
   └─ restore.sh <datei> ──► Datei prüfen ──► stop api/web/backup ──► dropdb/createdb ──► psql ON_ERROR_STOP ──► migrate ──► up

 Docker Compose
   db (restart) ◄── backup (03:00 Europe/Berlin, Rotation D1) ──► ./backups
    ▲
   migrate (einmal) ──► api (restart, init, healthcheck /health: DB + Worker-Herzschlag)
                          ▲
                        web (restart, init, healthcheck, HOSTNAME=0.0.0.0) ◄── TLS-Proxy (Betreiber) ◄── Browser
                          └─ Fußzeile: GET /api/instance → Impressum, Datenschutz
```

Befunde:

[KRITISCH] (Datenverlust 8/10) Wiederherstellen über eine volle Datenbank. Eine `.sql.gz` aus `pg_dump` ohne `--clean` legt Tabellen mit `CREATE TABLE` an; in eine bestehende Datenbank eingespielt, bricht sie ab oder mischt alte und neue Zeilen, je nachdem ob `ON_ERROR_STOP` gesetzt ist. Darum legt `restore.sh` die Datenbank leer neu an und setzt `ON_ERROR_STOP=1`. Vorher müssen `api`, `web` und `backup` stehen, sonst hält eine offene Verbindung `dropdb` auf (Fehler "database is being accessed by other users"). Der CI-Test spielt den ganzen Weg durch.

[WICHTIG] (Sicherheit 8/10) Sicherungen enthalten alle personenbezogenen Daten, auch von Kindern. Das Verzeichnis gehört nur dem Betreiber: `backup.sh` des Images schreibt als Container-Nutzer; `docs/Betrieb.md` sagt `chmod 700 backups`, und `backups/` kommt in `.gitignore` und `.dockerignore` (sonst landet es im Build-Kontext der Images). Die Löschfristen gelten auch für Sicherungen: eine gelöschte Person steht bis zum Ablauf der Rotation noch in alten Dateien. Das kommt ins Löschkonzept und ist der Grund für D1.

[WICHTIG] (Sicherheit 7/10) `club:create` verlangt Shell-Zugriff auf den Server, keine neue Netzwerk-Schnittstelle. Es gibt bewusst keinen HTTP-Endpunkt "Verein anlegen" und kein Bootstrap-Token: wer die Shell hat, hat ohnehin die Datenbank. Das hält die Angriffsfläche gleich.

[WICHTIG] (Betrieb 7/10) Der Health-Check darf nicht zur Neustart-Schleife werden. Docker startet einen Container mit `unhealthy` von selbst nicht neu (nur `restart:` bei Absturz), der Health-Check steuert hier nur `depends_on` und die externe Überwachung. Fällt die Datenbank aus, meldet die API 503, bleibt aber laufen und ist nach der Rückkehr der Datenbank sofort wieder gesund (der `pg`-Pool baut Verbindungen neu auf). Test: DB-Abfrage schlägt fehl → 503, danach wieder 200.

[INFORMATIONAL] (Sicherheit 6/10) `/instance` und `/health` sind ohne Anmeldung erreichbar und verraten die Version. Das erleichtert das Ausnutzen bekannter Lücken etwas, ist aber für `update.sh` und den Support nötig. Annehmbar, weil das Repo ohnehin die Versionen offenlegt, sobald es öffentlich ist. Medium confidence.

**Ein echter Fehlerfall je neuem Weg:**
- `club:create`: Mailserver falsch eingestellt, die Einladung bleibt `failed`. Der Befehl warnt bei fehlender `SMTP_URL`; danach zeigt es niemand an, weil es noch keinen Admin gibt. Abhilfe: `club:create --resend` erzeugt die Einladung neu, und `docs/Betrieb.md` nennt "Passwort vergessen" als zweiten Weg.
- Sicherung: Platte voll. Das Image bricht ab, die alte Rotation bleibt. Sichtbar nur im Log des Dienstes und über dessen eigenen Health-Check (`HEALTHCHECK_PORT`); `docs/Betrieb.md` empfiehlt, den Dienst `backup` mit zu überwachen.
- Update: Migration schlägt fehl. `migrate` endet mit Fehler, `api` startet nicht (vorhanden), `update.sh` meldet nach 3 Minuten den Fehler mit den Befehlen zum Zurückgehen. Die Sicherung von direkt davor liegt bereit.
- Health: Worker hängt (z. B. SMTP-Aufruf ohne Zeitlimit). Der Herzschlag wird am Anfang des Takts gesetzt, ein hängender Lauf blockiert nur den eigenen Kanal (`busy`), nicht den Takt. Darum zeigt `stale` nur einen wirklich toten Takt. Ein hängender SMTP-Aufruf ist ein eigener Fehler; nodemailer hat Standard-Zeitlimits (Verbindung 2 min), das reicht.

**Zwei Formen (design-twice):** Die neue Grenze ist `club:create`. Form A: Skript ruft `invitePerson` direkt mit eigenem `createDb` (gewählt). Form B: Skript ruft einen internen HTTP-Endpunkt der laufenden API mit einem Einmal-Token. B hält die Logik "Admin anlegen" hinter der API, braucht aber Token-Erzeugung, -Ablage und einen Endpunkt, der nie öffentlich sein darf. A nutzt dieselbe Funktion wie die Admin-Oberfläche (eine Stelle für die Regeln, keine "zwei Wege für eine Aufgabe") und hat keine Netzwerkfläche. Rote Flaggen geprüft: keine.

## 3. Codequalität

[WICHTIG] (Wartbarkeit 8/10) Löschfristen stehen dann an zwei Stellen (Hand-synchronisierte Liste). Die Fristen leben im Code (`OUTBOX_RETENTION_MS` in `notifications.ts`, `FEED_IDLE_DAYS = 180` in `calendar-feed.ts:12`, `INVITE_VALID_MS` in `admin.controller.ts:16`, Sitzung `expiresIn: 60 * 60 * 24 * 14` in `auth.ts:36`, `ERASURE_REQUEST_DEDUP_MS` in `privacy.controller.ts:22`) und künftig in `Loeschkonzept.md`. Fix: Test `docs-sync.test.ts` liest die Tabelle im Löschkonzept (feste Zeilen-Schlüssel wie `outbox`, `kalender_abo`) und vergleicht mit den exportierten Konstanten. Ändert jemand eine Frist im Code, schlägt der Test fehl, bis das Dokument stimmt. Die Backup-Frist kommt aus `docker-compose.yml` (gleicher Test, Wert per Regex).

[WICHTIG] (Wartbarkeit 7/10) `invitePerson` erwartet `invitedBy: string` (`admin.controller.ts:81`). Für `club:create` gibt es keinen einladenden Nutzer; die Spalte `club_invitations.invited_by` ist nullable (`schema.ts`, `invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" })`), `audit_log.actor_id` auch. Typ auf `string | null` erweitern, keine zweite Funktion.

[INFORMATIONAL] (Wartbarkeit 7/10) Die Version steht in `VERSION` und in `package.json` (beide `0.1.0`). Health und `/instance` lesen `VERSION` einmal beim Start; der vorhandene Release-Ablauf (`/ship`) pflegt beide. Kein drittes Feld.

[INFORMATIONAL] (Wartbarkeit 6/10) Die Shell-Skripte folgen `scripts/smoke-compose.sh` (`set -euo pipefail`, deutsche Meldungen, `COMPOSE_PROJECT_NAME` respektieren). Gemeinsame Hilfen (z. B. `wait_for`) als kleine Datei `scripts/lib.sh`, weil `smoke-compose.sh`, `update.sh` und `restore.sh` sie brauchen (drei echte Aufrufer).

## 4. Tests

Vorhanden [measured: E2E 43, API 197, shared 67 laut QA-Lauf 11]. Rahmen: Vitest gegen echtes Postgres 16, Playwright mit eigener Datenbank, Compose-Smoke-Test in der CI (`scripts/smoke-compose.sh`, `.github/workflows/ci.yml`, Job `compose-smoke`).

**Neu, API:**
- `club-create.test.ts`: legt Verein, Einstellungen, Admin-Rolle, Outbox-Zeile `invite_new` und Audit-Eintrag an; gleicher Name ohne `--force` bricht ab und schreibt nichts; bestehendes Konto bekommt `invite_existing` statt eines zweiten Kontos; ungültige Zeitzone und E-Mail brechen ab; läuft mit `NODE_ENV=production` (anders als der Seed); `--resend` erzeugt eine neue Einladung.
- `health.test.ts`: 200 mit Version; DB-Fehler (Pool auf ungültige Adresse) → 503 mit `db: "fail"` und ohne Fehlertext; Herzschlag älter als 60 s → 503 `worker: "stale"`; ohne Anmeldung erreichbar. `/instance` liefert die eingestellten Links, ohne Werte `null`.
- Zählung fehlgeschlagener Mails: nur eigener Verein, nur `failed`, nur 7 Tage, nur Admin (Trainer 403).
- `docs-sync.test.ts`: siehe Abschnitt 3.

**Neu, E2E:** Fußzeile mit Impressum und Datenschutz auf `/` (Anmeldung, ohne Sitzung) und auf `/me`; ohne Einstellung keine leeren Links.

**Compose-Smoke-Test (erweitert, läuft in der CI):**
1. `up --wait` wartet jetzt auf die neuen Health-Checks von `api` und `web` (heute nur `db`).
2. `club:create` im Produktionscontainer, Mail kommt bei Mailpit an.
3. `backup-now.sh`, Datei vorhanden und nicht leer, enthält `CREATE SCHEMA drizzle`.
4. Eine Zusage ändern, `restore.sh --yes <datei>`, danach ist die Änderung weg, die Anmeldung geht, `migrate` meldet nichts zu tun.
5. `docker compose stop api` endet ohne 10-s-Wartezeit (prüft `init` und Shutdown-Hooks).

**Nicht automatisch (Checkliste in `docs/Betrieb.md`, einmal von Hand auf einem echten Server):** `update.sh` von einem Tag auf den nächsten, Neustart des Servers (alles kommt von selbst wieder), Kopie außer Haus mit restic, TLS-Proxy mit Caddy.

**Test Plan (Seiten):** `/` und `/forgot`, `/invite` (Fußzeile ohne Anmeldung), `/admin` (Hinweis fehlgeschlagene Mails). Kritischer Pfad: `club:create` → Mail → Passwort setzen → Admin legt Saison an → Sicherung → Wiederherstellung → Anmeldung geht.

## 5. Performance

[INFORMATIONAL] (7/10) Health-Check alle 30 s je Container, ein `select 1`: vernachlässigbar.

[INFORMATIONAL] (6/10) Zählung fehlgeschlagener Mails beim Öffnen der Verwaltung: `notifications` hält höchstens 30 Tage (`purgeOld`, `notifications.ts`), bei einem Verein einige tausend Zeilen [estimated]. Kein neuer Index nötig; bei Bedarf später `(club_id, status, created_at)`.

[INFORMATIONAL] (6/10) Die nächtliche Sicherung sperrt nichts (`pg_dump` liest einen Schnappschuss). Bei einer Datenbank im zweistelligen MB-Bereich [estimated] dauert sie Sekunden.

## 6. Entscheidungen

- **Umfang M8** (Karte offen): Pilotbetrieb (Empfehlung) / Komfort und Restpunkte / beides.
- **D1 Aufbewahrung der Sicherungen** (offen, Karte folgt):
  - A (empfohlen): 7 tägliche, 4 wöchentliche, 3 monatliche. Ein Fehler, der erst nach Wochen auffällt, lässt sich noch beheben; eine gelöschte Person steht höchstens etwa 3 Monate in alten Sicherungen.
  - B: nur 14 tägliche. Datensparsamer, aber ein Fehler, der nach zwei Wochen auffällt, ist nicht mehr zu beheben.
  - C: Standard des Images, 7 Tage, 4 Wochen, 6 Monate. Mehr Sicherheit, Daten Gelöschter bis etwa 6 Monate.
  - Gilt nur als Voreinstellung in `.env.example`; jeder Verein kann sie ändern. Die endgültige Frist gehört in die rechtliche Prüfung.
- **Ohne Karte entschieden (nach Projektregeln):** fertiges Backup-Image statt eigenem Skript (Projektregel "etablierte Bibliotheken statt Eigenbau"); Impressum und Datenschutz je Instanz statt je Verein; kein HTTP-Endpunkt für die Vereinsgründung; keine automatische Rückabwicklung beim Update.
- **Bindend aus früheren Entscheidungen:** Datenschutzprüfung vor dem ersten echten Verein (V1-Design-Dokument), Repo bleibt bis dahin privat (Nico 11.12.), Seed bleibt in Produktion gesperrt (`seed.ts:7`), Fremddienste nur austauschbar und mit Zugangsdaten des Vereins (Kopie außer Haus daher nur dokumentiert).

## 7. Abhängigkeiten und Reihenfolge

Ein PR. Keine Migration (keine Schemaänderung). Kein Bezug zu offenen PRs.

## 8. NOT in scope

Siehe "Raus (später)" in Abschnitt 1. Dazu: keine Änderung an Rechten, Rollen oder Fachabläufen; keine eigene Hosting-Anleitung für einzelne Anbieter; keine Rechtsberatung in den Vorlagen (jede Datei sagt das oben).

## 9. Was es schon gibt

- Einladungsweg für neue und bestehende Konten mit Mail aus der Outbox: `invitePerson` (`admin.controller.ts:81`), `enqueueSystemMail`, `invite_new`/`invite_existing` in `notifications.ts`. `club:create` nutzt ihn unverändert.
- Migration als eigener Compose-Dienst vor der API (`docker-compose.yml`, `migrate` mit `service_completed_successfully`).
- Seed-Sperre in Produktion (`seed.ts:7`).
- Bereinigung der Outbox nach 30 Tagen und der Kalender-Abos nach 180 Tagen (`notifications.ts:75-79`), Anonymisieren beim Konto löschen (`privacy.controller.ts`). Das Löschkonzept beschreibt diese Abläufe, es baut keine neuen.
- Compose-Smoke-Test in der CI (`scripts/smoke-compose.sh`), wird erweitert statt ersetzt.
- README-Abschnitte zu Betrieb, Push und Kalender-Abo: wandern nach `docs/Betrieb.md`, das README verweist nur noch.

## 10. Umsetzungsschritte

1. API: `invitePerson` mit `invitedBy: string | null`; `club-create.ts` mit Argumenten, Prüfungen, `--force`, `--resend`; Skript in `package.json`; Tests.
2. API: Herzschlag im Worker, Health mit DB und Worker, `/instance`, `IMPRINT_URL`/`PRIVACY_URL` in `config.ts` mit Start-Warnung, `enableShutdownHooks()`; Zählung fehlgeschlagener Mails; Tests.
3. Compose und Images: `backup`, `restart`, `init`, Health-Checks, `depends_on: service_healthy`, Log-Rotation, `HOSTNAME=0.0.0.0`; `.env.example` (`BACKUP_DIR`, Aufbewahrung, `IMPRINT_URL`, `PRIVACY_URL`); `.gitignore`/`.dockerignore`.
4. Skripte: `lib.sh`, `backup-now.sh`, `restore.sh`, `update.sh`; Smoke-Test erweitern.
5. Web: `Footer.tsx` in `layout.tsx`, Hinweis in `/admin`; E2E.
6. Doku: `docs/Betrieb.md`, `docs/datenschutz/*`, `docs-sync.test.ts`, README kürzen und verweisen, CHANGELOG.
7. `/review`, danach `/security-review` (Skripte, öffentliche Endpunkte, Sicherungsrechte) und `/qa`.

## Worktree-Parallelisierung

| Schritt | Module | Hängt ab von |
|---|---|---|
| 1, 2 API | `apps/api` | — |
| 3, 4 Compose und Skripte | `docker-compose.yml`, `docker/`, `scripts/` | 2 (Health-Pfad) |
| 5 Web | `apps/web`, `apps/e2e` | 2 (`/instance`) |
| 6 Doku | `docs/`, README | 1 bis 4 (Fakten) |

Lohnt kaum: alles ist klein, und 3 bis 6 hängen am Health- und Instance-Vertrag aus 2. Ein Strang, Reihenfolge wie oben.

## Fehlerarten

| Weg | Fehler | Abgedeckt | Sichtbar |
|---|---|---|---|
| `club:create` | doppelt ausgeführt | Namensprüfung, Test | ja, Meldung |
| `club:create` | Mail geht nicht raus | Warnung bei fehlender `SMTP_URL`, `--resend`, Test | teilweise (Log, Mailpit/SMTP) |
| Sicherung | Platte voll, Dienst steht | Image-Health-Check, Doku | nur mit Überwachung |
| Sicherung | Schema `drizzle` fehlt | Smoke-Test prüft `CREATE SCHEMA drizzle` | ja, CI rot |
| Wiederherstellung | in volle Datenbank | `dropdb`/`createdb`, `ON_ERROR_STOP`, Smoke-Test | ja, Abbruch |
| Wiederherstellung | falsche oder leere Datei | Prüfung vor dem Löschen | ja, Abbruch |
| Update | Migration schlägt fehl | `migrate` vor `api`, `update.sh` meldet Rückweg | ja |
| Betrieb | Server startet neu | `restart: unless-stopped`, Checkliste | ja |
| Betrieb | Worker-Takt tot | Herzschlag, 503, Test | ja, mit Überwachung |
| Betrieb | SMTP-Passwort falsch | Hinweis in der Verwaltung, Test | ja, für Admins |
| Betrieb | Logs wachsen unbegrenzt | Log-Rotation | nein, verhindert |

Keine stille Lücke ohne Test und ohne Fehlerbehandlung.

## Implementation Tasks

Aus den Befunden dieses Reviews, jeder Punkt hängt an einem Befund.

- [ ] **T1 (P1, Mensch ~3h / CC ~20min)** — api — `club:create` mit `invitePerson(..., null)`, `--force`, `--resend`. Verify: `club-create.test.ts`, Smoke-Test Schritt 2.
- [ ] **T2 (P1, Mensch ~2h / CC ~15min)** — api — Health mit DB und Worker-Herzschlag, `/instance`, `enableShutdownHooks()`. Verify: `health.test.ts`, Smoke-Test Schritt 5.
- [ ] **T3 (P1, Mensch ~2h / CC ~15min)** — compose — Dienst `backup`, `restart`, `init`, Health-Checks, Log-Rotation, `HOSTNAME`. Verify: Smoke-Test Schritt 1 und 3.
- [ ] **T4 (P1, Mensch ~3h / CC ~20min)** — scripts — `restore.sh`, `backup-now.sh`, `update.sh`, `lib.sh`. Verify: Smoke-Test Schritt 4, Checkliste Update.
- [ ] **T5 (P2, Mensch ~1h / CC ~10min)** — web — Fußzeile, Hinweis fehlgeschlagene Mails. Verify: E2E, API-Test Zählung.
- [ ] **T6 (P1, Mensch ~6h / CC ~30min)** — docs — `Betrieb.md`, `datenschutz/*`, `docs-sync.test.ts`, README, CHANGELOG. Verify: `docs-sync.test.ts`, Durchsicht durch Nico vor der rechtlichen Prüfung.

## Abschluss

- Scope Challenge: Umfang nach Empfehlung, Karte offen; kleinere Anordnung (0 neue Server-Klassen).
- Architektur: 4 Befunde (1 kritisch, eingearbeitet). Codequalität: 4 (eingearbeitet). Tests: Plan oben, kritische Lücken: keine. Performance: 3 Hinweise, nichts zu tun.
- Offene Entscheidungen: Umfang M8, D1 Aufbewahrung.
- Outside Voice: nicht gelaufen (kein Codex in der Cloud).

REALITY: premise-table pass Seed einziger Schreiber von clubs, kein Backup, Health statisch, keine Shutdown-Hooks geprüft (unverified=1: HOSTNAME-Verhalten Next standalone) `packages/db/src/seed.ts:17`
REALITY: already-done pass nichts davon auf main aa76487 oder in offenen PRs `docker-compose.yml`
REALITY: surface-check pass Image-Optionen auf Docker Hub nachgelesen (SCHEDULE, BACKUP_KEEP_*, /backup.sh, Standard -Z1) `docs/M8-Plan.md` Abschnitt 1
REALITY: binding-decisions pass Datenschutzprüfung vor echtem Verein, Repo privat, Seed gesperrt, Adapter-Grundsatz übernommen `docs/V1-Design-Dokument.md:47`
REALITY: numbers pass Testzahlen aus QA-Lauf 11, Dateizahl und Aufwand als [estimated] markiert `docs/M8-Plan.md` Abschnitt 1
REALITY: deferred-asks pass Umfangskarte M7 nannte Backups, Update-Ablauf, Health-Check, Unterlagen; alle vier drin `docs/M7-Plan.md:13`
REALITY: pr-count pass ein PR `docs/M8-Plan.md` Abschnitt 7
