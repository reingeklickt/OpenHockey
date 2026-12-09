---
name: OpenHockey M3 Plan (Engineering Review)
status: Umgesetzt (PR M3), /review des Plans eingearbeitet (Nico, 08.12.: Push und PWA in M3)
date: 2026-12-09
---

# M3 Push und installierbare PWA: Engineering-Review und Plan

Geprüft: `V1-Architektur-Konzept.md` (Abschnitt 1 Push, 2 `push_subscriptions`, 5b Adapter-Grundsatz), `M1-Plan.md` und `M2-Plan.md` (Push dort ausdrücklich nach M3 verschoben), der Code auf `main` (Outbox in `notifications.ts`, `enqueueEventNotifications`, `playerRecipients`, Web-Client mit `X-Club-Id`, `secretbox.ts`).
Ziel: Termin-Neuanlage, Änderung, Absage und Teamwechsel kommen zusätzlich als Web Push aufs Handy. Die Web-App ist installierbar. Empfänger und Rechte bleiben exakt wie bei der E-Mail.
Hinweis: GStack `/plan-eng-review` ist in diesem Cloud-Thread geklont, der Skill selbst läuft interaktiv und wurde von Hand im Format der Vorgänger-Pläne durchgeführt.

## 1. Scope-Check

**Drin:** VAPID-Schlüssel und Konfiguration, Abo-Verwaltung (`push_subscriptions`), Push als zweiter Kanal der bestehenden Outbox, Service Worker (nur Push und Klick), Web-App-Manifest und Icons (installierbar), Einstellungen "Push auf diesem Gerät" und "Push generell", Hinweis für iPhone ("zum Home-Bildschirm hinzufügen"), Tests, Doku.
**Raus (M4 oder später):** Erinnerungen vor Terminen (eigener Zeitplan-Job, eigenes Datenmodell), Push und Mails zu Helfer- und Fahrtänderungen, Offline-Betrieb und Caching, Push für Trainer ("Zusage eingegangen"), Smartphone-App, Saison-Rollover.

Gründe:
- Kein Caching im Service Worker. Offline-Caches sind die häufigste Fehlerquelle bei PWAs (veraltete Stände nach Terminänderung, Cache nach Logout). Installierbarkeit braucht seit Chrome 108 keinen Offline-Modus. Wir liefern nur Push und Klick.
- Keine neuen Empfängerkreise. Push geht an exakt die Menschen, die auch die Mail bekommen. Dadurch entsteht kein neues Rechtethema.
- Erinnerungen sind groß genug für einen eigenen Plan (Zeitplanung, Zeitzonen, Dedupe) und brauchen den Push-Kanal erst, wenn er trägt.

Wiederverwendung statt Eigenbau (Projektregel): Server-Seite mit `web-push` (MPL-2.0, mit AGPL-3.0 kompatibel, von Mozilla-Leuten gepflegt, Version 4.0.0 vom 06.11.2026). Verschlüsselung (RFC 8291) und VAPID (RFC 8292) werden nicht selbst gebaut. Service Worker und Manifest sind so klein, dass eine Bibliothek (Serwist, next-pwa) mehr Fläche mitbrächte als sie spart. Lizenz im PR: MPL-2.0.

## 2. Befunde

[KRITISCH] (Sicherheit 9/10) SSRF über Abo-Endpunkt. Der Server schickt an die vom Client gelieferte `endpoint`-URL einen HTTP-Request. Ohne Prüfung kann jedes Konto den Server interne Adressen (Metadaten-Dienst, `db`, `api:3001`) anfragen lassen. Fix: Endpunkt muss `https` sein, der Host muss auf eine Liste bekannter Push-Dienste passen (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`), die über `PUSH_ENDPOINT_ALLOWLIST` erweiterbar ist (Auslieferung bleibt dadurch auch bei neuen Browsern konfigurierbar). Loopback ist nur bei `NODE_ENV=test` erlaubt (Tests mit lokalem Pseudo-Push-Dienst), nicht in Entwicklung oder Staging. Host wird aus der geparsten URL geprüft, nicht per Textvergleich. Zusätzlich: keine Weiterleitungen folgen, Timeout 10 s, Antwort wird nicht ausgewertet außer Statuscode. Test: `http://api:3001/`, `https://evil.example/`, `https://fcm.googleapis.com.evil.example/` und `https://user@fcm.googleapis.com/` werden abgelehnt.

[KRITISCH] (Sicherheit 9/10) Gemeinsam genutztes Gerät. Eltern A meldet sich ab, Eltern B meldet sich auf demselben Handy an. Das Abo gehört technisch dem Browser, nicht dem Konto. Bleibt es A zugeordnet, bekommt B's Handy die Termine von A's Kindern. Fix: (1) Abmelden löscht das Abo des Geräts serverseitig und im Browser (`DELETE /push-subscriptions` mit Endpunkt, danach `pushManager.unsubscribe()`), (2) `PUT /push-subscriptions` ist ein Upsert auf `endpoint`: gehört der Endpunkt einem anderen Konto, wird er neu zugeordnet (letzter angemeldeter Nutzer gewinnt), (3) die Web-App gleicht nach jedem Login das Abo des Browsers mit dem Server ab. Test: Endpunkt erst Konto A, dann Konto B: Push für A erreicht den Endpunkt nicht mehr.

[KRITISCH] (Sicherheit 8/10) Inhalt auf dem Sperrbildschirm. Push-Texte sind ohne Entsperren lesbar. Regel: Typ, Team, Zeit, Ort-Kurzform und bei Teamwechsel nur "Teamwechsel, Details in der App". Keine Kindernamen, keine Gesundheitsnähe, keine Ausfallmeldungen (die gibt es als Push ohnehin nicht). Das ist strenger als die Mail (dort steht "Für: Vorname"). Der Text kommt aus einer eigenen Funktion `buildPush(kind, payload)` neben `buildMail`, beide aus demselben Payload. Test: Payload-Text enthält keinen der Kindernamen aus dem Eingabepayload.

[KRITISCH] (Korrektheit 8/10) Doppelzustellung und Verlust zwischen den Kanälen. Die Outbox hat heute eine Zeile pro Empfänger und Ereignis, Status und Zähler gelten für die Mail. Würde der Worker in derselben Zeile erst mailen, dann pushen, wiederholt ein Push-Fehler auch die Mail (Duplikat) und umgekehrt. Fix: eine Zeile pro Kanal. Neue Spalte `notifications.channel` (`email` | `push`, Standard `email`). `enqueueEventNotifications` legt zusätzlich eine `push`-Zeile an, aber nur für Empfänger mit `notify_push` und mindestens einem Abo (eine Abfrage für alle Empfänger, kein N+1). Der Worker bearbeitet beide Kanäle in derselben Schleife (`SKIP LOCKED`, Lease, Wiederholung bleiben unverändert). Ein Push-Fehler bleibt ein Push-Fehler.

[KRITISCH] (Korrektheit 8/10) Totes Abo und Fehlerbehandlung. Push-Dienste antworten auf ungültige Abos mit 404 oder 410. Dann Abo löschen, Zeile gilt als erledigt (nicht wiederholen). 429 und 5xx: wiederholen mit der vorhandenen Staffelung. 400/401/403 vom Push-Dienst: meist falsche VAPID-Schlüssel oder `subject`. Die Zeile wird sofort `failed` mit `last_error` (sichtbar im Admin-Fehlerstand), und ein Schutzschalter pausiert Push 15 Minuten, damit eine falsche Konfiguration nicht jeden Lauf bis zu 50 Zeilen einzeln gegen den Dienst schickt. Pro Zeile wird an alle Abos des Nutzers gesendet. Teilerfolg (ein Gerät ok, eines 5xx) gilt als gesendet, damit das erfolgreiche Gerät nicht erneut klingelt. Nur wenn kein Gerät erreicht wurde und mindestens ein Fehler temporär war, wird wiederholt. `TTL` je Art (Absage 24 h, sonst 12 h), `urgency: normal`, `Topic` je Termin (erste 32 Zeichen von `base64url(sha256(eventId))`, RFC 8030 erlaubt höchstens 32 Zeichen; `event-<uuid>` hätte 42 und wäre mit 400 abgelehnt worden; ohne Termin-ID, also beim Teamwechsel, kein Topic), damit ein Update eine ältere, noch nicht zugestellte Meldung zum selben Termin ersetzt.

[KRITISCH] (Sicherheit 7/10) Abo-Schlüssel und Eintragsgrenzen. `p256dh` und `auth` erlauben zusammen mit dem Endpunkt, Nachrichten an das Gerät zu schicken. Sie werden wie andere Geheimnisse behandelt: `auth` per `secretbox` (AES-256-GCM, schon vorhanden) verschlüsselt gespeichert, nie in Logs und nicht in API-Antworten. Eingabe mit zod: Endpunkt max. 2048 Zeichen, Schlüssel Base64url mit fester Länge (65 Byte bzw. 16 Byte decodiert), höchstens 10 Abos pro Konto (ältestes fliegt raus), `User-Agent` nur als gekürzte Gerätebezeichnung für die Liste. Schreibt über denselben Auth-Weg wie `PATCH /me/settings`: nur die eigene Zeile, kein Audit-Eintrag nötig (wie in M1 beschlossen), aber Anlegen und Löschen eines Abos werden ins Anwendungslog geschrieben (ohne Endpunkt).

[INFO] (Korrektheit 9/10) iPhone. Web Push funktioniert auf iOS/iPadOS nur, wenn die App zum Home-Bildschirm hinzugefügt wurde (ab iOS 16.4) und die Berechtigung aus einem Tipp heraus angefragt wird. Eltern sind die Hauptzielgruppe, viele nutzen iPhones. Fix: Berechtigung nie beim Laden, nur über einen Knopf "Push auf diesem Gerät einschalten". Erkennt die App iOS im normalen Safari-Tab (kein `display-mode: standalone`), zeigt sie statt des Knopfs eine kurze Anleitung ("Teilen, dann Zum Home-Bildschirm"). Ohne Push-Unterstützung (`PushManager` fehlt) wird der Bereich ausgeblendet, E-Mail bleibt der Weg. Das ist die wichtigste Erwartungsklärung für den ersten echten Verein: Push ist ein Zusatz, die E-Mail bleibt der verlässliche Kanal.

[INFO] (Korrektheit 8/10) VAPID-Schlüssel gehören zur Instanz, nicht zum Verein. Ein Schlüsselwechsel macht alle Abos ungültig (der Browser bindet das Abo an den öffentlichen Schlüssel). Darum: Schlüssel einmal erzeugen (`pnpm --filter @openhockey/api vapid:generate` gibt beide Werte aus), in `.env` setzen, nie rotieren ohne Hinweis. Die Web-App liest den öffentlichen Schlüssel über `GET /push/config` (nicht beim Build, damit ein Docker-Image ohne Neubau konfigurierbar bleibt) und vergleicht ihn mit `subscription.options.applicationServerKey`; weicht er ab, wird neu abonniert. Ohne gesetzte Schlüssel ist Push aus: `/push/config` meldet `enabled: false`, die Oberfläche blendet den Bereich aus, der Worker schreibt keine Push-Zeilen. `VAPID_SUBJECT` muss `mailto:` oder `https:` sein (Pflicht laut Push-Diensten, sonst 403). In Produktion ist ein halb gesetztes Paar ein Startfehler (wie bei `SMTP_URL`).

[INFO] (Korrektheit 8/10) Klick-Ziel. Der Service Worker öffnet nur Pfade, die mit `/` beginnen und nicht mit `//`, und hängt `?club=<id>` an. Die Web-App liest `club` einmalig und setzt den Vereins-Umschalter, wenn das Konto dort Mitglied ist (Server prüft weiterhin alles). Ohne das öffnet ein Konto mit zwei Vereinen den Termin im falschen Verein und sieht ein 404. Ist die App schon offen, wird das Fenster fokussiert und navigiert, statt ein zweites zu öffnen.

[INFO] (Wartbarkeit 8/10) Versand hinter einem Adapter. Wie `MAILER` bekommt der Worker einen `PUSH_SENDER` (DI-Token). Produktion: `web-push`. Tests: Fake-Sender. Das hält die Bibliothek austauschbar (Adapter-Grundsatz) und macht Worker-Tests ohne Netz möglich.

[INFO] (Wartbarkeit 8/10) Einstellungen. Neue Spalte `users.notify_push` (Standard `true`, wirkt erst mit einem Abo). `PATCH /me/settings` bekommt `notifyPush`. Mail und Push sind unabhängig abschaltbar. `GET /me` liefert `notifyPush` (die Falle aus dem /review von M1, `notifyEmail` kam immer als `true`, ist behoben und gilt jetzt auch hier; der Test prüft beide Felder mit `false`).

[INFO] (Sicherheit 7/10) Zusatz in Header und Web-Server: `sw.js` mit `Cache-Control: no-cache` und `Content-Type: text/javascript`, damit Updates des Service Workers ankommen. `Service-Worker-Allowed` nicht nötig (Wurzelpfad). Bestehende Header (HSTS, `X-Frame-Options`) bleiben. Es gibt noch keine Content-Security-Policy; der Service Worker ist eine eigene Datei, keine Inline-Skripte, damit eine spätere CSP nichts neu bricht.

[INFO] (Wartbarkeit 7/10) Installierbarkeit: `app/manifest.ts` (Next.js Metadaten-API, kein Plugin), `name`, `short_name`, `lang: de`, `start_url: /`, `display: standalone`, `theme_color`, Symbole 192 und 512 px (plus maskierbar), `apple-touch-icon`. Icons sind ein einfaches, lizenzfreies Platzhalter-Symbol (Hockeyschläger-Piktogramm, selbst gezeichnet, AGPL wie das Repo), bis es ein Vereinslogo gibt. Kein vereinsspezifisches Branding in V1 (ein Manifest je Instanz).

## 2a. Ergänzungen aus dem /review des Plans (09.12.)

Diese Punkte änderten Datenfluss und Worker und sind in der Umsetzung gelöst:

1. **Mail aus schaltet Push nicht mit ab.** `eventRecipients` und `playerRecipients` filtern nicht mehr auf `notify_email`, sondern liefern je Person beide Schalter. `enqueueEventNotifications` legt je Kanal nur die passende Zeile an (Mail bei `notify_email`, Push bei `notify_push` und Abo). Tests: Mail aus + Push an und umgekehrt.
2. **Topic höchstens 32 Zeichen** (siehe Befund Totes Abo). Der Integrationstest prüft die Länge am echten `web-push`-Request.
3. **Gesamtfrist je Lauf statt nur Lease.** Push-Timeout 5 s (nicht 10), je Zeile gehen alle Geräte parallel raus, höchstens 5 Zeilen gleichzeitig, Gesamtfrist 120 s je Lauf (Lease bleibt 10 min). Nicht mehr begonnene Zeilen gehen ohne gezählten Versuch zurück auf `pending`. Mail und Push laufen als getrennte, parallele Läufe, ein langsamer Push-Dienst hält keine Mails auf; je Kanal läuft höchstens ein Lauf gleichzeitig.
4. **Abmelden-Reihenfolge.** Die App löscht das Abo vor `signOut` (die Anfrage braucht die Sitzung), erst danach im Browser. Schlägt das Löschen fehl (kein Netz), bleibt ein lokales Merkzeichen, das beim nächsten Abgleich wiederholt wird. Der Abgleich nach dem Login (Upsert, der Endpunkte anderer Konten übernimmt) ist Pflicht und läuft einmal je Sitzung und Konto.
5. **Verhalten zum Sendezeitpunkt.** Hat die Person `notify_push` inzwischen ausgeschaltet oder sind alle Abos weg, gilt die Zeile als erledigt, es wird nichts gesendet (wie bei der Mail). Getestet.
6. **Fehlerklasse 400/401/403:** festgelegt wie oben (sofort `failed`, Schutzschalter).
7. **Loopback-Ausnahme** nur bei `NODE_ENV=test`.
8. **Datenschutz-Check.** Push läuft über Google, Apple, Mozilla und Microsoft. Der Inhalt ist verschlüsselt (aes128gcm), Metadaten (IP, Zeitpunkt, Endpunkt) liegen bei diesen Diensten. Das gehört in den Pflicht-Datenschutz-Check vor dem ersten echten Verein und in die Datenschutzhinweise (Hinweis steht in der README).

Kleinigkeiten: Längengrenze des Endpunkts auch als DB-`check` (2048), Routen `/push/config` und `/push-subscriptions` brauchen keinen `X-Club-Id`, `notifications.channel` mit `check`. **Restrisiko:** Wer einen Endpunkt kennt, kann ihn mit eigenen Schlüsseln neu registrieren und dem Opfer so den Push abdrehen (Inhalt bekommt er nicht). Endpunkte sind nicht erratbar, deshalb akzeptiert.

## 3. Datenmodell (Migration 0005)

```
push_subscriptions(id, user_id -> users on delete cascade, endpoint text UNIQUE,
                   p256dh text, auth_enc text,            -- auth per secretbox
                   device_label text, created_at, last_success_at NULL, last_error NULL)
users += notify_push boolean not null default true
notifications += channel text not null default 'email' check (channel in ('email','push'))
index notifications_due_idx bleibt (status, next_attempt_at)
```

`push_subscriptions` hängt am Konto, nicht am Verein (ein Gerät, mehrere Vereine). Der Verein steckt wie bisher in `notifications.club_id` und im Klick-Ziel.

## 4. API

- `GET /push/config` (angemeldet): `{ enabled, publicKey }`
- `PUT /push-subscriptions {endpoint, keys:{p256dh,auth}, deviceLabel?}`: Upsert auf `endpoint`, ordnet dem angemeldeten Konto zu, prüft Allowlist und Größen.
- `DELETE /push-subscriptions {endpoint}`: löscht nur ein Abo des eigenen Kontos (fremder Endpunkt: 204, ohne Hinweis ob er existiert).
- `GET /push-subscriptions`: eigene Geräte (Label, angelegt am, letzter Erfolg), ohne Endpunkt und Schlüssel.
- `PATCH /me/settings {notifyEmail?, notifyPush?}`
- Kein neuer Rechtekern-Eintrag: Push nutzt keine neue Fähigkeit, die Empfängerliste kommt aus `playerRecipients`/`eventRecipients`. Eigene Abos sind "eigene Zeile", wie `PATCH /me/settings`.

## 5. Architektur

```
Termin/Transfer-Tx
  └─ enqueueEventNotifications()
        ├─ notifications(channel=email)   -- wie bisher
        └─ notifications(channel=push)    -- nur Empfänger mit notify_push und Abo
                      │
 NotificationWorker.runOnce()  (SKIP LOCKED, Lease, Wiederholung)
        ├─ email ─> MAILER ─> SMTP
        └─ push  ─> PUSH_SENDER (web-push, VAPID) ─> Push-Dienst des Browsers ─> Service Worker ─> Anzeige
                      └─ 404/410: Abo löschen
Browser:  sw.js (nur push + notificationclick)   Manifest   Einstellungen: Gerät an/aus
```

## 6. Tests

- Rechte und Zugriff: fremder Endpunkt löschen (kein Effekt), Konto B übernimmt Endpunkt von Konto A (A bekommt nichts mehr), Liste zeigt nur eigene Geräte, ohne Login 401.
- Validierung/SSRF: ungültige und interne Endpunkte (Liste aus Befund 1), Schlüssel mit falscher Länge, mehr als 10 Abos.
- Outbox: `push`-Zeile nur bei Abo und `notify_push`; gleiche Empfänger wie Mail (Eltern mit `can_view_schedule`, Altersgrenze, Spieler selbst); Trainer bekommen keinen Push bei Terminänderung.
- Worker: Teilerfolg mehrerer Geräte (kein Duplikat), 410 löscht Abo, 5xx wird wiederholt, Mail-Fehler wiederholt keinen Push (und umgekehrt), Topic/TTL gesetzt.
- Inhalt: Push-Text enthält keine Kindernamen und keine Gesundheitswörter.
- Integration mit echtem `web-push` gegen einen lokalen Pseudo-Push-Dienst (HTTP-Server auf Loopback, nur in Nicht-Produktion zulässig): prüft `Authorization: vapid`, `Content-Encoding: aes128gcm`, `TTL` und `Topic`. Schlüsselpaar des Clients per Node-`crypto` (P-256). Die Entschlüsselung wird dort nicht nachgebaut.
- Web (Playwright, Chromium): Manifest ist erreichbar und gültig, Service Worker registriert sich, `sw.js` hat `no-cache`, Einstellungen blenden den Bereich aus, wenn `enabled: false`. Echte Zustellung prüft CI nicht: headless Chromium kann keine echten Push-Abos bei FCM erzeugen.
- **Manuelle Prüfung (Pflicht vor dem ersten echten Verein):** Android Chrome, iPhone Safari als installierte App, Desktop Firefox. Je: Abo anlegen, Termin anlegen, Push kommt an, Klick öffnet den Termin im richtigen Verein, Abmelden entfernt das Abo. Checkliste kommt in `docs/E2E-Tests.md`.

## 7. Ausfallrisiken

- Push-Dienst nicht erreichbar oder VAPID falsch: Push-Zeilen werden nach 5 Versuchen `failed` und erscheinen im Admin-Fehlerstand, E-Mail läuft unbeeinflusst weiter.
- Browser löscht das Abo (z. B. Safari nach Wochen ohne Nutzung): nächster Versand bekommt 410, Abo wird entfernt; die App meldet beim nächsten Öffnen "Push auf diesem Gerät ist aus" und bietet den Knopf erneut an. Deshalb bleibt E-Mail der Standardkanal.
- Tausende Abos in einer Transaktion: Versand findet im Worker statt, außerhalb der Termin-Transaktion; je Lauf höchstens 50 Zeilen (wie bisher), Push-Aufrufe mit begrenzter Parallelität (5).
- Service-Worker-Fehler nach Update: `sw.js` ohne Cache, nur zwei Ereignishandler, `skipWaiting` und `clients.claim` beim Aktivieren.
- Zeitzone: Text wird wie bei der Mail in der Vereins-Zeitzone formatiert (`formatLocal`).

## 8. Reihenfolge

1. Migration 0005, Konfiguration (`VAPID_*`, Allowlist), Startprüfung, Rechte- und Validierungstests
2. API: `/push/config`, Abos (Upsert, Löschen, Liste), `notifyPush` in `/me`
3. Outbox: Kanal-Spalte, Push-Zeilen beim Einreihen, `buildPush`, `PUSH_SENDER` mit `web-push`, Worker-Tests
4. Web: Service Worker, Manifest, Icons, Einstellungsbereich (Android/Desktop, iOS-Hinweis), Klick-Ziel mit Vereinswechsel, Abmelden löscht Abo
5. E2E-Ergänzungen (Manifest, Service Worker, Einstellungen), Doku: README (VAPID erzeugen, `.env`, `docker-compose.yml`), manuelle Checkliste
6. `/review` und `/security-review`, dann manuelle Gerätetests, dann `/qa`

## 9. Offene Entscheidungen

Keine, die Umsetzung blockiert. Standardannahmen, die Nico kippen kann:
- Push und Mail laufen parallel und unabhängig. Kein "Push, sonst Mail" (wegen unzuverlässiger Zustellung).
- Sperrbildschirm-Texte ohne Kindernamen, auch wenn die Mail sie enthält.
- Erinnerungen vor Terminen gehören in M4, nicht in M3.
- Ein Manifest und ein Symbol je Instanz, kein Vereinsbranding in V1.

## Bekannte Grenzen (aus dem Review von PR 18)
- **Teilerfolg:** Klappt Push auf einem Gerät und scheitert ein anderes nur vorübergehend, gilt die Meldung als gesendet. Das zweite Gerät bekommt sie nicht nachgeliefert. Die Mail bleibt der verlässliche Weg.
- **Abgelaufene Sitzung:** Läuft eine Sitzung ab, ohne dass sich die Person abmeldet, bleibt das Push-Abo des Geräts beim alten Konto, bis sich jemand dort neu anmeldet (dann wird es übernommen) oder der Push-Dienst 404/410/400 meldet.
- **Fehlerbehandlung:** 400, 404 und 410 löschen das Abo. 401/403 verwerfen ein einzelnes Abo nach drei Fehlern in Folge. Der Push-Versand pausiert 15 Minuten nur, wenn in einem Lauf mindestens zwei Abos 401/403 melden und kein Gerät Erfolg hatte.
