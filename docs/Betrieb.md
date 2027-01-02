# OpenHockey betreiben

Diese Anleitung führt durch den Betrieb für einen echten Verein: Installation, erster Verein, Sicherung, Wiederherstellung, Update und Überwachung. Sie setzt einen eigenen Linux-Server mit Docker voraus, keine Datenbankkenntnisse.

Vor dem ersten echten Verein gehört eine Datenschutzprüfung dazu. Die Unterlagen dafür liegen in [docs/datenschutz/](datenschutz/README.md).

## Voraussetzungen

Ausführlich mit Größen, Netz, Mail und Pflichten: **[Anforderungen an den Server](Server-Anforderungen.md)**. Kurz:

- Linux-Server (2 vCPU, 4 GB RAM, 40 GB SSD; mit Video 4 vCPU, 8 GB, ab 120 GB) mit Docker Engine 25 oder neuer und dem Compose-Plugin, Standort möglichst in der EU.
- Eine Domain (z. B. `openhockey.verein.example`), die auf den Server zeigt.
- Mailversand über SMTP oder Microsoft 365 (siehe [Mail](#mail)), sonst funktionieren Einladungen und „Passwort vergessen“ nicht.
- `git`, `curl`.

## Installation

```bash
git clone <Repo-Adresse> openhockey && cd openhockey
git checkout v0.14.1           # immer eine feste Version, nie main
cp .env.example .env
chmod 600 .env
mkdir -m 700 backups
```

In `.env` setzen:

| Variable | Wert |
|---|---|
| `POSTGRES_PASSWORD` | langes Zufallspasswort (`openssl rand -base64 24`) |
| `APP_SECRET` | langes Zufallsgeheimnis, mindestens 32 Zeichen (`openssl rand -base64 32`), sonst startet die API nicht. **Nie wechseln**: damit sind gespeicherte Schlüssel und die zweiten Faktoren verschlüsselt. Mit einem neuen Wert kann sich niemand mit zweitem Faktor mehr anmelden, bis er mit `mfa:reset` zurückgesetzt ist. Nur wenn ein älterer Wert zu kurz ist, muss er einmal ersetzt werden: vorher sichern, danach die Zugangsdaten der Anschlüsse und des Fitness-Anbieters, das Vereinskonto und die zweiten Faktoren neu einrichten; Athleten verbinden ihr Fitnesskonto neu, und Push-Mitteilungen schaltet jede Person neu ein |
| `WEB_PORT` | wo die Web-App ohne TLS lauscht. Voreinstellung `127.0.0.1:3000` (nur auf dem Server selbst); nur ändern, wenn der Proxy auf einem anderen Rechner läuft (siehe [TLS-Proxy](#tls-proxy-davor)) |
| `WEB_URL` | öffentliche Adresse mit `https://`, z. B. `https://openhockey.verein.example` |
| `SMTP_URL` | z. B. `smtp://benutzer:passwort@smtp.example.org:587`. Im Betrieb nur verschlüsselt, siehe [Mail](#mail) |
| `MAIL_FROM` | Absender, z. B. `EC Musterstadt <openhockey@verein.example>` |
| `MAIL_TRANSPORT`, `SMTP_OAUTH`, `MS_*` | nur für Microsoft 365 ohne SMTP-Passwort, siehe [Mail](#mail) |
| `MAIL_MAX_PER_MINUTE` | optional, höchstens so viele Mails je Minute, 4 bis 10000 (leer: ohne Grenze, bei Microsoft 365 automatisch 30) |
| `IMPRINT_URL`, `PRIVACY_URL` | Links zu Impressum und Datenschutzerklärung des Vereins (`https://`). Erscheinen in der Fußzeile jeder Seite |
| `SOURCE_URL` | Link „Quellcode (AGPL-3.0)“ in der Fußzeile, leer = offizielles Repo. Wer OpenHockey verändert betreibt, muss den geänderten Quellcode anbieten (AGPL-3.0, Abschnitt 13) und trägt hier sein Repo ein |
| `VAPID_*` | optional für Push, siehe README. **Nie wechseln**, sonst sind alle Geräte-Abos ungültig |
| `BACKUP_DIR`, `BACKUP_KEEP_DAYS`, `BACKUP_KEEP_WEEKS`, `BACKUP_KEEP_MONTHS` | optional, Voreinstellung `./backups`, 7 Tage, 4 Wochen, 3 Monate |
| `BACKUP_TZ` | optional, Zeitzone für die nächtliche Sicherung um 3 Uhr, Voreinstellung `Europe/Berlin` |
| `BACKUP_AGE_RECIPIENT` | optional, vor Bereichen mit sensiblen Daten Pflicht: öffentlicher Schlüssel (`age1…`), mit dem Sicherungen verschlüsselt werden, siehe [Sicherungen verschlüsseln](#sicherungen-verschlüsseln) |
| `COMPOSE_PROFILES` | `tls` startet den mitgelieferten TLS-Proxy (siehe unten), `video` den Dienst `video-worker` für den Bereich „Video“, `video-analysis` die automatische Erkennung im Video (braucht auch `VIDEO_ANALYSIS_URL` und `VIDEO_ANALYSIS_SECRET`, siehe [Video-Analyse](Video-Analyse.md)). Mehrere mit Komma: `tls,video,video-analysis` |
| `VIDEO_STORAGE`, `S3_*` | optional ab v0.9.1: umgewandelte Videos in einem S3-kompatiblen Speicher statt im Volume, siehe „Video“ unten |

Starten:

```bash
GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose up -d --build --wait
docker compose ps        # alle Dienste "healthy" bzw. "running"
```

`GIT_COMMIT` bringt den Commit in die Fußzeile (z. B. `OpenHockey v0.14.1 (3f5e5cd)`). Ohne ihn fehlt nur der Hash. `GIT_COMMIT` nie in `.env` eintragen oder dauerhaft exportieren: sonst steht nach dem nächsten Update ein alter Hash in der Fußzeile. Immer wie oben direkt vor dem Befehl ermitteln.

Alle Dienste starten nach einem Neustart des Servers von selbst (`restart: unless-stopped`).

### TLS-Proxy davor

Die Web-App lauscht auf Port 3000 ohne TLS und ist ohne weitere Angabe nur auf dem Server selbst erreichbar. Davor gehört ein Proxy mit Zertifikat. Es gibt zwei Wege.

**Mitgelieferter Proxy (empfohlen, wenn auf dem Server noch keiner läuft).** In `.env` eintragen und neu starten:

```bash
WEB_URL=https://openhockey.verein.example
COMPOSE_PROFILES=tls          # mit Video: COMPOSE_PROFILES=tls,video
```

Der Dienst `caddy` ([Caddy](https://caddyserver.com), Apache-2.0) nimmt die Adresse aus `WEB_URL`, holt und erneuert das Zertifikat selbst und leitet `http` auf `https` um. Dafür müssen die Ports 80 und 443 von außen erreichbar und frei sein, und der DNS-Eintrag muss schon auf den Server zeigen. Das Zugriffsprotokoll liegt im Volume `caddydata`, jeden Tag eine neue Datei, nach 7 Tagen gelöscht; geheime Schlüssel in Adressen (Kalender-Abo, Links zum Passwort-Setzen) sind darin geschwärzt. Ansehen: `docker compose exec caddy tail /data/access/openhockey.log`. Kommt kein Zertifikat, steht der Grund in `docker compose logs caddy`.

**Eigener Proxy.** Wer schon einen betreibt, lässt das Profil `tls` weg und leitet auf `127.0.0.1:3000` weiter. Als Vorlage für das Protokoll dient [docker/Caddyfile](../docker/Caddyfile): Die Adressen der Kalender-Abos (`/api/calendar/…`), Abspiel-Links für Videos (`/api/video-files/…`), Links zum Passwort-Setzen (`/api/auth/reset-password/…`) und Links mit `token=`, `code=`, `state=` oder `next=` (Zieladresse nach der Anmeldung) enthalten geheime Schlüssel und gehören geschwärzt. Die Kopfzeilen `Referer` und `Location` gehören nicht ins Protokoll.

- Läuft der Proxy auf einem **anderen Rechner**, in `.env` die Adresse des Servers im internen Netz eintragen, z. B. `WEB_PORT=10.0.0.5:3000`. Der Weg vom Proxy zum Server ist dann unverschlüsselt und gehört in ein eigenes, nicht öffentliches Netz.
- Nie nur `WEB_PORT=3000`: Dann ist die App ohne TLS von überall erreichbar. Eine Firewall wie `ufw` hilft nicht, Docker öffnet veröffentlichte Ports an ihr vorbei.
- Nicht über eine `docker-compose.override.yml` lösen: Compose hängt dort angegebene Ports an die vorhandenen an, Port 3000 wäre doppelt belegt und die Web-App startet nicht.

**Größe der Anfragen:** Caddy begrenzt sie nicht. nginx lässt ohne Einstellung nur 1 MB durch und lehnt dann größere Dateien ab, zum Beispiel den mitgelieferten Testverein (knapp 2 MB) oder Bilder zu Übungen (bis 5 MB). Deshalb im `server`-Block `client_max_body_size 8m;` setzen, das reicht auch für Videos.

### Absenderadresse hinter dem Proxy (`TRUSTED_PROXIES`)

OpenHockey begrenzt Anmeldeversuche und Aufnahmeanträge je Absenderadresse. Dafür muss es wissen, welchen Proxys es glauben darf, sonst zählen alle Anfragen als eine. `TRUSTED_PROXIES` nennt deren Adressen als IP oder CIDR, durch Komma getrennt. Im mitgelieferten Compose steht schon das feste Docker-Netz (`172.28.0.0/24`), im Portainer-Stack die privaten Netze. Anpassen musst du es nur, wenn du das Netz änderst oder OpenHockey ohne Docker betreibst (dann zum Beispiel `127.0.0.1,::1`).

Der Proxy davor muss `X-Forwarded-For` setzen; Caddy und die Beispiele oben tun das. Trage nur eigene Proxys ein: Wem OpenHockey glaubt, der kann jede Absenderadresse vorgeben. Ohne die Angabe lässt sich das Aufnahmeformular nicht veröffentlichen.

## Mail

OpenHockey braucht einen Mailversand für Einladungen, „Passwort vergessen“, Erinnerungen und Mitteilungen. Es gibt vier Wege:

| Weg | Wann | Einstellungen in `.env` |
|---|---|---|
| SMTP mit Passwort | eigener Mailserver, Exchange im eigenen Haus, die meisten Mailanbieter | `SMTP_URL=smtp://benutzer:passwort@smtp.example.org:587` (Port 465: `smtps://…`), Sonderzeichen im Passwort URL-kodieren (`@` → `%40`) |
| Google Workspace | Gmail des Vereins; siehe [Google Workspace einrichten](#google-workspace-einrichten) | `SMTP_URL=smtp://smtp-relay.gmail.com:587?name=verein.example` |
| Microsoft 365 über Graph (empfohlen für Microsoft 365) | Exchange Online, auch Business Basic; geht über HTTPS, braucht keinen offenen SMTP-Port | `MAIL_TRANSPORT=microsoft-graph`, `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_SENDER` |
| Microsoft 365 über SMTP mit App-Token | wenn Graph nicht gewünscht ist | `SMTP_URL=smtp://smtp.office365.com:587` (ohne Benutzer und Passwort), `SMTP_OAUTH=microsoft` und dieselben `MS_*` |

**Warum nicht einfach SMTP mit Passwort bei Microsoft 365?** Microsoft schaltet die Anmeldung mit Benutzer und Passwort am SMTP-Server von Exchange Online ab (Standard aus ab Ende Januar 2027, schrittweise, endgültiges Ende wird 2027 angekündigt). Ein Postfach mit Mehrfaktor-Anmeldung kann sich ohnehin nicht mit Passwort anmelden. Beide Microsoft-Wege melden sich deshalb als App an (OAuth 2.0), ohne Passwort einer Person.

### Microsoft 365 einrichten

Für Microsoft 365 braucht es eine Person mit der Rolle Exchange-Administrator oder Globaler Administrator. Die Schritte sind für Business Basic und höhere Lizenzen gleich.

1. **Absender-Postfach:** Im Exchange Admin Center ein **freigegebenes Postfach** anlegen, z. B. `openhockey@verein.example` (braucht keine Lizenz). Diese Adresse ist `MS_SENDER`; `MAIL_FROM` auf dieselbe Adresse setzen, z. B. `EC Musterstadt <openhockey@verein.example>`. Microsoft nimmt nur Mails mit diesem Postfach als Absender an; OpenHockey sendet deshalb immer als `MS_SENDER` (beim SMTP-Weg mit dem Namen aus `MAIL_FROM`, bei Graph mit dem Anzeigenamen des Postfachs).
2. **App registrieren:** Im Entra Admin Center unter **App-Registrierungen** → **Neue Registrierung**, Name z. B. „OpenHockey Mail“, nur dieses Verzeichnis. Notieren: **Verzeichnis-ID (Mandant)** → `MS_TENANT_ID`, **Anwendungs-ID (Client)** → `MS_CLIENT_ID`.
3. **Geheimnis:** Unter **Zertifikate & Geheimnisse** einen geheimen Clientschlüssel anlegen, den **Wert** (nicht die ID) als `MS_CLIENT_SECRET` in `.env` eintragen. Er läuft ab (höchstens 24 Monate): Ablaufdatum in den Kalender eintragen und vorher einen neuen anlegen, sonst gehen keine Mails mehr raus (sichtbar in der Verwaltung).
4. **Recht nur für dieses eine Postfach** (in der Exchange Online PowerShell, `Connect-ExchangeOnline`). Die Objekt-ID steht im Entra Admin Center unter **Unternehmensanwendungen** → „OpenHockey Mail“ (nicht unter App-Registrierungen):

   ```powershell
   New-ServicePrincipal -AppId <MS_CLIENT_ID> -ObjectId <Objekt-ID der Unternehmensanwendung> -DisplayName "OpenHockey Mail"
   New-ManagementScope -Name "OpenHockey Postfach" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'openhockey@verein.example'"
   # Weg Graph:
   New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application Mail.Send" -CustomResourceScope "OpenHockey Postfach"
   # Weg SMTP mit App-Token stattdessen:
   New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application SMTP.SendAsApp" -CustomResourceScope "OpenHockey Postfach"
   Set-CASMailbox -Identity openhockey@verein.example -SmtpClientAuthenticationDisabled $false   # nur Weg SMTP
   # Prüfen (InScope muss True sein, bei einem anderen Postfach False):
   Test-ServicePrincipalAuthorization -Identity <MS_CLIENT_ID> -Resource openhockey@verein.example
   ```

   Greift die Rolle `Application SMTP.SendAsApp` im Mandanten nicht (Fehler `535 5.7.3` trotz `InScope True`), geht der SMTP-Weg auch nach Microsofts älterer Anleitung: `Add-MailboxPermission -Identity openhockey@verein.example -User <Objekt-ID der Unternehmensanwendung> -AccessRights FullAccess` und in Entra ID das API-Recht **Office 365 Exchange Online → SMTP.SendAsApp** (Anwendung) mit Administratorzustimmung.

   **Kein** API-Recht `Mail.Send` (Anwendung) in Entra ID erteilen: Das gälte für alle Postfächer des Vereins, auch für die des Vorstands, und hebt die Beschränkung oben auf. Änderungen brauchen bei Microsoft bis zu zwei Stunden, bis sie wirken.
5. **Eintragen und neu starten:** `MAIL_TRANSPORT=microsoft-graph` (oder `SMTP_URL=smtp://smtp.office365.com:587` und `SMTP_OAUTH=microsoft`), die vier `MS_*`-Werte, dann `docker compose up -d`. Fehlt ein Wert, startet die API nicht und nennt ihn.
6. **Testen:** Unter der Anmeldung „Passwort vergessen“ mit der eigenen Adresse auslösen. Kommt nichts an: `docker compose logs --tail 50 api` zeigt den Fehler (z. B. `HTTP 403 (ErrorAccessDenied)`: Schritt 4 fehlt oder wirkt noch nicht; `535 5.7.3` beim SMTP-Weg: SMTP für das Postfach oder den Mandanten abgeschaltet oder `SMTP.SendAsApp` fehlt).

**Mengen:** Exchange Online nimmt je Postfach höchstens 30 Mails in der Minute an. OpenHockey verteilt den Versand bei Microsoft 365 deshalb von selbst (7 Mails alle 15 Sekunden); eine Mitteilung an 300 Personen ist so nach gut 10 Minuten zugestellt. Für andere Anbieter mit Grenze `MAIL_MAX_PER_MINUTE` setzen.

**Zustellung:** Damit Mails nicht im Spam landen, im Microsoft 365 Admin Center für die eigene Domain SPF und DKIM einschalten und einen DMARC-Eintrag setzen. Microsoft ist dabei Auftragsverarbeiter des Vereins (Eintrag in [Dienstleister](datenschutz/Dienstleister.md)).

### Google Workspace einrichten

OpenHockey sendet über den SMTP-Relay-Dienst von Google Workspace. Der Server wird an seiner festen öffentlichen IP-Adresse erkannt, ein Passwort liegt nirgends. Gelesen in [Googles Anleitung](https://knowledge.workspace.google.com/admin/gmail/advanced/route-outgoing-smtp-relay-messages-through-google) am 01.01.2027, mit einem echten Konto nicht ausprobiert.

1. In der Admin-Konsole mit Administratorrechten für Gmail: **Apps → Google Workspace → Gmail → Routing → SMTP-Relay-Dienst → Konfigurieren**.
2. **Zulässige Absender:** nur Adressen in meinen Domains. Die Absenderadresse braucht so keine eigene Lizenz. „Beliebige Adressen“ nicht wählen, das lädt zum Missbrauch ein.
3. **Authentifizierung:** E-Mails nur von den angegebenen IP-Adressen annehmen, und die öffentliche IP des Servers eintragen (IPv4 und, falls vorhanden, IPv6). SMTP-Authentifizierung auslassen.
4. **Verschlüsselung:** TLS-Verschlüsselung erforderlich einschalten. OpenHockey verlangt sie im Betrieb ohnehin.
5. In `.env` die eigene Domain eintragen, dann `docker compose up -d`:

   ```bash
   SMTP_URL=smtp://smtp-relay.gmail.com:587?name=verein.example
   MAIL_FROM="EC Musterstadt <openhockey@verein.example>"
   ```

   `name` ist der Name, mit dem sich der Server bei Google meldet. Ohne ihn meldet sich der Container ohne brauchbaren Namen, und Google rät von solchen ab.
6. Testen wie bei Microsoft 365, Schritt 6. Änderungen brauchen bei Google bis zu 24 Stunden.

Hat der Server keine feste IP-Adresse, geht `SMTP_URL=smtp://benutzer%40verein.example:app-passwort@smtp.gmail.com:587` mit einem eigenen Funktionskonto und einem [App-Passwort](https://support.google.com/accounts/answer/185833) (braucht dort die Bestätigung in zwei Schritten). `MAIL_FROM` ist dann die Adresse dieses Kontos.

**Zustellung:** SPF, DKIM und DMARC für die eigene Domain setzen. Google ist dabei Auftragsverarbeiter des Vereins (Eintrag in [Dienstleister](datenschutz/Dienstleister.md)).

## Ersten Verein anlegen

Eine frische Installation enthält keinen Verein, keine Konten und keine Testdaten. Wer die Adresse zum ersten Mal öffnet, landet in der **Einrichtung**:

1. Einrichtungscode eingeben: `docker compose logs api | grep Einrichtungscode`. Er kommt aus `APP_SECRET` und schützt davor, dass Fremde die leere Installation übernehmen. Nicht weitergeben.
2. **Eigener Verein** wählen, Vereinsname, eigenen Namen, E-Mail und Passwort eintragen. Du bist damit der erste Admin und gleich angemeldet, auch wenn der Mailversand noch nicht funktioniert (gesetzt sein muss er in `.env` trotzdem, sonst startet die API nicht). Weiter geht es unter **Stammdaten** mit Saison und Teams.

Zum Ausprobieren liest man dort stattdessen den **Testverein** samt Benutzern ein ([Testverein-Datei.md](Testverein-Datei.md)), am besten in einer eigenen Installation: Er lässt sich in der App nicht löschen. Sobald es einen Verein gibt, ist die Einrichtung zu.

Weitere Vereine, eine andere Zeitzone, eine Einrichtung ohne Browser oder ein Admin, der sein Passwort per Mail setzt, gehen mit einem Befehl auf dem Server:

```bash
docker compose run --rm api pnpm club:create \
  --name "EC Musterstadt" --admin-email vorstand@verein.example --admin-name "Vorname Nachname"
```

- Optional `--timezone Europe/Berlin` (Voreinstellung).
- Der Admin bekommt eine Mail mit einem Link zum Passwort-Setzen (7 Tage gültig). Die laufende API verschickt sie innerhalb einer Minute.
- Gibt es den Vereinsnamen schon, bricht der Befehl ab und legt nichts an (Schutz gegen doppeltes Ausführen). Absichtlich trotzdem: `--force`.
- Kommt keine Mail (Mailserver falsch eingestellt, Link abgelaufen): Einstellung prüfen und `docker compose run --rm api pnpm club:create --resend --admin-email vorstand@verein.example` (bei mehreren Vereinen zusätzlich `--club-id <ID>`). Alternativ „Passwort vergessen“ auf der Anmeldeseite. Sobald das Passwort gesetzt ist, gelten ältere Links aus früheren Mails nicht mehr.
- Gibt es zu der E-Mail noch kein Konto, bricht `--resend` ab (Schutz gegen Tippfehler). Einen weiteren Admin legt `--resend` nur mit zusätzlich `--admin-name "Vorname Nachname"` an.
- Danach meldet sich der Admin an, legt unter **Stammdaten** Saison und Teams an, importiert Athleten (CSV) und lädt unter **Verwaltung** weitere Personen ein.

## Zweiter Faktor

Jede Person kann unter „Mein Konto“ → „Anmeldung und Sicherheit“ einen zweiten Faktor (Code aus einer App) einrichten. Sobald ein Bereich mit sensiblen Daten an ist (Wellness, Belastung, Fitnessdaten, Gesundheit, Körper- und Vitalwerte) oder eins der Module „Mitglieder und Adressen“ und „Finanzen“, ist er Pflicht für Admins und für alle, die diese Daten sehen dürfen. Ohne ihn ruhen diese Rechte und die Admin-Rolle, das Konto selbst funktioniert weiter und zeigt einen Hinweis mit Link.

Handy verloren:

- Mit einem Wiederherstellungscode anmelden, mit einem zweiten abschalten und neu einrichten. Jeder Code gilt nur einmal.
- Keine Codes mehr: Ein anderer Admin setzt den Faktor unter „Verwaltung“ bei der Person zurück (nur, wenn das Konto allein zu diesem Verein gehört).
- Einzige Admin-Person oder Konto in mehreren Vereinen: auf dem Server, nachdem klar ist, dass die Bitte wirklich von der Person kommt:

```bash
docker compose run --rm api pnpm mfa:reset person@verein.example
```

Beide Wege beenden alle Sitzungen, stehen im Audit-Log und gehen als Mail an die Person.

## Vollständige Auskunft für Familien ohne Konto

Athleten und Eltern laden ihre vollständige Auskunft unter „Mein Konto“ → „Meine Daten“. Ruft ein Admin sie unter „Stammdaten“ ab, fehlen sensible Daten (Gesundheit, Spielfähigkeit, Vitalwerte, Wellness, Belastung, Fitnessdaten). Am einfachsten lädt der Verein die Familie zu einem Konto ein. Will sie keines, erstellt der Betreiber die Datei, nachdem klar ist, dass die Bitte wirklich von der Familie kommt. Die ID des Athleten steht in der Adresse seiner Profilseite (`/spieler/<ID>`):

```bash
(umask 077; docker compose run --rm -T api pnpm --silent player:export <ID> > auskunft.json)
```

Die Datei enthält Gesundheitsdaten: sicher übergeben (nicht als einfache Mail) und danach löschen. Der Abruf steht im Audit-Log und im Protokoll, das die Familie sieht.

## Sicherung

Der Dienst `backup` sichert die Datenbank jede Nacht um 3 Uhr (Zeitzone `BACKUP_TZ`, Voreinstellung Europe/Berlin) nach `backups/`:

```
backups/last/openhockey-20261213-030000.sql.gz    # jede Sicherung, 24 Stunden lang
backups/daily/   backups/weekly/   backups/monthly/  # Rotation: 7 Tage, 4 Wochen, 3 Monate
```

Sofort sichern (z. B. vor Arbeiten am Server):

```bash
sudo scripts/backup-now.sh
```

Wichtig:

- Die Sicherungen enthalten alle Daten, auch von Kindern. Der Ordner gehört nur dem Betreiber (`chmod 700 backups`) und kommt nie ins Git (steht in `.gitignore` und `.dockerignore`). Die Unterordner und Dateien legt der Dienst `backup` als root an, nur für root lesbar (700/600). Wer sie selbst lesen will (z. B. für die Kopie außer Haus), braucht dafür root.
- Gelöschte Personen stehen bis zum Ablauf der Rotation noch in alten Sicherungen (siehe [Löschkonzept](datenschutz/Loeschkonzept.md)).
- Eine Sicherung auf demselben Server schützt nicht gegen den Ausfall des Servers. Siehe „Kopie außer Haus“.
- Den Zustand der Sicherung zeigt `docker compose ps backup` (healthy) und `docker compose logs backup`.

### Sicherungen verschlüsseln

Empfohlen für jeden Verein, **Pflicht, bevor ein Bereich mit sensiblen Daten angeht**. Wer die Dateien in die Hand bekommt, kann ohne den geheimen Schlüssel nichts damit anfangen. Benutzt wird [age](https://github.com/FiloSottile/age) (BSD-3-Clause).

> **Ohne den geheimen Schlüssel ist jede Sicherung wertlos. Niemand kann sie dann noch öffnen, auch wir nicht.** Er gehört an zwei verschiedene Orte außerhalb des Servers, z. B. in den Passwortmanager und ausgedruckt in den Tresor des Vereins.

1. Auf dem **eigenen Rechner**, nicht auf dem Server, `age` installieren (Debian/Ubuntu `sudo apt install age`, macOS `brew install age`, Windows `winget install FiloSottile.age`) und das Schlüsselpaar erzeugen:

   ```bash
   age-keygen -o openhockey-sicherung.txt   # zeigt danach den öffentlichen Schlüssel an: age1...
   ```

2. `openhockey-sicherung.txt` an den zwei Orten ablegen. Die Datei ohne Passwort lassen, sonst kann `restore.sh` sie nicht benutzen.
3. Auf dem Server nur den **öffentlichen** Schlüssel in `.env` eintragen (`BACKUP_AGE_RECIPIENT=age1...`), dann:

   ```bash
   docker compose up -d --build --wait backup
   sudo scripts/backup-now.sh       # die neue Datei endet auf .sql.gz.age
   ```

4. Eine Wiederherstellung **mit dem Schlüssel** auf einer Testinstallation durchspielen. Erst dann steht fest, dass er passt.

Was sich ändert:

- Der Klartext berührt die Platte nicht mehr: Die Sicherung läuft direkt durch die Verschlüsselung in die Datei. Scheitert das, entsteht keine Datei und der Dienst meldet einen Fehler.
- Vorhandene Sicherungen (`.sql.gz`) in `last/`, `daily/`, `weekly/` und `monthly/` verschlüsselt der Dienst beim nächsten Lauf mit und löscht den Klartext. Ihr Alter bleibt, die Aufbewahrung auch. Kopien an anderen Orten (z. B. außer Haus) und Snapshots des Hosters verschlüsselt er nicht; die laufen dort mit ihrer eigenen Frist ab oder müssen von Hand gelöscht werden.
- `backup-now.sh` prüft bei verschlüsselten Dateien nur den Anfang, nicht den Inhalt. Umso wichtiger ist die Probe mit dem Schlüssel, etwa zweimal im Jahr.
- Neuer Schlüssel: neuen Wert eintragen und Schritt 3 wiederholen. Den alten aufheben, bis die letzte Sicherung mit ihm abgelaufen ist (Voreinstellung gut drei Monate).
- Zurück auf eine OpenHockey-Version ohne diese Funktion: Deren `restore.sh` kennt `.age` nicht. Vorher auf dem eigenen Rechner entschlüsseln: `age -d -i openhockey-sicherung.txt -o sicherung.sql.gz sicherung.sql.gz.age`.

### Platte verschlüsseln

Die Datenbank selbst liegt im Klartext auf der Platte des Servers. Dagegen hilft nur eine verschlüsselte Platte (LUKS). Das richtet OpenHockey nicht ein, sondern der Betreiber beim Aufsetzen des Servers, im Installationsprogramm von Debian und Ubuntu über „verschlüsseltes LVM“. **Pflicht, bevor ein Bereich mit sensiblen Daten angeht.**

- Verschlüsselt sein muss, was die Docker-Volumes (`/var/lib/docker`), den Ordner `backups` und die Auslagerungsdatei enthält.
- **Nach jedem Neustart muss jemand das Passwort eingeben**, über die Konsole des Hosters oder per SSH beim Start (`dropbear-initramfs`). Bis dahin ist OpenHockey nicht erreichbar. Automatische Neustarts für Updates deshalb nur, wenn jemand da ist.
- Das Passwort gehört wie der Schlüssel der Sicherungen an zwei Orte außerhalb des Servers.
- Prüfen: `lsblk -f` zeigt `crypto_LUKS` über der Partition mit den Daten.
- Auf einem laufenden Server nachträglich: neuen Server mit verschlüsselter Platte aufsetzen und die Sicherung dort einspielen.

### Kopie außer Haus

Nicht eingebaut, weil Ziel und Zugangsdaten Sache des Vereins sind. Empfehlung: [restic](https://restic.net) (BSD-2-Clause) verschlüsselt und dedupliziert, Ziel z. B. ein Speicher bei einem anderen Anbieter. Beispiel als täglicher Cronjob von root um 4 Uhr (`sudo crontab -e`, die Sicherungen sind nur für root lesbar):

```bash
# einmalig als root: Passwortdatei anlegen und Ziel einrichten
#   (umask 077; openssl rand -base64 32 > /root/.restic-openhockey)   # Passwort zusätzlich sicher außerhalb des Servers aufbewahren, ohne Passwort ist die Kopie wertlos
#   restic -r <ziel> --password-file /root/.restic-openhockey init
0 4 * * * cd /pfad/zu/openhockey && restic -r <ziel> --password-file /root/.restic-openhockey backup -q backups/daily && restic -r <ziel> --password-file /root/.restic-openhockey forget -q --keep-daily 7 --keep-weekly 4 --keep-monthly 3 --prune
```

Ohne `--password-file` fragt restic nach dem Passwort und bricht im Cronjob jede Nacht ab („an empty password is not a password“). Ob die Kopie läuft, zeigt `sudo restic -r <ziel> --password-file /root/.restic-openhockey snapshots`.

## Wiederherstellung

```bash
sudo scripts/restore.sh backups/daily/openhockey-20261212.sql.gz
```

Eine verschlüsselte Sicherung (`.sql.gz.age`) braucht den geheimen Schlüssel. Dafür die Schlüsseldatei nur für diese Zeit auf den Server legen, am besten in den Arbeitsspeicher, und danach löschen:

```bash
# auf dem eigenen Rechner:
scp openhockey-sicherung.txt <server>:/dev/shm/
# auf dem Server:
sudo scripts/restore.sh backups/daily/openhockey-20261212.sql.gz.age --identity /dev/shm/openhockey-sicherung.txt
rm /dev/shm/openhockey-sicherung.txt
```

Das Skript prüft zuerst die Datei (vorhanden, nicht leer, vollständig) und fragt dann nach: Eingabe `WIEDERHERSTELLEN`. Danach stoppt es die App, legt die Datenbank leer neu an, spielt die Sicherung ein (bricht beim ersten Fehler ab), bringt das Schema mit den Migrationen auf den Stand des Codes, holt Löschungen nach und startet alles wieder.

- **Alles, was nach der Sicherung eingetragen wurde, ist danach weg.** Auch Passwörter, Rollen und Trainerstab stehen wieder auf dem Stand der Sicherung: Wem seitdem Rechte entzogen wurden, dem müssen sie erneut entzogen werden.
- **Löschungen holt das Skript nach.** Bevor es die alte Datenbank löscht, schreibt es eine Liste nach `backups/pending/` (nur IDs und Zeitpunkte). Nach dem Einspielen und vor dem Start der App werden damit erneut ausgeführt: anonymisierte Athleten, gelöschte und deaktivierte Konten, Widerrufe von Einwilligungen samt Daten sowie einzeln gelöschte Gesundheitseinträge, Einschätzungen, Karriere-Einträge und eingelesene Abschnitte der Karrieredatei, dazu gelöschte Adresseinträge und Aufnahmeanträge und widerrufene Einwilligungen von Mitgliedern. Dabei entfernt es auch Notizen zu Teamwechseln sowie Name und E-Mail aus Einladungen zum Athletenkonto im Protokoll, die eine ältere Version beim Anonymisieren stehen ließ, auch mit `--ohne-loeschliste`. Ausgegeben wird nur die Zahl. Die Liste liegt danach unter `backups/pending/erledigt/` und gilt für weitere Wiederherstellungen mit; `backup-now.sh` (auch bei jedem Update) löscht sie, sobald keine Sicherung mehr so alt sein kann, bei der Voreinstellung nach gut vier Monaten. Andere Löschungen (z. B. ein Termin oder ein einzelner Messwert) sind nicht dabei.
- **Alle müssen sich neu anmelden.** Links zum Passwort-Setzen aus der Sicherung gelten nicht mehr, und ungesendete Mails daraus gehen nicht raus. Offene Einladungen deshalb neu schicken.
- **Bricht das Skript ab:** Ursache beheben und denselben Befehl erneut aufrufen. OpenHockey bis dahin nicht von Hand starten, sonst sind gelöschte Daten wieder sichtbar. Die Liste bleibt bis zum Erfolg liegen.
- **Alte Datenbank kaputt oder neuer Server:** Dann gibt es keine Liste, und das Skript verlangt zusätzlich die Eingabe `OHNE-LOESCHLISTE`. Löschungen seit der Sicherung sind dann nicht bekannt, bei einer täglichen Kopie außer Haus höchstens die des letzten Tages. Wer in dieser Zeit eine Löschung oder einen Widerruf bearbeitet hat, wiederholt sie von Hand; Hinweise geben die Mails an die Admins zu Löschanträgen.
- Eine Sicherung aus einer älteren Version lässt sich in eine neuere einspielen (die Migrationen laufen danach). Umgekehrt nicht: zuerst den Code auf die Version der Sicherung zurückstellen.
- Eine Kopie von außer Haus vorher wieder als Datei auf den Server holen (`restic restore`).

### Finanzen nach dem Einspielen

Nutzt ein Verein das Modul „Finanzen“ (M29), sind Rechnungen seit der Sicherung aus der Datenbank verschwunden, beim Empfänger aber noch da. Damit keine Nummer zweimal vergeben wird, schreibt `scripts/restore.sh` vor dem Löschen der alten Datenbank die vergebenen Nummern auf, hebt danach die Zähler an und hält Rechnungen und Zahlungen des Vereins an. Es meldet: „1 Verein muss den Nummernstand prüfen“.

Weiter geht es, wenn jemand mit dem Recht „Finanzen ändern“ unter **Finanzen → Jetzt prüfen** jede fehlende Rechnung neu erfasst oder bestätigt, dass sie fehlt. War die alte Datenbank nicht mehr lesbar, trägt der Verein die Nummer der letzten verschickten Rechnung selbst ein oder bestätigt, dass keine fehlt. Spielst du vor dem Ende der Prüfung noch eine Sicherung ein, geht die offene Prüfung danach weiter.

Einen Fall kann OpenHockey nicht erkennen: Die alte Datenbank ist verloren, und die Sicherung stammt aus der Zeit, bevor der Verein mit den Finanzen begonnen hat. Dann fängt die Nummerierung wieder bei 1 an. Frag in diesem Fall den Verein vor der ersten neuen Rechnung, ob er schon welche verschickt hat. Zahlungen seit der Sicherung trägt er nach dem Kontoauszug nach. Andere Bereiche laufen währenddessen normal.

## Update

```bash
sudo scripts/update.sh v0.14.1
```

Das Skript prüft, dass nichts lokal geändert wurde, sichert die Datenbank, wechselt auf die Version, baut die Images, startet (die Migrationen laufen vor der API) und wartet bis zu 3 Minuten, bis `/api/health` die neue Version meldet. Vorher den CHANGELOG lesen.

Schlägt etwas fehl, nennt das Skript die Sicherung von eben und die Befehle zum Zurückgehen:

```bash
git checkout <vorherige Version> && GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose up -d --build
scripts/restore.sh <Sicherung von eben>     # nur, wenn die Migration die Datenbank schon verändert hat
```

Es spielt nichts automatisch zurück, weil das alle Eintragungen seit der Sicherung löscht.

Beim Zurückgehen auf v0.10.1 oder älter läuft das alte `restore.sh`. Es holt Löschungen und Widerrufe seit der Sicherung nicht nach, diese von Hand wiederholen.

**Update von v0.14.0:** Keine Migration, in `.env` ist nichts Neues nötig, nur Korrekturen (siehe CHANGELOG). Zum Zurückgehen auf v0.14.0 genügt der erste der beiden Befehle oben, ohne `restore.sh`. Wer dabei gerade den Aufnahmeantrag offen hat, lädt die Seite danach neu, sonst lehnt v0.14.0 ihn ab.

**Update von v0.13.0:** Elf Migrationen (`0065` bis `0075`) laufen von selbst und ergänzen nur (Rollenwechsel im Testsystem, Vereinskonto, Adressbuch mit Mitgliederbereich und Aufnahmeantrag, Finanzen, geleerte Testversuche, Maßstab der Testbewertung). Die neuen Bereiche sind aus, bis ein Admin sie unter **Verwaltung → Module** einschaltet.

- **Vorher die Länge von `APP_SECRET` prüfen.** Unter 32 Zeichen startet die API nicht mehr. Der Befehl zeigt nur die Länge: `awk -F= '$1=="APP_SECRET"{print length($0)-length($1)-1}' .env` (Anführungszeichen zählen mit, also abziehen). Was bei einem kürzeren Wert zu tun ist, steht oben in der Tabelle bei `APP_SECRET`.
- **Testsysteme:** Der Rollenwechsel braucht im Produktionsmodus zusätzlich `TEST_SYSTEM=1`, siehe [Testsystem](Teststack-Portainer.md).
- **PostgreSQL und Basis-Images** sind auf einen festen Stand gesetzt. Neue Stände, auch Sicherheitsupdates von PostgreSQL 16, kommen mit einer neuen Version von OpenHockey, nicht mehr über `docker compose pull`.
- **Leistungstests:** Schon abgeschlossene Testtage zeigen „Ursprüngliche Bewertung unbekannt“, weil der damalige Richtwert nirgends gespeichert war. Die Werte selbst und die Bewertung mit heutigem Maßstab bleiben. Die CSV aus Soll-Ist hat neue Spaltennamen.
- **Notizen zu Teamwechseln:** Bis v0.13.0 blieb beim Anonymisieren die Notiz an schon entschiedenen Anträgen stehen. v0.14.0 löscht solche Notizen gleich beim ersten Start und danach stündlich, auch bei ausgeschaltetem Modul „Teamwechsel“. Anträge und Teamzugehörigkeiten bleiben. Zu tun ist nichts. In Sicherungen von vor dem Update stehen die Notizen, bis diese ablaufen; nach dem Einspielen gehen sie wieder weg.
- **Einladungen zum Athletenkonto:** Bis v0.13.0 blieb beim Anonymisieren die E-Mail einer früheren Einladung im Protokoll der Verwaltung stehen. v0.14.0 entfernt sie auf demselben Weg, beim ersten Start und danach stündlich. Vorgang und Zeitpunkt bleiben im Protokoll, die Fristen ändern sich nicht. Zu tun ist nichts. Schon heruntergeladene CSV-Dateien des Protokolls ändert das nicht.
- **Testtage während des Updates:** Ab v0.14.0 zählt der Stand eines Versuchs auch nach dem Leeren weiter. Wartet auf einem Gerät noch eine Eingabe aus der alten Version, kommt sie an, solange das Feld unverändert ist. Wurde es nach dem Update geleert, meldet die Seite einen Konflikt; dort einmal „Verwerfen und neu laden“, die Seite neu öffnen und den Wert neu eingeben. Was vor dem Update geleert wurde, hat keinen Zählstand: Eine alte Korrektur daran lehnt der Server ab, eine alte erste Eingabe nimmt er wie bisher an.
- **Zurück auf v0.13.0:** Auch hier genügt der erste der beiden Befehle oben, ohne `restore.sh`. Die neuen Angaben bleiben in der Datenbank, sind dort aber nicht zu sehen, und ihre Löschfristen ruhen so lange.
  - **So kurz wie möglich.** Bis v0.14.0 wieder läuft, **niemanden anonymisieren und niemanden aus dem Verein entfernen**. v0.13.0 kennt Adressbuch, Testbewertung und Vereinskonto nicht: Anschrift, Kontakt, gespeicherte Bewertungen und Verknüpfungen blieben stehen, und ein verknüpftes Mitglied hieße im Adressbuch danach „Gelöscht“. v0.14.0 holt das nicht von selbst nach (#500). Löscht jemand in dieser Zeit das eigene Konto, danach den Eintrag im Adressbuch prüfen.
  - **Sicherungen:** Nutzt der Verein Finanzen, Adressbuch, Mitgliederbereich oder Aufnahmeantrag, keine Sicherung aus v0.14.0 mit dem `restore.sh` aus v0.13.0 einspielen. Es vergisst vergebene Rechnungsnummern, und gelöschte Adresseinträge, Aufnahmeanträge und widerrufene Einwilligungen von Mitgliedern wären wieder da.
  - **Vereinskonto:** v0.13.0 kennt die Begrenzung auf einen Verein und 24 Stunden nicht. Wurde die Anmeldung genutzt, diese Sitzungen gleich nach dem Zurückgehen beenden: `docker compose exec db psql -U openhockey -d openhockey -c 'DELETE FROM sessions WHERE office_identity_id IS NOT NULL'`. Die Personen melden sich mit ihrem Passwort neu an. Der Kalender beim Anbieter bleibt auf dem letzten Stand, bis v0.14.0 wieder läuft.
  - **Abgeschaltete Bereiche:** Helferdienste, Fahrgemeinschaften und Teamwechsel sind in v0.13.0 immer an, auch mit ihren Erinnerungen. Zurück in v0.14.0 gilt wieder der gespeicherte Schalter.
  - **Mails und Links:** Wartende Mails zu Aufnahmeanträgen und Mitgliedschaften verschickt v0.13.0 nicht, sie gelten danach als fehlgeschlagen. Links zum Setzen des Passworts aus v0.14.0 gelten dort nicht, neu anfordern.
  - **Testtage**, die der Trainerstab dort abschließt, haben später „Ursprüngliche Bewertung unbekannt“.

**Update von v0.12.1:** Sechs Migrationen (`0059` bis `0064`) laufen von selbst und ergänzen nur Tabellen und Spalten (Vereinslogo und weitere Vereinsfarben, Spielerpass, Karriere, Anschlüsse, Erinnerung an die Karrieredatei). In `.env` ist nichts Neues nötig.

- **Post an Familien:** Hat der Verein unter **Verwaltung → Datenschutz und Sicherheit** eine Frist für Ehemalige gesetzt, schickt OpenHockey ab jetzt 30 Tage vor „Löschung fällig“ von selbst eine Erinnerung an die Karrieredatei. Wer beim Update schon in diesen 30 Tagen oder darüber ist, bekommt keine; Admins erinnern dort von Hand (**Stammdaten**).
- **Spielerpass:** Trainerstab, Kaderverantwortliche, Admins und die eigene Familie sehen ihn sofort. Eigene Gruppen sehen ihn erst, wenn ein Admin ihnen das Recht „Spielerpass sehen“ gibt.
- **Anschlüsse** lassen sich noch nicht einschalten, weil noch kein Verbandssystem eingebaut ist.
- **Zurück auf v0.12.1:** Die Migrationen ergänzen nur, deshalb genügt der erste der beiden Befehle oben, ohne `restore.sh` (das löscht alles seit der Sicherung). Die neuen Angaben bleiben dann in der Datenbank, sind dort aber nicht zu sehen. Diese Version kennt sie auch beim Löschen nicht: Wer dort einen Athleten anonymisiert, lässt Spielerpass, Karriere und eingelesene Karrieredateien stehen. Mit dem Anonymisieren deshalb möglichst warten, bis die neue Version wieder läuft. Ab v0.14.0 löscht der stündliche Lauf solche Reste gleich beim Start; v0.13.0 selbst tut das noch nicht.

**Update von v0.12.0:** Keine Migration, in `.env` ist nichts Neues nötig, nur Korrekturen (siehe CHANGELOG). Waren beim Einschalten der Verschlüsselung schon Sicherungen vorhanden, haben deren verschlüsselte Fassungen noch die Rechte `644` statt `600`. Steht der Ordner wie empfohlen auf `700`, kommt trotzdem kein anderes Konto heran, und der Inhalt ist verschlüsselt. Sicherheitshalber einmal nachziehen, mit eigenem `BACKUP_DIR` dessen Pfad statt `backups`:

```bash
sudo find backups -name '*.age' -exec chmod 600 {} +
```

**Update von v0.11.0:** Vier Migrationen (`0055` bis `0058`) laufen von selbst und ergänzen nur (Partner, „nur Nominierte“ am Termin, zweiter Faktor, Protokoll der Lesezugriffe). In `.env` ist nichts Neues Pflicht.

- **Zweiter Faktor:** Ist ein Bereich mit sensiblen Daten an (Wellness, Belastung, Fitnessdaten, Gesundheit, Körper- und Vitalwerte), ruhen gleich nach dem Update die Admin-Rolle und alle Rechte auf diese Daten, bis die Person den zweiten Faktor eingerichtet hat. Den Betroffenen vorher Bescheid geben: Sie brauchen eine Authenticator-App auf dem Handy. Am besten richten ihn zwei Admins direkt nach dem Update ein (**Mein Konto → Anmeldung und Sicherheit**) und legen die Wiederherstellungscodes sicher ab. Eltern und Athleten ohne solche Rechte müssen nichts tun. Handy verloren: [Zweiter Faktor](#zweiter-faktor).
- **Sicherungen** bleiben unverschlüsselt, bis `BACKUP_AGE_RECIPIENT` gesetzt ist ([Anleitung](#sicherungen-verschlüsseln)). Sind sensible Bereiche an, das gleich nach dem Update nachholen und die [Platte](#platte-verschlüsseln) prüfen. Der Dienst `backup` wird jetzt auf dem Server gebaut; dafür muss er die Paketquellen von Debian erreichen (ausgehend Port 80).
- **Zurück auf v0.11.0:** Diese Version fragt nicht nach dem zweiten Faktor, und Termine „nur für Nominierte“ sieht dort wieder das ganze Team. Admins bekommen wieder die vollständige Auskunft samt sensibler Daten, Lesezugriffe auf Wellness, Belastung und Fitnessdaten werden nicht protokolliert, und Partner löscht der stündliche Lauf nicht. Sensible Bereiche deshalb besser ausschalten, bis die neue Version wieder läuft. Sicherungen entstehen wieder unverschlüsselt, vorhandene `.age`-Dateien liest das alte `restore.sh` nicht ([vorher entschlüsseln](#sicherungen-verschlüsseln)) und löscht der Dienst nicht mehr von selbst.

**Update von v0.10.1:** Acht Migrationen (`0047` bis `0054`) laufen von selbst. `0047` und `0049` bis `0053` ergänzen nur (Wechselfrist und Vereinswechsel, Einschätzungen und Spielvorbereitung, Fitness-Anbieter, Erweiterungen, Erkennung im Video, Prüfung von Videos nach einem Widerruf). Für Kinder unter 14, deren Einwilligung zu Video früher widerrufen wurde, bekommt der Trainerstab in der ersten Stunde nach dem Update einen Hinweis, die vorhandenen Videos zu prüfen; nach 14 Tagen ohne Entscheidung sind sie gesperrt. `0048` entfernt den Wert der Spielfähigkeit aus alten Zeilen des Audit-Logs, die Zeilen selbst bleiben. `0054` ergänzt die Mindestzahl erfasster Tage bei der Belastung und stellt den Ruhepuls auf „ohne Wertung“. Bei der Belastung steht danach oft „zu wenig erfasst“, bis Athleten oder Eltern ihre Ruhetage eingetragen haben ([Belastung](Belastung.md)); sagt das den Teams vorher.

- **Port 3000** ist ohne Angabe in `.env` nur noch auf dem Server selbst erreichbar. Handeln muss nur, wer `WEB_PORT` nicht gesetzt hat **und** den Proxy auf einem anderen Rechner betreibt: vorher `WEB_PORT=<Adresse im internen Netz>:3000` eintragen. Steht in `.env` noch `WEB_PORT=3000`, gilt das weiter und die App bleibt von außen offen; auf `WEB_PORT=127.0.0.1:3000` ändern. `update.sh` warnt davor erst beim nächsten Update, weil beim Wechsel noch das alte Skript läuft.
- **Mail** geht nur noch verschlüsselt raus. Mit `smtp://` muss der Mailserver STARTTLS mit gültigem Zertifikat anbieten, sonst scheitert der Versand und die Verwaltung zeigt einen Hinweis. Ausgenommen sind Mailserver auf demselben Rechner (`localhost`) oder im Compose-Netz. Angaben wie `?ignoreTLS=true` oder `?tls.rejectUnauthorized=false` in `SMTP_URL` lehnt der Start ab.

**Update von v0.10.0:** Keine Migration, in `.env` ist nichts Neues nötig, nur Fehlerbehebungen (siehe CHANGELOG).

**Update von v0.9.2:** Zwei Migrationen (`0045` und `0046`) laufen von selbst und ergänzen nur Spalten. In `.env` ist nichts Neues nötig, und die Ersteinrichtung erscheint nicht, solange es einen Verein oder ein Konto gibt. Neu ist eine Löschfrist, falls der Verein „Gesundheit“ nutzt: Einträge ohne gültige Einwilligung, auch offene, werden nach 12 Monaten gelöscht. Die Frist beginnt frühestens mit dem ersten Löschlauf nach dem Update; beim Update selbst wird deshalb nichts gelöscht.

**Update von v0.9.1:** Keine Migration, in `.env` ist nichts Neues nötig.

**Update von v0.9.0:** Sechs Migrationen (`0039` bis `0044`) laufen von selbst.

- `0042` ändert bestehende Daten: Angaben zur Spielfähigkeit ohne laufende Gesundheits-Einwilligung werden **gelöscht**, Video-Freigaben an Gruppen, die nicht zum Team des Videos gehören, zurückgenommen, und die Aufbewahrung von Videos wird auf höchstens 12 Monate gekürzt. Wer das vorher braucht, findet es in der Sicherung, die `update.sh` anlegt.
- `0044` reserviert Schlüssel mit `vital_…` im Wertekatalog für Vorlagen. Hat ein Verein schon einen eigenen Wert mit so einem Schlüssel, bricht die Migration mit einer Meldung ab, die den Schlüssel nennt. Dann bleibt v0.9.0 in Betrieb (Befehle oben), und der Schlüssel muss zuerst umbenannt werden, wie bei „Update von v0.7.1“ beschrieben.
- Richtwerte gelten danach nach dem Jahrgang (Alter im Kalenderjahr des Saisonbeginns) statt nach dem Alter am Testtag. Unter **Tests → Richtwerte** lässt sich das zurückstellen.
- Der Bereich „Maßnahmen“ ist gleich eingeschaltet, „Körper- und Vitalwerte“ ist Standard aus (vor dem Einschalten die [Prüfliste Vitalwerte](datenschutz/Pruefliste-Vitalwerte.md) durchgehen).
- In `.env` ist nichts Neues Pflicht. Wer über Microsoft 365 mit SMTP-Passwort sendet, stellt auf den neuen Versand ohne Passwort um (Abschnitt „Mail“), bevor Microsoft die Passwort-Anmeldung abschaltet.

**Update von v0.8.1:** Sechs Migrationen (`0033` bis `0038`) laufen von selbst und legen nur neue Tabellen und Spalten an (Fragebögen, Wellness, Belastung, Fitnessdaten, Gesundheit, Video); bestehende Daten ändern sich nicht. Eigene Werte im Wertekatalog mit den Schlüsseln `wellness_…` oder `load_…` benennt `0034` in `eigen_…` um, weil diese Präfixe jetzt für Vorlagen reserviert sind. „Fragebögen“ ist gleich eingeschaltet (unter **Verwaltung → Module** abschaltbar), alle übrigen neuen Bereiche sind Standard aus. Wer „Video“ nutzen will, trägt `COMPOSE_PROFILES=video` in `.env` ein (siehe „Video“ oben). Vor dem Einschalten von Wellness, Belastung, Fitnessdaten, Gesundheit oder Video die Prüflisten in [docs/datenschutz](datenschutz/README.md) durchgehen.

**Update von v0.8.0:** Keine Migration. Die API läuft jetzt auf NestJS 11 mit Express 5 und zod 4; Eingaben, die v0.8.0 angenommen hat, nimmt v0.8.1 genauso an (siehe CHANGELOG). Das Image wird wie bei jedem Update neu gebaut, `update.sh` reicht.

**Update von v0.7.1:** Die Migrationen `0031` und `0032` laufen von selbst. `0032` legt nur zwei neue Tabellen an (Schalter je Team, wer Testergebnisse sieht, Standard „nur eigene“; Richtwerte des Vereins) und ändert keine Daten. `0031` legt Testtage an, ergänzt die Messwerte um Testtag und Versuch und übernimmt Größe und Gewicht aus dem Athletenprofil als ersten Wert im neuen Verlauf (Datum = Tag des Updates). Die Schlüssel `test_…` und `body_…` sind ab jetzt für die Vorlagen reserviert. Hat ein Verein schon einen eigenen Wert der Statistik mit so einem Schlüssel angelegt, bricht die Migration mit einer Meldung ab, die Verein und Schlüssel nennt; dann bleibt v0.7.1 in Betrieb (Befehle oben), und der Schlüssel muss vorher in der Datenbank umbenannt werden, zusammen mit seinen Verwendungen in Formeln (`metric_definitions.definition`), Teameinstellungen (`team_stat_settings`) und Live-Knöpfen (`game_events.tally_key`). Ausblenden reicht nicht. Rollback auf v0.7.1 verliert nichts: Die alten Spalten für Größe und Gewicht werden bis zu einer späteren Version weiter mitgeschrieben (letzter Wert). Der neue Bereich „Leistungstests“ ist gleich eingeschaltet und lässt sich unter **Verwaltung → Module** ausschalten.

**Update von v0.7.0:** Keine Migration, nur Fehlerbehebungen (siehe CHANGELOG).

**Update von v0.6.1:** Vier Migrationen (`0027` bis `0030`) laufen von selbst: neue Tabellen für Wettbewerbe, Spiele, Aufstellung, Spielereignisse, Messwerte und den Wertekatalog sowie ein Index auf dem Audit-Log. Bestehende Daten ändern sich nicht. Der neue Bereich „Spiele und Statistik“ ist im Verein gleich eingeschaltet und lässt sich unter **Verwaltung → Module** ausschalten; die Standardwerte des Wertekatalogs legt OpenHockey beim ersten Aufruf der Statistik oder der Live-Erfassung für den Verein an. Von v0.6.0 oder v0.5.0 direkt auf v0.7.0 gelten zusätzlich die Hinweise darunter.

**Update von v0.6.0:** Keine Migration, nur Fehlerbehebungen (siehe CHANGELOG).

**Update von v0.5.0:** Vier Migrationen (`0023` bis `0026`) laufen von selbst. Teamzugehörigkeiten, die sich zeitlich überlappen, werden zum Zweitteam mit „alle Termine“, der vorhandene Trainerstab beginnt höchstens am Saisonstart; Rechte und sichtbare Termine bleiben dadurch wie vorher. Der neue Bereich „Training“ ist im Verein gleich eingeschaltet und lässt sich unter **Verwaltung → Module** ausschalten.

**Update von v0.4.0:** Vier Migrationen (`0019` bis `0022`) laufen von selbst. Doppelte Saisonnamen in einem Verein heißen danach „Name (2)“ (bzw. die nächste freie Zahl). Der stündliche Löschlauf läuft gleich beim Start der API zum ersten Mal: Dabei löscht er sofort Audit-Einträge, die älter als 12 Monate sind (Nachweise erst nach dem dritten Folgejahr), und archiviert Konten, die zu keinem Verein mehr gehören. Die Sicherung, die `update.sh` vorher anlegt, enthält die alten Einträge noch (Fristen im [Löschkonzept](datenschutz/Loeschkonzept.md)).

**Update von v0.2.0:** Dabei läuft noch das alte `update.sh`, das den Commit nicht mitgibt; die Fußzeile zeigt danach nur die Version. Einmal `GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose up -d --build --wait` ausführen, ab dem nächsten Update geht es von selbst.

**Update von v0.1.0:** Diese Version hat weder `update.sh` noch den Dienst `backup`. Einmalig von Hand: `git fetch --tags && git checkout <neue Version> && mkdir -m 700 -p backups && GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose up -d --build --wait`, danach `scripts/backup-now.sh`. Ab dann geht jedes Update mit `scripts/update.sh`.

## Video (optional, ab v0.9.0)

Der Bereich „Video“ ist im Verein Standard aus. Vor dem Einschalten die [Prüfliste Video](datenschutz/Pruefliste-Video.md) durchgehen (Rechtsfragen, DSFA).

- **Dienst:** Die Umwandlung in Streaming-Stücke macht `video-worker` mit FFmpeg (LGPL-Build aus Debian). Er startet nur mit dem Profil `video`: in `.env` bei `COMPOSE_PROFILES` ergänzen (`COMPOSE_PROFILES=video`, mit dem mitgelieferten TLS-Proxy `tls,video`), dann starten `docker compose up -d` und `scripts/update.sh` ihn mit.
- **Speicher:** Die Dateien liegen im Volume `videodata` (in API und Worker unter `/data/videos`). Platz einplanen: je Spiel in Full HD etwa 2 bis 4 GB beim Hochladen, nach der Umwandlung (720p und 360p, Original gelöscht) etwa 1 bis 2 GB. Die Obergrenze je Verein (Standard 50 GB) und die Aufbewahrung (Standard 6 Monate, höchstens 12) stellt der Verein unter **Video → Einstellungen** ein.
- **S3-kompatibler Speicher (optional, ab v0.9.1):** Statt im Volume können die umgewandelten Videos in einem Bucket liegen, selbst gehostet oder bei einem Anbieter. In `.env`: `VIDEO_STORAGE=s3`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, bei eigenem Speicher `S3_ENDPOINT` (`https://…`; `http://` nur für `localhost` oder einen Dienstnamen im Compose-Netz, z. B. `http://speicher:9000`) und meist `S3_FORCE_PATH_STYLE=1`, optional `S3_REGION` und `S3_PREFIX` (z. B. `openhockey/`, mehrere Instanzen in einem Bucket). Die Zugangsdaten gelten für die ganze Instanz; der Schlüssel braucht nur Lesen, Schreiben, Auflisten und Löschen in diesem Bucket bzw. Präfix. Der Bucket bleibt privat: die App liefert jede Datei selbst aus und prüft dabei die Rechte, es gibt keine öffentlichen Links in den Bucket. Uploads und die Umwandlung laufen weiter im Volume `videodata` (Platz für die größten Originale einplanen); erst danach legt der Video-Dienst die Dateien in den Bucket und räumt das Volume auf. Löschen (von Hand, Aufbewahrungsfrist, Löschung eines Athleten oder Vereins) entfernt alle Schlüssel `hls/<Video-Id>/` im Bucket. Liegt der Speicher bei einem Anbieter, ist er Auftragsverarbeiter (Vertrag nach Art. 28 DSGVO, Eintrag in [Dienstleister](datenschutz/Dienstleister.md)). Wechsel von `file` auf `s3`: vorhandene Videos bleiben im Volume und sind danach nicht mehr abspielbar; vorher den Ordner `hls/` aus dem Volume (`/var/lib/docker/volumes/<projekt>_videodata/_data/hls`) mit einem S3-Werkzeug nach `<Präfix>hls/` in den Bucket kopieren.
- **Sicherung:** `videodata` ist **nicht** Teil der nächtlichen Datenbanksicherung. Fällt der Server aus, sind die Videos weg, Markierungen und Ausschnitte stehen ohne Bild in der Datenbank. Wer die Videos sichern will, nimmt das Volume in die Kopie außer Haus auf (z. B. `restic backup /var/lib/docker/volumes/<projekt>_videodata`) und hält dort dieselbe Frist ein. Beim S3-Speicher gilt dasselbe für den Bucket: Versionierung oder Replikation des Speichers nur mit einer Frist, die die Aufbewahrung des Vereins nicht verlängert (gelöschte Videos müssen auch aus alten Versionen verschwinden).
- **TLS-Proxy:** Uploads kommen in Stücken zu 4 MB; der Proxy muss Anfragen dieser Größe durchlassen (nginx: `client_max_body_size 8m;`, siehe [TLS-Proxy davor](#tls-proxy-davor)).
- **Automatische Erkennung (optional):** eigener Dienst, Standard aus, siehe [Automatische Erkennung](Video-Analyse.md).
- **Zustand:** `docker compose logs video-worker`; Videos, die zweimal scheitern, stehen in der App als „fehlgeschlagen“ mit Grund. Zum Prüfen von Hand arbeitet `docker compose run --rm video-worker ./node_modules/.bin/tsx src/video-worker-main.ts --once` die Warteschlange einmal ab und endet.

## Fitness-Anbieter (optional)

Athleten und Eltern können ihr Konto bei Polar Flow verbinden, wenn der Verein eigene Zugangsdaten hinterlegt. Der Server braucht dafür ausgehendes HTTPS zu `polarremote.com` und `www.polaraccesslink.com`, in `.env` ist nichts nötig.

1. Vorher rechtlich prüfen lassen und die Vorlagen ergänzen ([Dienstleister](datenschutz/Dienstleister.md), [Datenschutzhinweise](datenschutz/Datenschutzhinweise-Vorlage.md)).
2. In OpenHockey unter **Verwaltung → Module** „Fitnessdaten“ und „Wellness“ oder „Belastung“ einschalten. Unter **Verwaltung → Fitnessdaten** steht danach die Rücksprungadresse (`WEB_URL` mit `/konto/verbinden`).
3. Mit einem Konto des Vereins unter <https://admin.polaraccesslink.com> eine Anwendung anlegen, die Nutzungsbedingungen lesen und annehmen und die Rücksprungadresse genau so eintragen.
4. Client-ID und Client-Geheimnis in OpenHockey unter **Fitness-Anbieter** eintragen.
5. Mit einem eigenen Testkonto verbinden und prüfen, ob Werte ankommen. OpenHockey ist bisher nur gegen einen Nachbau der veröffentlichten Schnittstelle getestet, nicht gegen ein echtes Konto.

Die Zugangsschlüssel sind mit `APP_SECRET` verschlüsselt. Ändert sich `APP_SECRET`, den Anbieter neu eintragen; Athleten verbinden dann neu.

## Vereinskonto (optional)

Anmeldung mit dem Konto bei Google Workspace oder Microsoft 365. Der Admin richtet sie in der Verwaltung ein, auf dem Server ist nur ausgehendes HTTPS nötig: [Anleitung](Vereinskonto.md).

## Erweiterungen (optional)

Eigene Dienste neben OpenHockey, die ausgewählte Daten lesen dürfen. Ohne Ordner in `extensions/` ist nichts davon aktiv. Installieren, prüfen und entfernen: [Erweiterungen](Erweiterungen.md). Die Dateien `extensions/<key>/secret` gehören in die Kopie außer Haus oder werden nach einer Wiederherstellung neu erzeugt.

## Überwachung

- `https://<WEB_URL>/api/health` liefert `200 {"status":"ok","version":"…"}`, wenn Datenbank und Mail-Worker laufen, sonst `503` mit `{"checks":{"db":"ok|fail","worker":"ok|stale"}}`. Ohne Anmeldung erreichbar, ohne Fehlertexte.
- Diese Adresse in einen externen Uptime-Dienst eintragen, z. B. [Uptime Kuma](https://github.com/louislam/uptime-kuma) (MIT) auf einem anderen Rechner, Prüfung alle 5 Minuten, Benachrichtigung an den Betreiber.
- `docker compose ps` zeigt den Zustand aller Dienste, auch der Sicherung.
- In der **Verwaltung** sehen Admins, wenn in den letzten 7 Tagen Mails nicht zugestellt werden konnten (meist falsches SMTP-Passwort oder ein abgelaufener geheimer Clientschlüssel bei Microsoft 365).

## Protokolle

```bash
docker compose logs --tail 200 api      # oder web, db, backup, migrate
```

Die Protokolle rotieren (je Dienst höchstens 5 Dateien zu 10 MB). Sie können Fehlertexte mit Personenbezug enthalten; nicht weitergeben, ohne sie durchzusehen.

## Checkliste vor dem ersten echten Verein

Einmal von Hand auf dem echten Server (nicht automatisch getestet):

- [ ] `.env` vollständig, `chmod 600 .env`, `chmod 700 backups`
- [ ] TLS-Proxy mit gültigem Zertifikat (Profil `tls` oder eigener), Port 3000 nicht von außen erreichbar: `curl http://<öffentliche Adresse>:3000` von einem anderen Rechner scheitert
- [ ] Verein im Browser eingerichtet, Anmeldung geht, eine Einladung unter „Verwaltung“ kommt per Mail an
- [ ] Impressum, Datenschutz und die installierte Version (mit Commit) erscheinen in der Fußzeile
- [ ] `scripts/backup-now.sh`, dann `scripts/restore.sh` mit dieser Datei auf einer Testinstallation
- [ ] Server neu starten: alle Dienste kommen von selbst wieder (`docker compose ps`)
- [ ] Vor sensiblen Bereichen Pflicht, sonst empfohlen: Sicherungen verschlüsselt (`BACKUP_AGE_RECIPIENT`), geheimer Schlüssel an zwei Orten außerhalb des Servers und auf keinem Weg auf dem Server, Wiederherstellung **mit dem Schlüssel** auf einer Testinstallation gelungen
- [ ] Vor sensiblen Bereichen Pflicht: Platte des Servers verschlüsselt (`lsblk -f` zeigt `crypto_LUKS`), Passwort an zwei Orten, Neustart mit Passworteingabe einmal geübt
- [ ] Kopie außer Haus eingerichtet und einmal zurückgeholt
- [ ] `/api/health` in der externen Überwachung, Testalarm kommt an
- [ ] `scripts/update.sh` einmal auf den nächsten Tag durchgespielt (sobald es einen gibt)
- [ ] Datenschutzunterlagen ausgefüllt und geprüft ([docs/datenschutz/](datenschutz/README.md))
- [ ] Bereiche „Wellness“, „Belastung“, „Fitnessdaten“, „Gesundheit“, „Körper- und Vitalwerte“ und „Video“ bleiben aus, bis Prüflisten und DSFA erledigt sind und eine datenschutzbeauftragte Person benannt ist ([DSFA-Vorlage](datenschutz/DSFA-Vorlage.md), [Prüfliste Gesundheit](datenschutz/Pruefliste-Gesundheit.md), [Prüfliste Vitalwerte](datenschutz/Pruefliste-Vitalwerte.md), [Prüfliste Video](datenschutz/Pruefliste-Video.md))
- [ ] Mindestens zwei Admins mit eingerichtetem zweitem Faktor und gesicherten Wiederherstellungscodes, bevor ein Bereich mit sensiblen Daten angeht
- [ ] Bereich „Einschätzungen“ bleibt aus, bis eine schlanke Datenschutz-Folgenabschätzung erstellt ist ([DSFA-Schwellwert](datenschutz/DSFA-Schwellwert.md))
- [ ] Bereich „Spiele und Statistik“: schlanke Datenschutz-Folgenabschätzung erstellt oder den Bereich unter **Verwaltung → Module** ausgeschaltet ([DSFA-Schwellwert](datenschutz/DSFA-Schwellwert.md))
