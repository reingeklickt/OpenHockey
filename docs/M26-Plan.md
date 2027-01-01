# M26 Vereinskonto bei Google Workspace und Microsoft 365

Stand: 01.01.2027, Plan aus `/plan-eng-review` gegen main 9383d8e. Teile 0, A und B gebaut (Abweichungen: Abschnitte 16 und 17). Baut auf M6 (Kalender-Abo), M23 (Anschlüsse) und dem
Mailversand über Microsoft 365 auf. Alles Heutige bleibt: OpenHockey läuft weiter ganz ohne Google oder Microsoft.

## 1. Auftrag

Nico (01.01.2027): „Eine Integration zu Google Workspace und MS365 soll auch kommen.“ Dazu am selben Tag: Das Tool ist komplett modular, ggf. mit
Untermodulen, und hält deutsches Recht, DSGVO und den Stand der Technik bei Sicherheit und Verschlüsselung ein; es soll auditfähig sein.

Was die Anbindung können soll, stand nicht im Auftrag. Nico hat den Umfang am selben Tag festgelegt (D1): zuerst Anmeldung und Vereinskalender. Ergebnis für den Verein: Vorstand, Trainerstab und
Geschäftsstelle melden sich mit dem Konto an, das sie ohnehin haben, und die Termine aller Teams stehen von selbst im Vereinskalender.

## 2. Was es schon gibt

| Bereich | Bestand | Lücke |
|---|---|---|
| Mail Microsoft 365 | `apps/api/src/mailer.ts`, Graph oder SMTP mit App-Token, je Installation | keine |
| Mail Google Workspace | geht technisch über `SMTP_URL` | keine Anleitung, nie mit einem echten Konto geprüft |
| Kalender | persönliches Abo (`calendar-feed.ts`), jede Person für sich | kein Kalender für den ganzen Verein; Google holt Abos nur alle 8 bis 24 h (M6-Plan) |
| Anmeldung | Better Auth mit E-Mail und Passwort, zweiter Faktor | kein Login mit einem anderen Konto |
| Zugangsdaten je Verein | `encryptSecret` (AES-256-GCM), OAuth-Ablauf mit `state` in `fitness-cloud.controller.ts` | nur für Fitness-Anbieter |
| Abruf und Störungen | `connection-sync.ts`: belegen über `next_sync_at`, `reauth`/`unavailable`, Hinweis an Admins | nur lesend, nur Spiele |

## 3. Umfang (Scope Challenge)

| Teil | Untermodul | Inhalt | Stand |
|---|---|---|---|
| 0 | keins | Anleitung: Mailversand über Google Workspace in `Betrieb.md` | beschlossen (D1) |
| A | `office_login` | Anmeldung mit dem Vereinskonto | beschlossen (D1) |
| B | `office_calendar` | Termine in einen Vereinskalender schreiben | beschlossen (D1) |
| C | `office_files` | Dokumente im Vereinslaufwerk ablegen | später, braucht einen Bereich „Dokumente“ |
| D | `office_directory` | Konten und Verteiler mit Teams und Gruppen abgleichen | später, eigene Datenschutzprüfung |

Je Teil ein PR, geschätzt 2 (0), 24 (A) und 20 Dateien (B) `[estimated]`. Oberhalb liegt das Modul `office` („Vereinskonto“) mit den Zugangsdaten;
ist es aus, sind alle Teile aus. Alles Standard aus. Das setzt das Feld `parent` im Modulkatalog voraus, das mit der Verwaltungsoberfläche kommt
(dort auch: Bereich „Anschlüsse“ in `MODULE_AREAS` und je Modul eine Zeile in `MODULE_ADMIN`).

**Warum C und D warten:** C braucht eine Stelle in OpenHockey, an der Dokumente entstehen; heute gibt es nur einzelne Ausdrucke und CSV-Dateien. D
liest das ganze Verzeichnis des Vereins, auch Personen, die OpenHockey nicht nutzen. Beides geht später ohne Umbau, weil Zugangsdaten und
Zustimmung schon am Modul `office` hängen und jedes Untermodul nur seine eigenen Rechte anfragt.

**Kleinere Anordnung geprüft:** Ein Vereins-Abo per Link (`.ics`) statt Teil B braucht weder App-Registrierung noch Schlüssel. Es ist aber eine
Datei hinter einer geheimen Adresse und kommt bei Google erst Stunden später an; eine Absage am Nachmittag fehlt dann im Kalender. Deshalb
Teil B. Für Vereine mit anderer Software bleibt das persönliche Abo.

## 4. Was wir über die Anbieter wissen

Gelesen am 01.01.2027, nicht an einem echten Mandanten ausprobiert:

| Punkt | Google Workspace | Microsoft 365 |
|---|---|---|
| Registrierung | eigenes Cloud-Projekt des Vereins, Nutzertyp **Intern**; dann [keine Prüfung durch Google nötig](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview) | App-Registrierung, nur dieses Verzeichnis |
| Feste Kennung einer Person | `sub`, dazu `hd` = Domain des Vereins | [`tid` und `oid`, nie E-Mail oder `upn`](https://learn.microsoft.com/entra/identity-platform/claims-validation) |
| Kleinstes Kalenderrecht | [`calendar.app.created`](https://developers.google.com/calendar/api/auth): nur Kalender, die OpenHockey selbst angelegt hat | `Calendars.ReadWrite` des Kontos, das zustimmt; also alle Kalender dieses Kontos |
| Doppelte Termine vermeiden | [eigene Termin-ID](https://developers.google.com/calendar/v3/reference/events/insert) (Ziffern und a–v): UUID ohne Striche passt | `transactionId` beim Anlegen |
| Mail | [`smtp-relay.gmail.com`](https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app) mit Freigabe der Server-IP, oder `smtp.gmail.com` mit App-Passwort (2.000 Mails am Tag) | fertig |

Folge für Microsoft: Das verbindende Konto soll ein eigenes Funktionskonto sein (z. B. `kalender@…`), nicht das einer Person. Beim Verbinden steht das
als Hinweis, und die Zustimmung nennt das Konto.

**Recht:** Beide Anbieter sind US-Konzerne. Übermittlungen stützen sich auf das EU-US Data Privacy Framework. Das Gericht der EU hat es am 03.09.2025
bestätigt, das [Rechtsmittel liegt seit 31.10.2025 beim EuGH](https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law-blog/20251201-european-court-of-justice-to-review-challenge-to-eu-us-data-privacy-framework);
ein Urteil haben wir nicht gefunden. Fällt es, muss ein Verein das Modul ausschalten können, ohne dass etwas in OpenHockey fehlt. Das ist eine Vorgabe für A und B.

## 5. Aufbau

```
 Google Workspace          Microsoft 365
        │                        │
 ┌──────┴────────────────────────┴──────┐
 │ OfficeProvider (eine Datei je Anbieter) │  Adressen fest im Code, prüft Domain/Mandant
 │ apps/api/src/adapters/office/<id>.ts    │  Kalender: anlegen, ändern, löschen
 └───────┬──────────────────────┬────────┘
         │ Identität            │ Kalender
 office-login.ts          office-calendar-sync.ts
   state prüfen,            alle 5 min: Soll (Termine) gegen Ist (Zuordnung)
   Konto suchen,            vergleichen, nur Unterschiede schreiben
   Sitzung ausstellen
         │                       ▲
         ▼                       │ liest nur
  Better Auth (Sitzung,      events, teams
  zweiter Faktor)
```

```ts
interface OfficeProvider {
  readonly id: "google" | "microsoft";
  issuer(acc: OfficeAccount): URL;                          // fest je Anbieter, Microsoft mit der Mandanten-ID
  identity(claims: IDToken, acc: OfficeAccount): string;    // geprüfte feste Kennung, wirft bei fremder Domain/Mandant
  readonly calendarScopes: readonly string[];
  calendar(token: string): { create(name): Promise<string>; put(cal, ev: OfficeEvent): Promise<string>; remove(cal, id): Promise<void> };
}
```

**Ablauf der Anmeldung:** Die Rückkehr vom Anbieter landet auf einer Seite der App (`/anmelden/vereinskonto`), die `code` und `state` per POST an einen eigenen Endpunkt
**innerhalb von Better Auth** gibt (`/sign-in/office`, kleines Plugin). Nur dort greift die Abfrage des zweiten Faktors; eine Nest-Route, die selbst eine Sitzung ausstellt, liefe daran
vorbei. Der Pfad kommt in `PUBLIC_AUTH_PATHS` und in die Grenzen je IP. Gleiches Muster für die Rückkehrseite wie `/konto/verbinden`.

**Bibliothek:** `openid-client` 6 (MIT) für Anmeldung, PKCE, Prüfung des ID-Tokens und das Erneuern der Zugänge, bei beiden Anbietern und in
beiden Teilen. Kalenderaufrufe sind wenige JSON-Anfragen über `fetch` mit denselben Grenzen wie `getJson` (Zeitlimit, keine Weiterleitung, 5 MB).

**Andere Form geprüft (design-twice): `@better-auth/sso`** (MIT) hält Anbieter je Verein in einer eigenen Tabelle.

| | `openid-client` und eigene Zuordnung (gewählt) | `@better-auth/sso` |
|---|---|---|
| Wer darf Anbieter anlegen | unser Recht `club:settings` | Standard: jede angemeldete Person, muss gesperrt werden |
| Konto finden | nur über vorher selbst verknüpfte Kennung | über geprüfte Domain und E-Mail |
| Zugang für den Kalender | dieselbe Bibliothek | deckt es nicht ab, zweiter Weg nötig |
| Mitgebracht | `jose`, `oauth4webapi` | zusätzlich SAML und XML |

Gewählt ist die erste Form: Sie verbirgt beide Anbieter hinter einer Schnittstelle, und die Regel „wer ist das“ steht an genau einer Stelle.

**Warum nicht die Tabelle `connections` aus M23?** Ihr Abruf liest Spiele, verlangt das Modul `games` und kennt nur feste Schlüssel. Hier wird geschrieben,
mit erneuerbaren Zugängen. Gemeinsam bleiben `adapters/errors.ts`, `encryptSecret` und die Regeln für Störungen.

## 6. Datenmodell

Migrationsnummern erst beim Bau (parallel laufende Arbeiten). Alle Tabellen mit `club_id`.

- `office_accounts`: (`club_id`, `provider`) als Schlüssel, `directory` (Domain bzw. Mandanten-ID), `client_id`, `client_secret_enc`, `secret_expires_on`, `updated_by`, `updated_at`. Ein Verein kann beide nutzen.
- `office_identities`: `user_id`, `club_id`, `provider`, `directory`, `subject`, `label` (Adresse, nur zur Anzeige), `linked_at`, `last_used_at`. Eindeutig (`club_id`, `provider`, `directory`, `subject`) und (`user_id`, `club_id`, `provider`).
- `office_states`: Token als Hash, Zweck (`login`, `link`, `calendar`), PKCE-Prüfwert und `nonce` verschlüsselt, `expires_at` (10 min), einmal gültig.
- `office_calendars`: `club_id`, `provider`, `calendar_id`, `connected_account`, `refresh_token_enc`, `next_sync_at`, `last_sync_at`, `last_error`, `failing_since`, `notified_at`.
- `office_calendar_events`: `calendar`, `event_id` (ohne Fremdschlüssel, damit Gelöschtes auffällt), `remote_id`, `content_hash`.
- `sessions.sign_in` (`password` | `office`, ohne Standardwert im Code), `office_club_id`, `office_expires_at`, mit CHECK: `office` braucht beide. Siehe Regeln 3 und 6.
- `office_pending_sign_ins`: Kennung des offenen zweiten Schritts (`2fa-…`), Verein, Zuordnung, Ablauf. Sonst ginge die Einschränkung beim Code verloren (F10).

## 7. Regeln

### Anmeldung

1. **Nie über die E-Mail zuordnen.** Wer das Vereinskonto nutzen will, ist einmal mit Passwort angemeldet, gibt es unter „Mein Konto“ erneut ein und
   verbindet beide. Danach gilt nur die feste Kennung. Es entstehen keine neuen Konten.
2. **Der zweite Faktor bleibt.** Ist er eingerichtet, kommt nach Google oder Microsoft noch der Code von OpenHockey.
3. **Die Sitzung gilt nur für diesen Verein.** Die Zugangsdaten verwaltet der Verein; er darf niemanden in einem anderen Verein anmelden können.
   Erlaubt sind in so einer Sitzung nur Routen mit einem Verein. Alles Kontoweite ist gesperrt, solange eine Route nicht ausdrücklich freigegeben ist: Auskunft über
   alle Vereine, Konto löschen, zweiter Faktor, Push-Geräte, Benachrichtigungen, neue Verknüpfungen. Dafür verlangt die Seite die Anmeldung mit Passwort.
4. **Das Passwort bleibt** als zweiter Weg, auch wenn der Anbieter ausfällt oder das Modul aus ist. Eltern ohne Vereinskonto merken nichts.
5. **Modul aus, Zuordnung gelöst oder Zugangsdaten entfernt:** Sitzungen dieses Wegs enden sofort. Austritt löscht die Zuordnung.
6. **Gesperrt beim Anbieter heißt nicht gesperrt bei uns:** Eine Sitzung mit dem Vereinskonto endet fest nach 24 Stunden
   (`office_expires_at`, geprüft in `sessionClubs()`). Das normale Ablaufdatum taugt dafür nicht, Better Auth verlängert es bei Gebrauch auf 14 Tage (F11).
7. **Andere Domain oder anderer Mandant** ist ein neuer Anbieter: Verknüpfungen und Sitzungen dieses Wegs enden, der Kalender wird getrennt, der Dialog sagt es vorher. Nur ein neues Geheimnis ändert nichts daran.

### Kalender

```
Alle 5 Minuten je Verein (belegt über next_sync_at)
  ├─ Modul aus / nicht verbunden ───────────▶ nichts
  ├─ Zugang erneuern, neuen Zugang SOFORT speichern, erst dann schreiben
  │     └─ abgelehnt ───────────────────────▶ reauth, Hinweis an Admins, in 24 h erneut
  ├─ Termine 30 Tage zurück bis 12 Monate voraus lesen, Inhalt als Prüfwert vergleichen
  │     ├─ neu oder geändert ─▶ schreiben, dann Zuordnung speichern
  │     ├─ gleich ────────────▶ nichts
  │     ├─ gelöscht oder nicht mehr für alle sichtbar ─▶ löschen
  │     └─ nur älter als 30 Tage ─▶ bleibt im Kalender, Zuordnung wird vergessen
  └─ 429, 5xx, Zeitlimit ─▶ Wartezeit beachten, Rest im nächsten Lauf
```

8. **Nur eine Richtung.** OpenHockey schreibt, der Kalender ist eine Anzeige. Änderungen dort werden nicht gelesen; das steht in der Beschreibung des Kalenders.
9. **Ein eigener Kalender**, von OpenHockey angelegt. Wer ihn sieht, stellt der Verein bei Google oder Microsoft ein.
10. **Keine Personen:** Art des Termins, Team, Zeit, Ort und Link. Keine Notiz (Freitext, oft mit Namen), keine Zusagen, keine Teilnehmer, also auch keine Einladungsmails.
11. **Termine nur für Teilgruppen oder Nominierte bleiben weg.** In OpenHockey sehen Familien sie auch nicht.
12. **Abgesagt** heißt „Abgesagt: …“ im Titel, der Termin bleibt stehen. Gelöschte verschwinden.
13. **Trennen** fragt, ob die Termine im Kalender bleiben oder gelöscht werden. Bei „Modul aus“ bleibt der letzte Stand stehen; der Dialog sagt das.
14. **Gleiche Termin-ID schon vorhanden** (409, nach einem Abbruch oder wenn ein gelöschter Termin wiederkommt): den vorhandenen Eintrag ändern und wieder bestätigen, nie einen zweiten anlegen.
15. **„Jetzt abgleichen“** belegt dieselbe Zeile über `next_sync_at` wie der regelmäßige Lauf. Ändern sich die Zugangsdaten währenddessen, zählt das Ergebnis nicht.
    Angefragt werden bei Google `access_type=offline` und erneute Zustimmung, bei Microsoft `offline_access`; ohne dauerhaften Zugang gilt die Verbindung als nicht eingerichtet.

## 8. Oberfläche und API

- Verwaltung → Vereinskonto: Anbieter wählen, Schritt für Schritt mit den Adressen zum Kopieren, Verbindung testen, Ablauf des Schlüssels mit Hinweis 30 Tage vorher.
- `GET/PUT/DELETE /club/office/:provider`, `POST …/test`, `POST …/calendar/connect`, `DELETE …/calendar`, `POST …/calendar/sync`.
- Mein Konto: „Vereinskonto verbinden“ und „trennen“. `GET /me/office`, `POST /me/office/:provider/link`, `DELETE /me/office/:provider`.
- Anmeldung: Knopf nur, wenn eingeschaltet. Bei mehreren Vereinen auf einem Server führt ein Link je Verein hin; die Seite zählt die Vereine nicht auf.
- `GET /office/start` leitet zum Anbieter, `POST /api/auth/sign-in/office` schließt ab (Abschnitt 5). Fehler enden auf der Anmeldeseite mit einem Satz, was zu tun ist, und verraten nicht, ob es ein Konto gibt.
- Texte in `de.json` und `en.json`, Gestaltung nach DESIGN.md. Anbieter nur als Text genannt, keine Logos.

**Rechte:** Einrichten und verbinden `club:settings`; verknüpfen jede Person für sich.

## 9. Sicherheit, Datenschutz, Nachweis

- Geheimnisse und Zugänge verschlüsselt gespeichert, nie ausgegeben, nie im Protokoll. Übertragung nur per TLS zu festen Adressen; die Mandanten-ID muss eine UUID sein.
- Anmeldung mit PKCE, `state` und `nonce`, an den Browser gebunden; Rückkehr nur auf feste Seiten der App.
- Protokoll (Audit-Log): eingerichtet, geändert, entfernt, Kalender verbunden und getrennt, Konto verknüpft und gelöst, Anmeldung mit Vereinskonto.
- Auskunft enthält die Verknüpfung, Austritt, Anonymisieren und „Konto löschen“ entfernen sie. Löschkonzept, Verarbeitungsverzeichnis, TOM,
  Dienstleister und Datenschutzhinweise bekommen je einen Eintrag; `docs-sync.test.ts` prüft die Fristen.
- Der Anbieter erfährt: wer sich wann bei OpenHockey anmeldet (A), Termine ohne Personen (B). Der Verein braucht seinen Vertrag zur Auftragsverarbeitung mit dem Anbieter; das Modul fragt beim Einschalten danach und hält Datum und Person fest.
- Vereinsdatei: `office_*` gehört in die Liste der nicht ausgegebenen Tabellen.

## 10. Funde der Prüfung

**Umfang**
- F1 `[INFORMATIONAL] (confidence: 9/10)` Der Auftrag nennt keinen Umfang. Lösung: D1.

**Architektur**
- F2 `[CRITICAL] (confidence: 10/10)` `better-auth/dist/plugins/two-factor/index.mjs:23` `signInPaths` kennt nur E-Mail, Benutzername und Telefon. Jede andere Anmeldung **überspringt den
  zweiten Faktor**, der bei Gesundheitsdaten Pflicht ist. Mit einem kleinen Versuch bestätigt: ohne Ergänzung entsteht sofort eine Sitzung; wird der eigene Pfad in die Bedingung des
  Plugins aufgenommen, kommt die Code-Abfrage und keine Sitzung bleibt übrig. Lösung: diese Ergänzung in `auth.ts`, mit Test, der bei einem Update der Bibliothek anschlägt.
- F3 `[CRITICAL] (confidence: 9/10)` Ordnete man über die E-Mail zu, könnte ein Verein mit eigenem Mandanten ein Konto mit fremder Adresse anlegen und sich damit als jede Person auf dem Server anmelden. Lösung: Regel 1.
- F4 `[CRITICAL] (confidence: 9/10)` `auth.guard.ts:43` lädt alle Vereine der Person. Auch nach Regel 1 könnte der Mandanten-Admin von Verein A über das verknüpfte Konto in Verein B handeln. Lösung: Regel 3.
  Die Einschränkung muss an **beiden** Stellen gelten: `auth.guard.ts` und `video-upload.ts:74`, das die Vereine selbst lädt. Dafür ein gemeinsames `sessionClubs()`.
- F5 `[CRITICAL] (confidence: 8/10)` `privacy.controller.ts:442` gibt die Auskunft über alle Vereine aus, unabhängig vom gewählten. Lösung: Regel 3, kontoweite Aktionen nur mit Passwort.
- F6 `[INFORMATIONAL] (confidence: 8/10)` Ein Aufruf bei jeder Terminänderung müsste an viele Stellen (Serien, CSV, Anschlüsse, Maßnahmen) und verlöre bei Störungen Änderungen. Lösung: regelmäßiger Vergleich als einzige Quelle.

**Zweite Prüfung (unabhängiger Durchgang, gleiches Modell):** acht weitere Funde, alle eingearbeitet.
- F10 `[CRITICAL] (confidence: 9/10)` `two-factor/index.mjs:326` merkt sich für den zweiten Schritt nur die Person. Die Sitzung nach dem Code hätte keine Einschränkung auf den Verein mehr; F2 hätte F4 wieder
  geöffnet. Lösung: `office_pending_sign_ins`; fehlt der Eintrag oder ist er unklar, gibt es keine Sitzung. Gilt für App-Code und Wiederherstellungscode.
- F11 `[CRITICAL] (confidence: 9/10)` `better-auth/dist/api/routes/session.mjs:180` verlängert jede Sitzung auf 14 Tage. Lösung: eigenes festes Ende (Regel 6).
- F12 `[CRITICAL] (confidence: 8/10)` `push.controller.ts:51` und `app.controller.ts` (`me/settings`) wirken kontoweit. Ein fremd gesteuertes Konto könnte ein Gerät für Meldungen aller Vereine anmelden. Lösung: Regel 3 sperrt
  alles Kontoweite, was nicht freigegeben ist, mit einem Test über alle Routen.
- F13 `[INFORMATIONAL] (confidence: 8/10)` „Konto löschen“ protokolliert nur für `req.clubs` (`privacy.controller.ts`). Lösung: in solchen Sitzungen gesperrt, bei Passwort bleibt die Liste vollständig.
- F14 bis F17 `[INFORMATIONAL] (confidence: 7/10)` ältere Termine nicht löschen, 409 behandeln, erneuerten Zugang sofort speichern, Wechsel der Domain, Ort der Sitzungsausstellung: Regeln 7, 14, 15 und Abschnitt 5.

**Code**
- F7 `[INFORMATIONAL] (confidence: 8/10)` Titel und Ort eines Termins baut schon `calendar-feed.ts` (`buildFeed`). Lösung: Titel herauslösen, beide nutzen ihn; die Notiz bleibt nur im persönlichen Abo.
- F8 `[INFORMATIONAL] (confidence: 7/10)` Microsofts geheimer Schlüssel läuft nach höchstens 24 Monaten ab. Ohne Hinweis steht der Kalender still. Lösung: Ablaufdatum beim Eintragen, Mail an Admins 30 Tage vorher.

**Leistung**
- F9 `[INFORMATIONAL] (confidence: 7/10)` Erster Lauf: rund 15 Teams mit 150 Terminen sind 2.250 Anfragen `[estimated]`. Lösung: nacheinander, höchstens 200 je Lauf, zuerst die nächsten Termine; die Oberfläche zeigt den Fortschritt.

## 11. Tests

```
CODE                                                  ABLÄUFE
office-login.ts                                       Trainer meldet sich an
 ├ [GAP] CRITICAL zweiter Faktor wird verlangt         ├ [GAP] [→E2E] verknüpfen, abmelden, mit Vereinskonto anmelden
 ├ [GAP] CRITICAL zwei Vereine, nach dem Code nur A     │
 ├ [GAP] CRITICAL Ende nach 24 h trotz Gebrauch         │
 ├ [GAP] CRITICAL alle kontoweiten Routen gesperrt      │
 ├ [GAP] CRITICAL gleiche E-Mail, nicht verknüpft       ├ [GAP] [→E2E] mit zweitem Faktor: Code-Seite
 ├ [GAP] CRITICAL anderer Verein → kein Zugang          ├ [GAP] Zustimmung beim Anbieter abgebrochen
 ├ [GAP] fremde Domain, fremder Mandant                 └ [GAP] Anbieter nicht erreichbar: Passwort geht weiter
 ├ [GAP] state abgelaufen, doppelt, anderer Browser   Admin richtet ein
 └ [GAP] falsche Signatur, aud, nonce                   ├ [GAP] falsches Geheimnis: Meldung mit nächstem Schritt
office-calendar-sync.ts                                 └ [GAP] trennen mit und ohne Löschen im Kalender
 ├ [GAP] neu, geändert, gleich, abgesagt, gelöscht    Datenschutz
 ├ [GAP] Teilgruppe und Nominierte fehlen              ├ [GAP] kein Name, keine Notiz in der Anfrage
 ├ [GAP] Abbruch nach dem Schreiben: nichts doppelt     ├ [GAP] Auskunft, Austritt, Anonymisieren
 ├ [GAP] älter als 30 Tage bleibt, 409, kommt wieder    │
 ├ [GAP] neuer Zugang gespeichert trotz Abbruch         │
 ├ [GAP] 401, 429 mit Wartezeit, 5xx                    └ [GAP] Sitzungen enden mit Modul aus
 └ [GAP] Kalender beim Anbieter gelöscht              Bestand: [★★★] Anmeldung, zweiter Faktor, Abo (vorhandene Tests)
```

Der Anbieter ist im Test ein kleiner HTTP-Server mit eigenem Schlüsselpaar, wie bei `fitness-cloud.test.ts`. **Regression (Pflicht):** Anmeldung mit Passwort,
zweiter Faktor, Video-Upload und Kalender-Abo laufen vor und nach dem Umbau unverändert grün. Was kein Nachbau zeigt: ein Durchlauf mit je einem echten
Testmandanten (Google Workspace, Microsoft 365) vor der Freigabe.

## 12. Was schiefgehen kann

| Weg | Störung | Verhalten | Sichtbar |
|---|---|---|---|
| Anmeldung | Anbieter gestört | Passwort geht weiter | Meldung auf der Anmeldeseite |
| Anmeldung | Schlüssel abgelaufen | wie oben, Mail an Admins | Verwaltung, 30 Tage vorher |
| Kalender | Zustimmung zurückgezogen, Passwort des Funktionskontos geändert | `reauth`, letzter Stand bleibt | Hinweis an Admins |
| Kalender | Kalender beim Anbieter gelöscht | nicht still neu anlegen, sondern `reauth` | Hinweis an Admins |
| Kalender | jemand ändert dort einen Termin | bleibt bis zur nächsten Änderung in OpenHockey | Beschreibung des Kalenders |

## 13. Nicht im Umfang

- Dateien und Verzeichnisabgleich (Teile C, D): siehe Abschnitt 3.
- Neue Konten beim ersten Anmelden: Konten entstehen weiter nur per Einladung.
- Passwort abschaffen: nähme Eltern den Zugang und dem Verein den Notweg.
- Zusagen aus dem Kalender, Termine aus dem Kalender lesen: zwei Quellen für denselben Termin.
- Chat und Videokonferenzen: kein Auftrag.
- SAML und andere Anbieter: Die Schnittstelle lässt weitere OpenID-Anbieter zu, gebaut wird es erst bei Bedarf.

## 14. Entscheidungen

| Nr. | Frage | Empfehlung | Stand |
|---|---|---|---|
| D1 | Was soll die Anbindung zuerst können? | Anmeldung und Vereinskalender (Teile 0, A, B) | entschieden 01.01.2027: wie empfohlen |

## 15. Aufgaben

- [x] **T1 (P2)** Teil 0: Abschnitt „Google Workspace“ in `Betrieb.md` unter „Mail“
- [x] **T2 (P1)** Modul `office` mit Untermodulen, Zugangsdaten, Seite in der Verwaltung, Hinweis auf den Ablauf (F8); nach dem Merge der Verwaltungsoberfläche
- [x] **T3 (P1)** Teil A, zuerst: Endpunkt in Better Auth, zweiter Faktor, Einschränkung über den zweiten Schritt hinweg, festes Ende (F2, F10, F11), mit Tests
- [x] **T4 (P1)** Teil A: `sessionClubs()` an beiden Stellen, kontoweite Routen gesperrt, außer freigegeben (F4, F5, F12, F13)
- [x] **T5 (P1)** Teil A: verknüpfen, anmelden, trennen, Wechsel der Domain (F3, F16), Seiten, Unterlagen zum Datenschutz
- [x] **T6 (P1)** Teil B: Kalender verbinden, Vergleich, Störungen (F6, F7, F9, F14, F15), Unterlagen zum Datenschutz
- [ ] **T7 (P1)** Durchlauf mit echten Testmandanten, danach `/security-review` und `/qa`

Keine neue Abhängigkeit (Abschnitt 16).

Reihenfolge: T1 jederzeit. T2, dann T3 bis T5 und T6; A und B berühren beide das Modul `office` und die Datenschutz-Unterlagen, deshalb nacheinander.

## 16. Gebaut: Teile 0 und A

Anleitung für Admins: [Vereinskonto](Vereinskonto.md). Anders als geplant:

- **`oauth4webapi` statt `openid-client`** (beide MIT, gleicher Autor, `openid-client` baut darauf auf): schon Abhängigkeit der API, es kommt also keine neue dazu.
- **Kein eigener Testknopf.** Der Admin probiert es mit dem eigenen Konto aus; nur so zeigt sich auch, ob Rücksprungadresse, Domain und Geheimnis stimmen.
- **Ein neues Passwort löst alle Verknüpfungen.** Sonst behielte jemand, der das Konto kurz in der Hand hatte und sich verknüpft hat, den Zugang auch nach dem Zurücksetzen.
- **Kontoweite Routen sind einzeln gekennzeichnet** (`@AccountRoute()`); ein Test ordnet jede Route hinter der Anmeldung ein und schlägt bei einer neuen ohne Einordnung fehl.
- **Kein neuer Kalender-Link** in so einer Sitzung (Fund aus `/security-review`): Der Link gilt ohne Anmeldung weiter und überlebte sonst das Ende nach 24 Stunden.
- **Spalten der Sitzung:** `office_identity_id` und `office_expires_at`. Der Verein folgt aus der Verknüpfung; endet sie, endet die Sitzung.

## 17. Gebaut: Teil B

Anleitung für Admins: [Vereinskonto, Abschnitt 5](Vereinskonto.md#5-vereinskalender). Anders als geplant:

- **Microsoft ohne `transactionId`:** Sie schützt nur kurz vor doppeltem Anlegen. Stattdessen merkt sich OpenHockey das Anlegen vorher und sucht den Eintrag nach einer verlorenen Antwort über eine unsichtbare Angabe am Termin. Ob der Filter auf dem eigenen Kalender so greift wie beschrieben, zeigt erst T7.
- **Hinweis „Änderungen nur in OpenHockey“ am Termin** statt am Kalender: Bei Microsoft hat ein Kalender keine Beschreibung.
- **Kalender gelöscht** ist ein eigener Zustand (`gone`), damit Admins den richtigen Rat bekommen. Ohne Änderungen fragt OpenHockey einmal am Tag nach; das hält auch den Zugang am Leben.
- **Neu verbinden mit demselben Konto** behält den Kalender und seine Freigaben.
- **Termine stehen als „frei“** und ohne Erinnerung im Kalender, sonst wäre das verbundene Konto dauernd belegt.
- **Trennen mit Löschen** löscht den ganzen Kalender. Gelingt das beim Anbieter nicht, bleibt er verbunden und die Seite sagt es.

## 18. Abgleich mit dem Bestand

```
REALITY: premise-table pass Zweiter Faktor greift nur auf drei Pfaden, mit einem Versuch bestätigt apps/api/src/auth.ts:76
REALITY: already-done pass Anmeldung nur mit Passwort, kein Vereinskalender vorhanden apps/api/src/auth.ts:19
REALITY: surface-check pass Anfragen an die Anbieter aus deren Beschreibung, nicht an echten Mandanten geprüft docs/M26-Plan.md:49
REALITY: binding-decisions pass Fremddienste nur über austauschbare Adapter docs/V1-Architektur-Konzept.md:85
REALITY: numbers pass Mengen sind als geschätzt gekennzeichnet docs/M26-Plan.md:35
REALITY: deferred-asks pass Dateien und Verzeichnis mit Grund verschoben docs/M26-Plan.md:39
REALITY: pr-count pass Drei PRs, einer je Teil docs/M26-Plan.md:35
```

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| CEO Review | `/plan-ceo-review` | Umfang | 0 | — | — |
| Outside Review | in `/plan-eng-review` | unabhängige zweite Sicht | 1 | unavailable | anderes KI-System fehlt; Ersatz durch gleiches Modell: 8 Funde, alle eingearbeitet |
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | ISSUES OPEN | 17 Funde, alle im Plan beantwortet, 0 offene Lücken |
| Design Review | `/plan-design-review` | Oberfläche | 0 | — | — |
| DX Review | `/plan-devex-review` | Entwicklung | 0 | — | — |

**OUTSIDE COVERAGE:** Zweite Sicht durch ein eigenes Modell derselben Familie; ein anderes KI-System war nicht verfügbar.

**VERDICT:** Umfang entschieden (D1), Plan bereit zum Bauen, sobald die Verwaltungsoberfläche auf main ist. Die Funde sind geplante Arbeit, noch kein Code.

NO UNRESOLVED DECISIONS
