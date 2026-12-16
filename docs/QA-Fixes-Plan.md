# Plan: Funde aus dem /qa (09.12., main 42bcfa6)

Ergebnis eines manuellen /plan-eng-review (GStack ist in der Cloud nicht installiert). Fachabläufe liefen im echten Compose-Stack ohne Fehler. Offen sind fünf Funde, alle in Konfiguration und Oberfläche, keiner im Rechtekern oder in der Mandantentrennung.

## Entscheidungen

### 1. Quickstart mit http://localhost (Blocker für jeden Erstnutzer)
Ursache: `loadConfig` verlangt in Produktion `https://` (sichere Cookies), Compose setzt immer `NODE_ENV=production`. Der Standardwert in `.env.example` (`http://localhost:3000`) widerspricht also der eigenen Prüfung.
- `http://` ist nur erlaubt, wenn der Host `localhost` oder `127.0.0.1` ist. Jede andere http-Adresse bleibt ein Startfehler. Begründung: Ohne Zwang zu https würden Cookies im echten Betrieb unverschlüsselt laufen; Loopback ist kein Netzwerk.
- `trustedOrigins` enthält bei Loopback beide Schreibweisen (`localhost` und `127.0.0.1`), sonst gibt es 403 „Origin", sobald jemand die andere öffnet.
- Besser Auth setzt `Secure` nach `baseURL`; mit http-Loopback also automatisch ohne Secure-Flag. Test: Cookie wird im Browser gesetzt.
- README: Abschnitt „Lokal ausprobieren" (Compose + `--profile dev` + Seed-Hinweis) getrennt von „Produktion".
- Verworfen: eigener Dev-Modus mit `NODE_ENV=development`. Das würde Seed und Mail-ins-Log in einem Stack erlauben, der aussieht wie Produktion.

### 2. Ratenbegrenzung (429)
- Web: `api.ts` und Login unterscheiden den Status. 429 zeigt „Zu viele Versuche. Bitte in einer Minute erneut probieren." (Wartezeit aus `Retry-After`, falls vorhanden). „E-Mail oder Passwort falsch" nur noch bei 401.
- Compose: festes Netz (`ipam` Subnetz) und `TRUSTED_PROXIES` standardmäßig auf dieses Subnetz, damit jeder Client seinen eigenen Zähler hat. Sonst sperrt ein Angreifer mit Fehlversuchen alle Nutzer aus (gemeinsamer Bucket).
- API: Beim Start in Produktion eine Warnung im Log, wenn `TRUSTED_PROXIES` leer ist.
- Test: Integrationstest, dass zwei unterschiedliche `x-forwarded-for` getrennt zählen, sobald der Proxy vertraut ist, und nicht, wenn er es nicht ist.

### 3. Eltern sehen Formulare, die sie nicht nutzen dürfen
Der Server prüft richtig (403), die Oberfläche zeigt nur zu viel. Die Rechte stehen schon in `/me` (`isAdmin`, `canTransfer`, `teams[].canCreateEvents`).
- Admin-Link und Admin-Formulare nur bei `isAdmin`, Termin-Formular nur bei `canCreateEvents` des Teams, Teamwechsel-Beantragung nur bei Rolle mit Recht.
- Keine neue Rechtelogik im Web: nur vorhandene Felder aus `/me` lesen, der Server bleibt die Quelle der Wahrheit.
- Test (E2E): Eltern-Login sieht weder Admin-Link noch „Termin anlegen"; Direktaufruf von `/admin` zeigt „Nur für Admins." statt Formular.

### 4. Technische Fehlertexte
- Eine zentrale Tabelle in `api.ts`: 400 „Bitte Eingaben prüfen", 403 „Dazu fehlt dir die Berechtigung", 404 „Nicht gefunden", 409 „Das wurde zwischenzeitlich geändert, bitte neu laden", 429 siehe oben, 5xx „Da ist etwas schiefgelaufen. Bitte später erneut versuchen."
- Meldungen des Servers (`j.message`) bleiben, wenn sie bewusst deutsch formuliert sind. Umgesetzt ohne neues `code`-Feld: Nest-Standardtexte ("Forbidden" usw.) werden erkannt und durch die Tabelle ersetzt; Zod-Prüffehler liefern nur noch "Bitte Eingaben prüfen." (Details im Feld `details`). Englische Standardtexte („Forbidden") erreichen so nie die Oberfläche.
- Test: Unit-Test der Zuordnung; E2E prüft, dass kein Fehlertext „Forbidden" oder „Fehler 500" sichtbar wird.

### 5. Kleine Buttons mobil
`btn` hat schon `minHeight: 44`; betroffen sind Buttons mit eigenem Inline-Stil. 
- Alle `<button>` und Link-Buttons auf `btn`/`btnOn` umstellen, kleine Varianten bekommen mindestens 44 px Trefferfläche.
- Test (E2E, Viewport 375×667): Auf den Hauptseiten haben alle sichtbaren Buttons Höhe und Breite ≥ 44 px (Prüfung per `boundingBox`). Das verhindert Rückfall.

## Reihenfolge und Umfang
Ein PR, vier Commits: (1) Config + Compose + README, (2) Fehlertexte + 429, (3) Rechte in der Oberfläche, (4) Buttons + E2E-Prüfungen. Aufwand etwa ein halber Tag. Keine Migration, keine API-Änderung außer dem optionalen `code`-Feld.

## Risiken
- Loopback-http-Ausnahme: kleiner, klar begrenzter Eingriff in die Sicherheitsprüfung. Prüfen, dass `localhost.evil.com` und `127.0.0.1.evil.com` abgelehnt werden (URL parsen, nicht per `startsWith`).
- Fester Docker-Subnetz kann mit einem vorhandenen Netz kollidieren: Wert per `.env` überschreibbar machen.

## Nicht in diesem PR
Push/PWA (M3), Mails zu Helfer- und Fahrtänderungen, Saison-Rollover. Offener Befund aus dem Review: Mail-Worker sendet innerhalb einer Transaktion (Duplikate bei Absturz) und N+1 in `myEvents`; eigener Fix-PR, falls Nico es will.

## Nächste Schritte
Bauen → `/review` → `/qa` erneut auf einem lokalen Rechner (Compose, Testkonten) → `/ship`.

## Umsetzungsstand
Gebaut in PR 14. Abweichung: Das Navigationsmenü war schon nach Rechten gefiltert; die Lücke lag in den Direktaufrufen von `/admin` und `/teams/<id>/new`. Die Proxy-Zählung der Ratenbegrenzung hat keinen Integrationstest (in Tests ist sie aus), nur die Compose-Konfiguration und die Startwarnung.
