# Technische und organisatorische Maßnahmen (Vorlage, Art. 32 DSGVO)

> Vorlage, keine Rechtsberatung. Teil A beschreibt nur, was die Software OpenHockey wirklich tut (mit Verweis auf den Code). Teil B muss der Verein bzw. der Betreiber selbst ausfüllen.

## A. Maßnahmen in der Software

**Zugang und Anmeldung**
- Keine offene Registrierung (`apps/api/src/auth.ts`, `disableSignUp`). Konten entstehen per Einladung durch Admins. Ausnahmen: der erste Admin über die Ersteinrichtung, nur solange es weder Verein noch Konto gibt und nur mit dem Einrichtungscode aus dem Protokoll der API (`first-run.controller.ts`), oder per Befehl auf dem Server (`club:create`); Testkonten aus einer Testverein-Datei, nur mit Adressen auf `.test`, `.example` oder `.invalid` (`packages/db/src/club-file.ts`).
- Passwörter mindestens 10 Zeichen, gespeichert nur als Hash (Better Auth, scrypt).
- Begrenzung der Anmeldeversuche je IP (20 pro Minute), „Passwort vergessen“ 3 pro 5 Minuten, Passwortabfrage beim Konto löschen und beim zweiten Faktor je 5 pro 15 Minuten je Konto (`auth.ts`, `app.module.ts`).
- Sitzungen laufen nach 14 Tagen ab; Cookies nur über HTTPS in Produktion (`WEB_URL` muss `https://` sein, `config.ts`).
- Zweiter Faktor (Code aus einer App, TOTP, `two-factor.ts`): für jede Person freiwillig. Sobald ein Bereich mit sensiblen Daten an ist (Wellness, Belastung, Fitnessdaten, Gesundheit, Körper- und Vitalwerte) oder das Adressbuch (M27), ist er Pflicht für Admins und für alle mit Zugriff auf diese Daten: Ohne ihn ruhen die Admin-Rolle und die Rechte auf diese Daten (`mfaMissing`, `permissions.ts`), eigene Daten und Kinder bleiben. Einschalten kann so einen Bereich nur, wer den zweiten Faktor hat. Einrichten beendet alle anderen Sitzungen; Abschalten und neue Codes verlangen Passwort und Code. Raten ist begrenzt (5 Versuche je Anmeldung, Sperre von 15 Minuten nach 10 Fehlern, in der Sitzung 5 je 15 Minuten). Zurücksetzen durch einen Admin geht nur bei Konten, die allein zum eigenen Verein gehören, sonst durch den Betreiber; beides beendet alle Sitzungen, steht im Audit-Log und geht als Mail an die Person.
- Anmeldung mit dem Vereinskonto (M26, Standard aus; OpenID Connect mit PKCE, `state` und `nonce`, `office.ts`, `adapters/office/oidc.ts`): nur nach eigener Verknüpfung mit Passwort, zugeordnet über die feste Kennung, nie über die E-Mail-Adresse; fremde Domains und Verzeichnisse werden abgewiesen. Der zweite Faktor gilt auch hier. Die Sitzung sieht nur diesen Verein, endet fest nach 24 Stunden und darf nichts Kontoweites. Das Client-Geheimnis liegt verschlüsselt in der Datenbank (AES-256-GCM) und wird nie ausgegeben. Verknüpfen und Trennen melden wir der Person per Mail; beides steht im Protokoll.
- Ein neu gesetztes Passwort meldet alle Sitzungen des Kontos ab und macht übrige Links zum Passwort-Setzen (Einladung für ein neues Konto, „Passwort vergessen“) ungültig (`auth.ts`, `revokeSessionsOnPasswordReset`, `onPasswordReset`).
- Einladungs- und Passwort-Links sind zufällig, nur als Hash gespeichert und zeitlich begrenzt (`secret-token.ts`, `admin.controller.ts`).

**Berechtigungen und Trennung**
- Rollenmodell (Admin, Kaderverantwortliche, Trainerstab, Eltern, Athleten) mit einer zentralen Prüfung `can()` bei jeder Anfrage auf dem Server (`packages/shared/src/permissions.ts`).
- Mandantentrennung: jede Abfrage ist auf den Verein der angemeldeten Person beschränkt; Tests prüfen den Zugriff auf fremde Vereine (`api.test.ts`).
- Eltern sehen nur eigene Kinder, ab der Altersgrenze nur mit Zustimmung des Athleten (`m7.test.ts`).
- Rechte enden sofort: Admins entziehen Vereinsrollen, trennen Eltern von Kindern oder entfernen Personen aus dem Verein; der Rechte-Kontext wird bei jeder Anfrage neu geladen. Kein Verein bleibt ohne Admin (Sperre in der Datenbank-Transaktion). Direkt vergeben lassen sich Rollen nur an Personen, die schon zum Verein gehören (`admin.controller.ts`, `club-leave.ts`, `rollen.test.ts`).
- Rechte nachvollziehbar: Was jede Rolle darf, steht in einem Katalog (`ROLE_PERMISSIONS`), aus dem auch die Rechte-Übersicht für Admins entsteht. Eine Rechte-Matrix im Test (`rechte-matrix.txt`) macht jede Änderung an Rechten im Review sichtbar. Massenaktionen in der Verwaltung laufen in einer Transaktion mit denselben Regeln wie Einzelaktionen und stehen im Audit-Log nur mit IDs, ohne Namen.

**Sensible Bereiche (ab v0.9.0)**
- Wellness, Belastung, Fitnessdaten, Gesundheit, Körper- und Vitalwerte und Video sind im Verein Standard aus und nur vom Admin einzuschalten (`packages/shared/src/modules.ts`).
- Wellness-, Belastungs- und Fitnesswerte sowie Gesundheitseinträge speichert der Server nur mit gültiger Einwilligung für genau diesen Zweck (`consents.purpose`); Athleten markieren und persönlich teilen in Videos ebenso. Das gilt auch für die Spielfähigkeit. Das Video selbst braucht ab 14 Jahren keine Einwilligung; für ein Team mit jüngeren Athleten lässt es sich nur anlegen, wenn für alle diese Athleten die Einwilligung gilt. Für Minderjährige willigt ein Elternteil ein, Jugendliche mit eigenem Konto zusätzlich selbst; bei Wellness, Belastung und Fitnessdaten zusätzlich nur mit Vereinsschalter (`apps/api/src/sensitive-consent.ts`). Gilt die Einwilligung nicht mehr (z. B. neues eigenes Athletenkonto ohne eigene Zustimmung), sieht der Trainerstab Wellness- und Belastungswerte sofort nicht mehr; Athleten und Eltern sehen sie weiter. Eltern können ihre Einwilligung bis zum 18. Geburtstag des Kindes widerrufen, auch wenn sie ab der Altersgrenze des Vereins sonst nichts mehr sehen; dabei endet nur ihre eigene Zustimmung, und die Daten werden gelöscht, wenn danach keine Einwilligung mehr gilt (Art. 7 Abs. 3 DSGVO, `parentMayOnlyRevoke`).
- Anschlüsse an Verbandssysteme: Zugangsdaten des Vereins liegen verschlüsselt in der Datenbank (AES-256-GCM) und werden nie ausgegeben. Der Abruf geht nur an fest eingebaute Adressen, liest nur und folgt keinen Weiterleitungen; Antworten sind in der Größe begrenzt und werden geprüft. Übernommen wird nur, was eine berechtigte Person bestätigt (`connection-sync.ts`, `connection-proposals.ts`).
- Verbindung zu Fitness-Anbietern (OAuth 2.0): Zugangsdaten des Vereins und Zugangsschlüssel der Athleten liegen verschlüsselt in der Datenbank (AES-256-GCM) und werden nie ausgegeben. Die Anmeldung gilt 10 Minuten, einmal und nur für die Person, die sie begonnen hat; vor jedem Speichern prüft der Server Einwilligung, Bereich und Team erneut (`fitness-cloud.controller.ts`, `fitness-sync.ts`).
- Erweiterungen (Standard aus) laufen als eigener Dienst, nie im Prozess von OpenHockey. Sie weisen sich mit einem Geheimnis aus, das nur auf dem Server liegt, lesen nur vom Admin bestätigte Daten eingeschalteter Vereine und können nichts schreiben. Meldungen an sie sind signiert (`extensions.ts`, `extensions.controller.ts`).
- Automatische Erkennung im Video (Standard aus, Betreiber und Verein müssen sie einschalten): Der Analyse-Dienst bekommt nur einzelne Bilder ohne Verein, Team, Namen oder Zeit und speichert nichts; gespeichert werden Boxen ohne Zuordnung zu Athleten, sichtbar nur für den Trainerstab (`video-analysis.ts`).
- Ein Widerruf löscht sofort: bei Wellness, Belastung und Fitnessdaten die Werte des Zwecks (`sensitive-consent.ts`, `PURPOSE_DELETES`) samt Verbindung zum Fitness-Anbieter (die Freigabe dort löscht der nächste Lauf, `fitness-sync.ts`), bei Gesundheit alle Einträge, Behandlungen und die Spielfähigkeit (das Protokoll bleibt, `player-health.controller.ts`), bei Video die Markierungen des Athleten und seine persönlichen Freigaben (`video.controller.ts`; Team-Videos bleiben; war das Kind beim Dreh unter 14, prüft sie der Trainerstab binnen 14 Tagen, sonst sind sie gesperrt, `video-reviews.ts`).
- Einschätzungen (Standard aus) schreiben und lesen nur, wer `assessment:manage` im aktuellen Team des Athleten hat (Standard Cheftrainer und Co-Trainer, Admins nicht automatisch); Familien liefert der Server nur Freigegebenes und nie die Notiz des Trainerstabs. Das Audit-Log enthält nur Kennungen, keine Punkte und keine Texte (`assessments.controller.ts`).
- Wellness- und Belastungswerte lesen die betroffene Person, ihre Eltern und im Team nur, wer `wellness:view` bzw. `load:view` hat (Standard Cheftrainer und Co-Trainer, über Gruppen nur ausdrücklich); ein Admin ohne Teambezug sieht nichts.
- Jeder Lesezugriff des Trainerstabs auf Wellness-, Belastungs- und Fitnesswerte steht im Protokoll `sensitive_access_log`: wer, welcher Athlet, Zweck, Ansicht, Tag und Anzahl, ohne Werte. Es wird vor der Antwort geschrieben; schlägt das fehl, gibt es keine Werte. Kein Ändern oder Löschen über die API. Athleten und Eltern sehen es unter „Mein Konto“ → „Wer hat gelesen“, zusammen mit den Protokollen für Gesundheit und Vitalwerte (`sensitive-log.ts`).
- Die Auskunft, die ein Admin zu einem Athleten abruft, enthält keine sensiblen Daten (Positivliste `ADMIN_EXPORT_PARTS`, `privacy.controller.ts`).
- Bekommt jemand über eine Gruppe neu ein Recht auf sensible Daten, geht eine Mail an alle Admins, auch an den, der es vergeben hat (`sensitive-grants.ts`). Rollen im Trainerstab lösen keine Mail aus.
- Körper- und Vitalwerte (M21): erst ab 14 Jahren und nur mit Einwilligung (Zweck `vital`); lesen und eintragen nur der Athlet, seine Eltern und der Trainerstab mit `test:manage` und Teambezug; jeder Lesezugriff des Trainerstabs, jedes Eintragen und Löschen im Protokoll `vital_access_log` (`apps/api/src/vitals.controller.ts`); Widerruf löscht alle Vitalwerte (`PURPOSE_DELETES`).
- Gesundheit: Einträge und Behandlungen lesen nur Personen, denen der Admin das Recht `health:record` ausdrücklich über eine Gruppe gibt (keine Standardrolle, auch nicht der Admin); der Trainerstab sieht nur die Spielfähigkeit. Jeder Lesezugriff anderer steht im Protokoll `health_access_log`, das Athleten und Eltern sehen (`apps/api/src/player-health.controller.ts`).
- Video: Upload nur nach Prüfung von Sitzung, Verein, Modul, Recht und Größe (`apps/api/src/video-upload.ts`); das Original wird nach dem Umwandeln gelöscht (`apps/api/src/video-worker.ts`). Abspielen nur über signierte Links, die nach 4 Stunden ablaufen (HMAC, `apps/api/src/video-token.ts`); Ausschnitte liefern nur ihre eigenen Teile des Videos. Eine Sperre nach einem Widerruf gilt auch für schon ausgestellte Links.

**Nachvollziehbarkeit**
- Jede schreibende Aktion steht mit Konto, Zeit und Gegenstand im Audit-Log, in derselben Transaktion wie die Änderung (`packages/db/src/write.ts`). Admins sehen daraus unter **Verwaltung → Protokoll** nur die Verwaltungsvorgänge ihres Vereins (feste Liste `ADMIN_AUDIT` in `packages/shared/src/admin-audit.ts`; nicht: Zusagen, Anwesenheit, Einwilligungen, Gesundheits- und Leistungsdaten) und können sie als CSV herunterladen; jeder Download steht selbst im Protokoll. Bei der Spielfähigkeit steht dort nur, dass sie geändert wurde, nicht der Wert.
- Zu jeder Einwilligung in einen sensiblen Bereich ist gespeichert, welche Fassung des Textes angezeigt wurde (`consents.text_version`, alle Fassungen unter `packages/shared/consent-texts/`).
- Antworten der API werden nicht zwischengespeichert (`Cache-Control: no-store`, Ausnahmen: Bilder, Videos und Kalender-Abo).

**Verschlüsselung**
- Transport: HTTPS über einen TLS-Proxy vor der App (mitgeliefert als Compose-Profil `tls` oder eigener, siehe `docs/Betrieb.md`); die App selbst ist ohne weitere Angabe nur auf dem Server erreichbar; HSTS-Header gesetzt (`apps/web/next.config.mjs`). Mails gehen im Betrieb nur verschlüsselt an den Mailserver (`apps/api/src/mailer.ts`).
- Gespeicherte Geheimnisse (API-Schlüssel der Vereine, Push-Schlüssel der Geräte) mit AES-256-GCM verschlüsselt (`packages/db/src/secretbox.ts`, Schlüssel aus `APP_SECRET`).
- Sicherungen lassen sich mit `age` verschlüsseln (`BACKUP_AGE_RECIPIENT`, `docker/backup.Dockerfile`): Auf dem Server liegt nur der öffentliche Schlüssel, der Klartext wird nicht auf die Platte geschrieben, ältere Sicherungen werden mit umgestellt. Die CI prüft das mit richtigem, falschem und ohne Schlüssel.
- Push-Inhalte Ende-zu-Ende verschlüsselt (RFC 8291, `apps/api/src/push.ts`); nur Push-Dienste von Google, Mozilla, Apple und Microsoft erlaubt.

**Datensparsamkeit**
- Ausfallmeldung nur mit Datum, ohne Grund (`availabilitySchema`). Mails nur mit Vornamen, Sperrbildschirm ohne Kindernamen.
- Spiele und Statistik: Athleten des Gegners nur als Rückennummer, nie mit Namen. Athleten und Eltern sehen in der Aufstellung nur das eigene Kind, in Statistik und Spielbericht ebenso, bis der Trainerstab die Namen für das Team freigibt (Standard: nicht freigegeben; `team_stat_settings.player_visibility`, `m15c.test.ts`). Offline-Einträge der Live-Erfassung, Testwerte und Zusagen liegen bis zum Senden im Browser des Geräts, Athleten nur als ID (`apps/web/lib/outbox.ts`).
- Keine Analyse-, Tracking- oder Werbedienste; keine externen Schriften oder Skripte (Content-Security-Policy `default-src 'self'`, `next.config.mjs`).
- Automatische Löschfristen, siehe [Loeschkonzept.md](Loeschkonzept.md).

**Verfügbarkeit und Wiederherstellung**
- Tägliche Sicherung der Datenbank mit Rotation (`docker-compose.yml`, Dienst `backup`), Wiederherstellung mit `scripts/restore.sh`, das seitdem erledigte Löschungen nachholt; beides prüft die CI bei jedem Pull Request (`scripts/smoke-compose.sh`).
- Update mit Sicherung direkt davor (`scripts/update.sh`). Automatischer Neustart aller Dienste, Health-Check mit Datenbank- und Mail-Prüfung (`/api/health`).
- Hinweis in der Verwaltung, wenn Mails nicht zugestellt werden konnten.

**Entwicklung**
- Automatische Tests für Rechte, Datenschutz und Abläufe bei jedem Pull Request; Abhängigkeiten nur mit AGPL-verträglichen Lizenzen; Geheimnis-Scan mit gitleaks über die ganze Git-Historie in der CI (Standardregeln, bekannte Testwerte in `.gitleaks.toml` ausgenommen).

## B. Maßnahmen des Betreibers (auszufüllen)

- **Server und Hoster:** [Anbieter, Standort (EU), Auftragsverarbeitungsvertrag, physische Sicherheit beim Hoster]
- **Zugang zum Server:** [wer hat Shell-Zugriff, SSH nur mit Schlüssel, Updates des Betriebssystems]
- **Geheimnisse:** `.env` nur für den Betreiber lesbar (`chmod 600 .env`); `APP_SECRET`, `POSTGRES_PASSWORD`, VAPID-Schlüssel nicht weitergeben.
- **Platte des Servers:** [verschlüsselt mit LUKS ja/nein, wer kennt das Passwort; Pflicht vor sensiblen Bereichen]
- **Sicherungen:** Ordner nur für den Betreiber (`chmod 700 backups`); [verschlüsselt mit age ja/nein, wo liegt der geheime Schlüssel (zwei Orte außerhalb des Servers); Pflicht vor sensiblen Bereichen]; [Kopie außer Haus, verschlüsselt, Ziel und Aufbewahrung]; Wiederherstellung [Datum] getestet.
- **Video (falls eingeschaltet):** Das Volume `videodata` ist nicht Teil der Datenbanksicherung; [eigene Sicherung ja/nein, Speicherort, Zugriff].
- **TLS-Proxy:** [Caddy/nginx, Zertifikate, Zugriffslog kurz aufbewahrt, geheime Schlüssel in Adressen geschwärzt (siehe docs/Betrieb.md, TLS-Proxy)]
- **Überwachung:** [externer Dienst für `/api/health`, wer wird benachrichtigt]
- **Admins im Verein:** [wer ist Admin, Vertretung, Verpflichtung auf Vertraulichkeit, Schulung]
- **Vorfälle:** [wer meldet Datenpannen innerhalb von 72 Stunden an die Aufsichtsbehörde]
