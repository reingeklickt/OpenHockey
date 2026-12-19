# Mehrsprachigkeit (i18n)

Stand: 19.12.2026, Plan aus `/plan-eng-review` (GStack), Basis Version 0.7.1 (main 6da1a8f). Zwischenschritt vor bzw. neben M16.

Status: **Entwurf.** D1 entschieden (Nico 19.12.: Deutsch und Englisch). Plan vollständig, nächster Schritt PR A.

Ziel: Jede Person wählt in „Mein Konto“ ihre Sprache. Oberfläche, Fehlermeldungen, E-Mails, Push-Nachrichten und das Kalender-Abo erscheinen in dieser Sprache, Datum, Uhrzeit und Zahlen im passenden Format. Deutsch bleibt Ausgangssprache und Standard. Eine weitere Sprache kommt später ohne Codeänderung dazu: eine Datei pro Sprache, ein Eintrag in der Sprachliste. Der Umbau soll einfach und mechanisch sein, damit er schnell fertig ist und neue Funktionen (M16 ff.) gleich mehrsprachig entstehen.

## 0. Wichtigste Befunde vorab

1. **Die Sprache steht schon im Datenmodell.** `users.locale` gibt es seit M0 (`packages/db/src/schema.ts:42`, `text("locale").notNull().default("de")`), sie wird aber nirgends gelesen oder geändert. Keine Migration nötig, nur eine Prüfung auf erlaubte Werte in der API.
2. **Alle Texte stehen direkt im Code.** Web: 75 `.tsx`-Dateien (32 Seiten), grob 1.700 deutsche Texte in JSX und Attributen (`aria-label`, `placeholder`, Meldungen). API: 135 eigene Fehlermeldungen (`throw new …Exception("…")`, 7 davon mit Platzhaltern), deutsche Zod-Fehlerkarte `germanErrorMap` (`apps/api/src/http.ts:9`), 27 eigene Zod-Meldungen in `packages/shared`. E-Mails: `apps/api/src/mail-texts.ts` (alle Terminmails an einem Ort, `Record<MailKind, …>`) plus Systemmails in `NotificationWorker.systemMail` (`apps/api/src/notifications.ts:124`). Push: `apps/api/src/push.ts:100-130`. Feste Bezeichnungen in `packages/shared` (`permission-labels.ts`, Modulnamen in `modules.ts`, `TYPE_DE`). Gut: Mails und Push sind schon je an einer Stelle gebündelt.
3. **Datums- und Zahlenformat ist 28-mal fest auf `de-DE`.** Beispiele: `apps/web/lib/api.ts:175-195` (zentrale Terminformate), `apps/web/app/events/[id]/page.tsx:270`, `apps/web/app/kalender/page.tsx:13`, `apps/web/lib/views.ts:89`, `packages/shared/src/time.ts:25` (`formatLocal(…, locale = "de-DE")`). Dazu `I18nProvider locale="de-DE"` (`apps/web/lib/Providers.tsx:9`), `<html lang="de">` (`apps/web/app/layout.tsx:19`), `lang: "de"` im Manifest (`apps/web/app/manifest.ts:9`).
4. **Die Web-App übersetzt Serverfehler schon selbst.** `errorText` und `FIELD_DE` in `apps/web/lib/api.ts:15-50` machen aus Statuscodes und Feldnamen deutsche Sätze, eigene Servermeldungen werden durchgereicht. Das ist die natürliche Stelle für die Übersetzung der Standardfehler.
5. **E2E läuft fest auf Deutsch.** `apps/e2e/playwright.config.ts:17` setzt `locale: "de-DE"`, die 29 Specs suchen rund 950-mal nach deutschen Texten (`getByRole`, `getByText`). Mit Deutsch als Standard und Browsersprache als Vorschlag bleibt das grün. Wichtig: diese Einstellung darf nicht entfernt werden.
6. **Vereinsdaten sind kein Übersetzungsgegenstand.** Teamnamen, Gruppen, Dienstarten, Wertekatalog (auch aus Vorlagen eingespielte Namen wie in M15/M16), Mitteilungen bleiben so, wie der Verein sie eingibt.

## 1. Scope-Check

| Teil | Inhalt | Neu |
| --- | --- | --- |
| A Grundgerüst und Sprachwahl | Bibliothek einbinden, Sprache ermitteln, Sprachwahl in „Mein Konto“ und auf der Anmeldeseite, alle Datums- und Zahlenformate über die Sprache, `lang`-Attribut, React-Aria-Sprache, Rahmen (Navigation, Fußzeile, Anmelden, Passwort vergessen, Mein Konto) übersetzt, Prüftest für Sprachdateien | `messages/de.json`, `messages/en.json`, `PATCH me/settings` um `locale` erweitert |
| B Seiten übersetzen | Alle übrigen Seiten bereichsweise: Termine/Kalender/Zusagen, Team/Kader/Profil, Training, Spiele/Statistik, Verein/Verwaltung/Stammdaten/Einstellungen, Mitteilungen/Suche | nur Einträge in den Sprachdateien |
| C Server-Texte | Fehlermeldungen der API in Empfängersprache, Zod-Fehlerkarte je Sprache, E-Mails, Push, Kalender-Abo, feste Bezeichnungen aus `packages/shared` | Fehler-Filter in der API |

**Was es schon gibt (wird genutzt):** `users.locale`, `PATCH me/settings` (`apps/api/src/app.controller.ts:176`), gebündelte Mail- und Pushtexte, `errorText`/`detailText` in der Web-App, zentrale Formatfunktionen in `apps/web/lib/api.ts`, `formatLocal` mit `locale`-Parameter, `I18nProvider` von React Aria, E2E fest auf `de-DE`.

**Minimaler Weg:** Eine Bibliothek für Web und API, Schlüssel-basierte JSON-Dateien, Deutsch als Quelle. Keine Sprach-URLs (`/en/...`), weil die App hinter der Anmeldung liegt und keine Suchmaschinen braucht. Keine Übersetzungsplattform, keine automatische Übersetzung zur Laufzeit.

**Komplexität:** über 8 Dateien, aber gleichförmig. Drei Bau-PRs, Teil B bei Bedarf in zwei bis drei PRs nach Bereichen. Jeder PR ist für sich nutzbar: nach A ist der Rahmen umschaltbar, nicht übersetzte Seiten bleiben deutsch.

## 2. Architektur

### Bibliothek

- **Web: `next-intl`** (MIT, gepflegt, App Router, Next 15 und React 19), im Modus **ohne Sprach-Routing**: die Sprache kommt aus einem Cookie, die URLs bleiben gleich. `NextIntlClientProvider` im Root-Layout, `useTranslations("bereich")` in Client-Komponenten, `getTranslations` in Server-Teilen (Metadaten).
- **API und `packages/shared`: `use-intl`** (MIT, der Kern von `next-intl`), `createTranslator({ locale, messages })` funktioniert ohne React in Node. So gibt es ein Nachrichtenformat (ICU, mit Mehrzahl und Platzhaltern) und eine Prüfung für beide Seiten.
- Bewusst nicht: die automatische Textextraktion `useExtracted` von `next-intl`, weil sie laut Doku noch experimentell ist (https://next-intl.dev/docs/usage/extraction). Kann später nachgezogen werden, das Dateiformat bleibt gleich.
- Alternativen geprüft: `i18next` + `react-i18next` + `nestjs-i18n` (MIT, drei Pakete statt zwei, eigenes Format); Lingui (MIT, Quelltext als Schlüssel, aber SWC-Plugin an die Next-Version gekoppelt). Beides mehr Pflege für denselben Nutzen.

### Sprachdateien

```
packages/shared/messages/
  de.json        Quelle, alle Schlüssel
  en.json        gleiche Schlüssel
packages/shared/src/i18n.ts
  LOCALES = ["de", "en"] as const        # Sprachliste, einzige Stelle
  DEFAULT_LOCALE = "de"
  LOCALE_NAMES = { de: "Deutsch", en: "English" }   # immer in der eigenen Sprache
  pickLocale(cookie, userLocale, acceptLanguage) -> Locale
  intlLocale(l) -> "de-DE" | "en-GB"     # für Intl.DateTimeFormat, React Aria
```

- Schlüssel nach Bereich, wie die Ordner: `nav.*`, `konto.*`, `termine.*`, `kader.*`, `training.*`, `spiele.*`, `verwaltung.*`, `fehler.*` (API), `mail.*`, `push.*`, `ical.*`, `rechte.*`, `module.*`. Flach innerhalb des Bereichs, sprechende Namen (`termine.zusagen.button`), kein Durchnummerieren.
- Eine Datei je Sprache (keine Aufteilung nach Bereich), weil das bei rund 2.100 Einträgen gut lesbar bleibt und Prüfung und Laden einfach hält.
- Englisch nutzt britisches Datumsformat (`en-GB`: 19/12/2026, 24-Stunden-Uhr), passend zum europäischen Umfeld.

### Welche Sprache gilt

```
Angemeldet:      users.locale  (Server liefert es in /me, Web setzt Cookie oh-locale)
Nicht angemeldet: Cookie oh-locale  >  Accept-Language des Browsers  >  de
Neues Konto:      Sprache der Einladungsannahme (Cookie bzw. Browser) wird in users.locale gespeichert
E-Mail/Push/iCal: users.locale des Empfängers bzw. Abo-Inhabers
Einladungsmail:   Sprache der einladenden Person (die neue Person hat noch kein Konto)
```

- Umschalten in „Mein Konto“ schreibt `users.locale` (über `PATCH me/settings`, Wert nur aus `LOCALES`) und das Cookie und lädt die Seite neu. Auf der Anmeldeseite eine kleine Sprachauswahl, die nur das Cookie setzt.
- Ein unbekannter Wert in `users.locale` (z. B. eine später entfernte Sprache) fällt auf `de` zurück, nie auf einen Fehler.

### Fehlermeldungen der API (Teil C)

- Heute: `throw new ForbiddenException("An diese Teilgruppe darfst du keine Mitteilung senden.")`.
- Neu: `throw new ForbiddenException(msg("fehler.mitteilung.teilgruppe"))`. `msg(key, params?)` erzeugt ein kleines Objekt `{ key, params }`. Ein globaler `I18nExceptionFilter` übersetzt es mit der Sprache der Anfrage (angemeldet `users.locale` aus dem Guard, sonst `Accept-Language`) und antwortet wie bisher mit `{ message, details }`, zusätzlich `code: key`. Die Web-App bleibt damit unverändert: `errorText` zeigt `message`.
- Vorteil gegenüber Übersetzen beim Werfen: kein Request-Kontext in jeder Funktion nötig (kein AsyncLocalStorage), die 135 Stellen ändern sich rein mechanisch.
- Zod: `germanErrorMap` wird `zodErrorMap(t)`, der Filter übersetzt Details mit derselben Sprache. Eigene Zod-Meldungen in `packages/shared` bekommen Schlüssel statt Text (`"fehler.zeitraum.endeNachBeginn"`), die Fehlerkarte schlägt sie nach.
- Feldnamen in Details (`FIELD_DE` in der Web-App) wandern nach `felder.*` in die Sprachdateien.

### E-Mails, Push, Kalender

- `MAIL_TEXTS` bleibt die eine Stelle, die Funktionen bekommen `t` im Kontext (`Ctx`) statt fester Sätze. Grußformel, Fußzeile, Systemmails ebenso. Der Worker lädt `users.locale` des Empfängers mit (eine Spalte mehr im bestehenden Join).
- `formatLocal(at, tz, locale)` bekommt die Empfängersprache statt `de-DE`.
- Push wie Mail: `pushMessage(kind, payload, t)`.
- Kalender-Abo: Titel wie „Training“, „Abgesagt“ in der Sprache des Abo-Inhabers; der Feed liest `users.locale` über das Abo-Token.
- `sw.js`: der eine deutsche Ersatztext für eine Push-Nachricht ohne Inhalt wird neutral („OpenHockey“).

### Was bleibt Deutsch bzw. unverändert

- Vereinsdaten (siehe Befund 6), CSV-Spaltenköpfe (heute deutsch; englische Spaltennamen kommen als zusätzliche Aliasse in Teil C, die Vorlage zum Herunterladen in der Sprache der Person), Server-Logs, Kommandozeile `club-create`, Doku im Repo, Rechtstexte (Datenschutzvorlage bleibt Aufgabe des Vereins).
- Sortierung von Namen (`localeCompare(…, "de")` in API) bleibt, die deutsche Sortierung ist für Namen auch in Englisch korrekt.

### Diagramm

```
Browser ──Cookie oh-locale──> Next (getRequestConfig) ──messages[locale]──> Seiten (useTranslations)
   │                                   ▲
   │ PATCH me/settings {locale}        │ /me liefert user.locale, Web setzt Cookie
   ▼                                   │
API ── Guard: req.user.locale ── I18nExceptionFilter ── {message (übersetzt), code}
 └─ NotificationWorker ── users.locale des Empfängers ── MAIL_TEXTS / pushMessage (t)
```

## 3. Code-Qualität und Regeln für den Umbau

- **Mechanisch, Datei für Datei:** Text raus, Schlüssel rein, deutscher Text wortgleich nach `de.json`. Kein Umformulieren beim Umzug, sonst brechen E2E-Tests und Reviews werden schwer.
- **Platzhalter statt Zusammenkleben:** `${count} neue Termine` wird `"{count, plural, one {# neuer Termin} other {# neue Termine}}"`. Satzteile nicht aus mehreren Schlüsseln zusammensetzen (Wortstellung ist je Sprache anders). `list()` in `mail-texts.ts` wird `Intl.ListFormat`.
- **Links und Hervorhebungen im Satz** über `t.rich` (z. B. „Unter <link>Meine Daten</link> …“ in `apps/web/app/me/page.tsx:62`), nicht durch Zerlegen.
- **Formate nur über die Sprache der Seite:** `appLocale()` in `apps/web/lib/locale.ts` (liest `<html lang>`, das das Root-Layout setzt) ersetzt die 17 `de-DE`-Stellen der Web-App. Eine Funktion statt eines Hooks, weil die Formatfunktionen in `apps/web/lib/api.ts` außerhalb von Komponenten laufen und die Seite beim Sprachwechsel ohnehin neu lädt. Ab Teil A ist `"de-DE"` im Web-Code ein Fund (Test in `apps/web/test/i18n-coverage.test.ts`).
- **Neue Funktionen ab Teil A** (M16 PR B/C, alles Folgende) schreiben Texte gleich in die Sprachdateien. Regel in `CLAUDE.md` und `CONTRIBUTING.md`: keine sichtbaren Texte direkt im JSX, beide Sprachdateien im selben PR pflegen.
- **Englische Texte:** Duzen gibt es im Englischen nicht, der Ton bleibt freundlich und knapp wie im Deutschen. Kleines Glossar im Kopf von `en.json` bzw. in `docs/Mehrsprachigkeit.md` für Fachbegriffe (Kader → Roster, Trainerstab → Coaching staff, Zusage/Absage → Yes/No (attending), Helferdienst → Volunteer shift, Teilgruppe → Subgroup, Testtag → Testing day, Saisonwechsel → Season rollover).

## 4. Tests

| Test | Wo | Fängt |
| --- | --- | --- |
| Sprachdateien gleich: jede Sprache hat genau die Schlüssel von `de.json`, gleiche ICU-Platzhalter, jede Nachricht lässt sich parsen | `packages/shared/src/i18n.test.ts` (Vitest, Parser aus `use-intl`/`intl-messageformat`) | vergessene Übersetzung, Tippfehler im Platzhalter, kaputte Mehrzahl |
| Kein fester deutscher Text in übersetzten Dateien: Liste der fertig umgestellten Dateien, darin kein JSX-Text mit Umlauten oder deutschen Wörtern | `apps/web/test/i18n-coverage.test.ts` | Rückfall, neue Texte ohne Schlüssel |
| `pickLocale`: Reihenfolge Konto > Cookie > Browser > `de`, unbekannte Werte | `packages/shared` | falsche Sprache, Absturz bei alter Sprache |
| `PATCH me/settings` nimmt nur Werte aus `LOCALES`, `/me` liefert `locale` | `apps/api/src/api.test.ts` | ungültige Sprache in der DB |
| Fehler-Filter: gleiche Anfrage, Konto `en` bekommt englische Meldung, `code` gleich | `apps/api/src/i18n.test.ts` | Fehler in falscher Sprache |
| Mail und Push in Empfängersprache, Datum im Format der Sprache (bestehende Snapshot-Tests von `MAIL_TEXTS` laufen für `de` unverändert weiter, neue für `en`) | `apps/api/src/m5.test.ts` bzw. neue Datei | gemischte Sprache in einer Mail |
| E2E: Person stellt in „Mein Konto“ auf Englisch um, Navigation und Startseite englisch, nach Neuanmeldung immer noch englisch, Zurückstellen geht | `apps/e2e/tests/sprache.spec.ts` | Cookie/Konto laufen auseinander |
| Alle bestehenden E2E-Specs laufen unverändert auf Deutsch | CI | Verhaltensänderung durch den Umbau |

Regression: der Umbau darf keinen bestehenden Test ändern müssen, außer Imports. Muss ein E2E-Text geändert werden, ist das ein Hinweis auf ein versehentlich umformuliertes Deutsch.

## 5. Leistung und Fehlerfälle

- **Größe:** alle Texte einer Sprache gehen an den Browser (geschätzt 80–120 KB roh, 20–30 KB komprimiert). Vertretbar für eine PWA, die einmal lädt. Falls zu groß: nur benötigte Bereiche an den Client geben (`pick` im Layout), erst bei Bedarf.
- **Dynamisches Rendern:** das Root-Layout liest das Cookie, damit werden alle Seiten dynamisch gerendert. Heute sind fast alle Seiten Client-Seiten hinter der Anmeldung, praktisch keine Änderung.
- **Fehlender Schlüssel** in einer Sprache: `next-intl` und `use-intl` fallen per `getMessageFallback` auf Deutsch zurück und loggen einen Hinweis; der Prüftest verhindert das schon im CI.
- **Unbekannte Sprache im Konto:** Rückfall auf Deutsch (Abschnitt 2).
- **Mails in der Warteschlange** beim Update: Payload enthält keine fertigen Texte, nur Daten; übersetzt wird beim Versand. Alte Outbox-Zeilen funktionieren weiter.
- **Push-Abos** speichern keinen Text; neue Nachrichten kommen in der aktuellen Sprache.
- **Offline-Warteschlange** (`apps/web/lib/outbox.ts`) speichert Fehlermeldungen als Text zu abgelehnten Einträgen; nach Sprachwechsel bleiben diese alten Meldungen in der alten Sprache. Bewusst hingenommen (selten, kurzlebig).

| Neuer Ablauf | Fehlerfall | Test | Behandlung | Sichtbar |
| --- | --- | --- | --- | --- |
| Sprache umschalten | Speichern scheitert (offline) | E2E | Cookie wird nur nach Erfolg gesetzt | Meldung wie bisher |
| Mail an Konto mit Sprache `fr` (später entfernt) | unbekannte Sprache | Unit | Rückfall `de` | nein |
| API-Fehler | Schlüssel fehlt | Prüftest | Rückfall Deutsch, Log | nein |

## 6. Entscheidungen

- **D1 (entschieden, Nico 19.12.): Deutsch und Englisch zum Start.** Begründung: Englisch deckt ausländische Spieler, Trainer und Eltern im Verein ab und ist die Grundlage für jede weitere Sprache. Weitere Sprachen (z. B. Tschechisch, Polnisch, Russisch, Französisch) kommen später als einzelne Datei dazu, sobald jemand sie pflegt; die Technik ist dafür fertig. Mehr Sprachen sofort hieße mehr Text ohne jemanden, der sie prüft.
- Technisch entschieden in diesem Plan: Sprache je Konto (nicht je Verein), Deutsch als Standard und Quelle, keine Sprach-URLs, `next-intl` + `use-intl`, Fehler übersetzt ein Filter in der API, Vereinsdaten werden nicht übersetzt, Einladungen in der Sprache der einladenden Person.

## 7. Reihenfolge und Aufgaben

Zusammenspiel mit M16 (läuft parallel, Plan in PR #141): Teil A zuerst und klein halten, damit M16 PR B/C schon mit Schlüsseln baut. Teil B fasst die Seiten von M16 (Statistik-Katalog, Profil, neue Testseiten) erst an, wenn der jeweilige M16-PR gemergt ist, und nimmt sie dann mit.

### PR A Grundgerüst und Sprachwahl

1. `next-intl` (MIT) in `apps/web`, `use-intl` (MIT) in `packages/shared` und `apps/api`; Lizenzen im PR nennen.
2. `packages/shared/src/i18n.ts` (Sprachliste, `pickLocale`, `intlLocale`), `packages/shared/messages/de.json`, `en.json`.
3. `apps/web/i18n/request.ts` (`getRequestConfig`: Cookie, `Accept-Language`), Plugin in `next.config.mjs`, `NextIntlClientProvider` in `layout.tsx`, `lang` dynamisch, `Providers.tsx` mit `intlLocale`, Manifest-Sprache.
4. API: `PATCH me/settings` mit `locale`, `/me` liefert `locale`; Einladungsannahme speichert die Sprache.
5. `apps/web/lib/locale.ts` (`appLocale()`, `tx()`), alle 17 `de-DE`-Stellen der Web-App umgestellt.
6. Übersetzt: Navigation/AppShell, Fußzeile, Bausteine (Meldungen, Rückfrage, Zusage-Knöpfe, Laden), Anmelden, Passwort vergessen/zurücksetzen, Einladung annehmen, Seite nicht gefunden, Manifest, Übersicht „Mein Konto“ mit neuer Unterseite „Sprache“, `errorText`/Feldnamen/Offline-Meldung. Die übrigen Unterseiten von „Mein Konto“ (Benachrichtigungen, Kontakt, Kalender, Eltern, Meine Daten) kommen mit B1, Rollennamen (`ROLE_DE` aus `packages/shared`) mit C.
7. Tests: Prüftest Sprachdateien, `pickLocale`, API `locale`, E2E `sprache.spec.ts`.
8. Regel in `CLAUDE.md`/`CONTRIBUTING.md`, kurze Doku `docs/Mehrsprachigkeit.md` (neue Sprache hinzufügen, Glossar).

### PR B Seiten übersetzen (bei Bedarf B1–B3)

- B1: Start, Termine, Kalender, Zusagen, Helfer, Fahrten, Ausfall, Mitteilungen, Suche.
- B2: Team, Kader, Spieler/Profil, Kontakte, Transfers, Training, Spiele, Live-Erfassung, Statistik.
- B3: Verein, Gruppen, Verwaltung, Stammdaten, Saisonwechsel, Einstellungen, Löschanträge.
- Jeder Teil-PR erweitert die Liste im Abdeckungstest.

### PR C Server-Texte

1. `msg()` + `I18nExceptionFilter`, 135 Fehlermeldungen umgestellt, Zod-Fehlerkarte je Sprache, Schlüssel für eigene Zod-Meldungen in `packages/shared`.
2. `MAIL_TEXTS`, `systemMail`, Grußformel/Fußzeile mit `t`, Empfängersprache im Worker.
3. Push-Texte, Kalender-Abo, `permission-labels.ts`, Modulnamen, Termintypen.
4. CSV: englische Spaltennamen als Aliasse, Vorlage in der Sprache der Person.
5. Tests: Filter, Mails/Push `en`, Feed.

Danach: `/review` und `/qa` (ganze App einmal auf Englisch durchklicken, mobil und Desktop), `/design-review` für Textlängen (englische Texte sind oft kürzer, deutsche Komposita länger; Knöpfe und Reiter prüfen), dann `/gstack-ship`.

## Nicht im Umfang

- Übersetzen von Vereinsdaten (Teamnamen, Mitteilungen, Katalognamen, Dienstarten).
- Sprachen außer denen aus D1, Übersetzungsplattform (z. B. eine gehostete Weblate-Instanz) und Community-Prozess; erst wenn Freiwillige da sind.
- Rechts-nach-links-Sprachen (Layout-Spiegelung).
- Sprach-URLs und Suchmaschinen-Optimierung.
- Vereins-Standardsprache (Einladung in der Sprache der einladenden Person reicht für den Start).
- Doku im Repo, Server-Logs und Kommandozeilenwerkzeuge.

## GSTACK REVIEW REPORT

| Prüfung | Ergebnis |
| --- | --- |
| Scope-Check | 3 PRs (A Grundgerüst, B Seiten, C Server), Teil A klein und sofort nutzbar |
| Architektur | eine Bibliothek-Familie für Web und API, Sprache je Konto, bestehendes `users.locale` genutzt, Fehler-Filter statt Request-Kontext |
| Code-Qualität | mechanischer Umzug ohne Umformulieren, Formate nur über `format.ts`, Satzbau über ICU statt Zusammenkleben |
| Tests | Prüftest Sprachdateien, Abdeckungstest, API- und E2E-Tests, bestehende Tests unverändert |
| Leistung | Nachrichten 20–30 KB komprimiert, dynamisches Rendern ohne Nachteil |
| Offene Entscheidungen | keine (D1 Deutsch + Englisch entschieden) |
| Outside Voice | übersprungen (Cloud-Thread, kein zweites Modell eingerichtet) |
