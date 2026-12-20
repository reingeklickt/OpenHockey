# Oberflächentests (E2E) und Compose-Smoke-Test

Bei jedem PR laufen in der CI zwei zusätzliche Jobs. Sie ersetzen einen Teil von `/qa` (die Klickwege der Rollen) und prüfen, dass `docker compose up --build` wirklich startet.

## Playwright (`apps/e2e`)

Echter Browser (Chromium) gegen die echte Web-App und die echte API mit frischer Datenbank (Migrationen + Dummy-Verein). Mails gehen über SMTP an einen kleinen Mail-Sink (`mail-sink.ts`), die Tests lesen sie von dort.

Abgedeckt:

- **Anmeldung** (`auth.spec.ts`): falsches/richtiges Passwort, Abmelden, Passwort vergessen mit Mail, Reset-Link und neuer Anmeldung, unbekannte Adresse.
- **Termine und Zusagen** (`events.spec.ts`): Trainer legt Termin an, Eltern sehen ihn und bekommen die Mail, Zu-/Absage für das eigene Kind, Trainer sieht die Namensliste, Eltern sehen nur Zahlen und das eigene Kind, fremde Eltern sehen nichts Fremdes, Mail abbestellen (keine Mail mehr, Einstellung bleibt), Termin ändern und absagen, Eltern dürfen keine Termine anlegen.
- **Verwaltung** (`admin.spec.ts`): Admin lädt Elternteil ein, Einladung per Mail, Passwort festlegen, Anmeldung; Eltern/Trainer kommen nicht in die Verwaltung; Admin eines anderen Vereins sieht keine fremden Personen; Admin gibt und entzieht eine Vereinsrolle über „Rollen ändern“, die eigene Person lässt sich nicht entfernen, Entziehen lässt sich rückgängig machen, Admin vergeben fragt nach; Personen suchen und nach Team filtern, zwei Personen per Sammelaktion eine Rolle geben und rückgängig machen, Sammel-Einladung fragt nach; Rechte-Übersicht „Wer darf was“. Letzte Admin-Person, gleichzeitiges Entziehen, Person entfernen und Mandantentrennung prüfen die API-Tests (`rollen.test.ts`).
- **Teamalltag (M2)** (`teamalltag.spec.ts`): Helferdienst anlegen und eintragen (voller Dienst für andere Eltern), Ausfallmeldung nur mit Datum (sichtbar für Trainer und eigene Eltern, nicht für andere), Fahrgemeinschaft anbieten, buchen, Mitfahrernamen nur für Fahrer, Teamwechsel (Trainer beantragt, Kader genehmigt, Neuverteilung, Mail).
- **Oberfläche** (`oberflaeche.spec.ts`): Eltern sehen keine Verwaltung und kein Termin-Formular, keine englischen Fehlertexte; auf dem Handy (375 px) haben alle Buttons mindestens 44 px.

- **Diensttausch und Erinnerungen (M5)** (`diensttausch.spec.ts`): Dienst abgeben („sucht Ersatz“), Übernehmen durch anderes Elternteil mit Mails an beide, Schalter „Erinnerungen“, Vorlaufzeiten unter Einstellungen. Den zeitgesteuerten Planer prüfen die API-Tests (`m5.test.ts`) mit fester Uhr.

- **Kalender-Abo (M6)** (`kalender.spec.ts`): Admin schaltet das Abo unter Einstellungen → Bereiche frei, Elternteil erzeugt den Link, Abruf ohne Anmeldung liefert `text/calendar` ohne Kindernamen, nach „Abo beenden“ 404. Rechte, Zeitfenster, ETag, Ratenbegrenzung und Datenschutz prüfen die API-Tests (`calendar.test.ts`).

- **Vereinsbetrieb (M4)** (`vereinsbetrieb.spec.ts`): Admin legt Team und Spieler an und importiert Spieler per CSV, Saisonwechsel zeigt eine Vorschau ohne Änderung, Eltern sehen „Meine Daten“ und laden die Auskunft herunter, Trainer haben keine Stammdaten, Fehler nennen den Grund (Saisonende vor Beginn, falsches Passwort beim Konto löschen), „Konto löschen“ führt ohne Fehlermeldung zur Anmeldung mit Bestätigung.

- **Spielerkonten (M7)** (`spielerkonto.spec.ts`): Admin lädt einen über 16-Jährigen ein (die E-Mail eines Elternteils wird abgelehnt), ohne Zustimmung sieht das Elternteil den Spieler nicht, der Spieler setzt sein Passwort und gibt seinem Elternteil Zugriff. Dass Spieler selbst zusagen dürfen, prüfen die API-Tests.

- **Betrieb (M8)** (`betrieb.spec.ts`): Fußzeile mit Impressum, Datenschutz und dem Link „Quellcode (AGPL-3.0)“ (ohne `SOURCE_URL` das offizielle Repo) auf Anmeldung, „Passwort vergessen“ und Einladung (ohne Anmeldung) und angemeldet; die Startseite zeigt die laufende Version aus der Datei `VERSION` (mit Commit, wenn bekannt). Dass ein gesetztes Passwort ältere Links ungültig macht und `club:create --resend` bei unbekannter E-Mail abbricht, prüfen die API-Tests (`m8.test.ts`).

- **Rahmen und Vereinsfarbe (M9)** (`rahmen.spec.ts`): Seitenleiste zeigt je Rolle nur erlaubte Bereiche (spätere Module als „bald“), Trainerstab und Verein starten bei „Heute“, oben in der Seitenleiste steht die Suche, unten „Mein Konto“ beim Namen; am Handy Menü mit Abmelden und für Eltern die Tabs Termine, Kalender, Mitteilungen und Mein Konto; Admin ändert die Vereinsfarbe, sie wirkt sofort, lässt sich rückgängig machen, ungültige Werte gehen nicht.

- **Neue Ansichten (M9 Teil D)** (`ansichten.spec.ts`): Trainer sehen „Heute“ mit „Braucht dich“ (offene Antworten), „x von y dabei“ und Teams, der Kader führt zum Profil ohne Familiendaten; Admins sehen im Profil Geburtsdatum, Eltern und Konto; Eltern haben weder „Heute“ noch „Team“, der Kalender zeigt die Termine der eigenen Kinder als Liste und Monat; ungültige Teams und Zeiträume werden abgelehnt.

- **QA-Funde M9 und Verwaltung** (`qa-m9.spec.ts`, `qa-m9d.spec.ts`, `qa-verwaltung.spec.ts`): deutsche Meldung ohne Verbindung, Fehler und Erfolg am Formular, Statuspille bei 320 px, Ausfall im Kader als Wort, Kalender-Link mit fremdem Team, Sammel-Einladung nur an offene Einladungen, Trainerstab aufnehmen (Auswahl über die Suche nach Name oder E-Mail) und herausnehmen, Sammelleiste am Handy über der Tab-Leiste.

- **Kader und Profile (M10)** (`kader-profile.spec.ts`): Trainer setzt Position und Rückennummer im Profil (Kader zeigt sie), Eltern pflegen nur die vom Verein freigegebene Schusshand, ein Elternteil gibt sein Telefon frei und steht dann in der Kontaktliste des Trainers (E-Mail nicht), Admin legt eine Halle an und der Trainer legt nach der Überschneidungswarnung trotzdem an, Admin teilt der U11 eine Eiszeit zu (Termin außerhalb warnt, Kader zeigt die Eiszeit). Rechte, Mandantentrennung, Anonymisieren, Leihe, Ehemalige und Belegung prüfen die API-Tests (`m10.test.ts`).

- **Module und Gruppen (M11)** (`gruppen.spec.ts`): Admin legt den Vorstand aus der Vorlage an und nimmt ein Elternteil als Kasse auf, das Elternteil sieht sich unter „Wer ist wer“ (ohne Menüpunkt Gruppen); Bereich „Gruppen und Organigramm“ aus und wieder an; Einladung kennt die Trainerstab-Funktionen Teammanager und Betreuer; Einladung mit „Nur Gruppe oder Amt“ zeigt Funktion samt Gruppe („Schriftführung (Vorstand)“), nach dem Annehmen steht die Person in der Gruppe. Rechtebündel, Positivliste, Sichtbarkeit, Amtszeiten, Saisonwechsel und Mandantentrennung prüfen die API-Tests (`m11.test.ts`).

- **Mitteilungen, Abstimmungen, Suche (M12)** (`mitteilungen.spec.ts`): Trainer schreibt an die U11 mit Abstimmung (Empfängerzahl vor dem Senden), Elternteil bekommt die Mail, sieht den Hinweis auf „Termine“, liest und stimmt für sein Kind ab; der Trainer sieht „1 von … geöffnet“, die Namen und wer wofür gestimmt hat. Ein Elternteil aus einem anderen Team sieht die Mitteilung nicht. Die Suche findet die Mitteilung, aber kein fremdes Kind; der Trainer findet es. Anonyme Abstimmungen, Erinnerung vor der Frist, Dienste für Gruppen, Löschfrist und Datenschutz prüfen die API-Tests (`m12.test.ts`).
- **Training (M13)** (`training.spec.ts`): Trainer legt eine Übung mit Schlagworten an und lädt eine Skizze hoch (wird WebP), trägt ein Training von gestern nach, legt am Termin einen Plan mit der Übung an (Dauer wird übernommen, Druckknopf da), bestätigt die Anwesenheit (ohne Angabe für alle kein Speichern) und sieht den Bericht mit Trainings, geplanten Stunden und Quote. Ein Elternteil sieht am Termin weder den internen Plan noch die Anwesenheit und hat keinen Eintrag „Training“. Vereinsvorlagen, Frist nach 24 Monaten, Bildformate, Rechte (`attendance:view`, Gruppe nur mit `attendance:record` bestätigt ohne Bericht) und Datenschutz prüfen die API-Tests (`m13.test.ts`).
- **Sprache (Mehrsprachigkeit Teil A)** (`sprache.spec.ts`): Elternteil stellt in „Mein Konto“ auf Englisch um (Navigation und `lang` englisch), nach neuer Anmeldung ohne Cookie bleibt Englisch, zurück auf Deutsch; auf der Anmeldeseite Englisch wählen, nach der Anmeldung übernimmt das Konto die Wahl. Gleiche Schlüssel und Platzhalter in allen Sprachen prüft `packages/shared/src/i18n.test.ts`, die Sprache des Kontos und neuer Konten `push.test.ts`.
- **Teams und Kader (M14 Teil A+B)** (`teams-abteilungen.spec.ts`): Admin legt eine Abteilung an und ordnet ein Team zu, Stammdaten und Kalender gruppieren die Teams; Trainerstab mit späterem Beginn erscheint als „geplant“ und lässt sich löschen, Herausnehmen beendet den Eintrag, er steht unter „Früher im Trainerstab“. Abteilungsrechte, Überschneidungen und Rechte prüfen die API-Tests (`m14.test.ts`).
- **Teilgruppen und Nominieren (M14 Teil C+D)** (`kader-teilgruppen.spec.ts`): Trainer legt im Kader eine Teilgruppe an, ein Termin nur für sie erscheint bei deren Eltern und nicht bei anderen; Nominieren holt einen Spieler dazu; Stammdaten: zweites Team wird Zweitteam mit nur nominierten Terminen, ein zweites Stammteam lehnt der Server ab. Regel „eingeladen“, Sicht (D1), Mitteilungen an Teilgruppen und den Vergleich SQL gegen reine Fassung prüfen die API-Tests (`m14-kader.test.ts`).

- **Spiele und Aufstellung (M15 Teil A)** (`spiele.spec.ts`): Trainer legt an einem Spiel-Termin die Spieldaten mit neuem Wettbewerb an (danach kein zweites Spiel), plant die Aufstellung (doppelt besetzter Platz lässt sich nicht speichern, Torhüter und Reihe 1) und trägt den Endstand nach Verlängerung ein; ein Elternteil sieht das Spiel und in der Aufstellung nur das eigene Kind, ohne Knöpfe zum Ändern. Turniere mit mehreren Spielen, Vorbelegung aus Zusagen und „Reihe“-Teilgruppen, Gäste nur nach Nominierung, Modul aus, Mandantentrennung und Datenschutz prüfen die API-Tests (`m15.test.ts`).

- **Live-Erfassung und Spielbericht (M15 Teil B)** (`live.spec.ts`): Trainer startet ein Spiel auf der Live-Seite und erfasst ein Tor mit zwei Vorlagen; ohne Netz (`context.setOffline`) landen ein Schuss und ein weiteres Tor in der Warteschlange („2 Einträge warten aufs Senden“), mit Netz kommen beide an. Im Spielbericht trägt er die Spielzeit nach und ein Gegentor nach, der Endstand folgt den Ereignissen. Ein Elternteil sieht den Bericht nur mit der Beteiligung des eigenen Kindes und ohne Knöpfe zum Ändern. Idempotentes Nachsenden, Stand bei Korrekturen, 24-Stunden-Frist nach Spielende, Kaderauswahl nur für Erfassende und Datenschutz prüfen die API-Tests (`m15b.test.ts`).

- **Statistik (M15 Teil C)** (`statistik.spec.ts`): Trainer erfasst ein vergangenes Spiel (Tor mit Vorlage), beendet es und sieht Torschützin und Vorlagengeber in der Feldspieler-Tabelle sowie das Spiel in der Teamansicht. In den Einstellungen gibt er die Namen für das ganze Team frei und nimmt die Bullys aus der Live-Erfassung (der Knopf fehlt danach). Ein Elternteil sieht mit Freigabe alle Namen, nach dem Zurücksetzen nur das eigene Kind; die Einstellungen sieht es nicht. Rechenregeln (Siegtor, Torhüterwechsel, Überzahlgelegenheiten, Penaltyschießen) prüft `stats.test.ts`, Rechte und Einstellungen `m15c.test.ts`.

- **Spielplan und Wertekatalog (M15 Teil C)** (`spielplan.spec.ts`): Trainer lädt unter „Spiele“ einen Spielplan als CSV hoch, sieht die Vorschau (2 neu), legt die Spiele an und sieht sie in der Übersicht; dieselbe Datei ein zweites Mal ergibt keine Doppel. Er benennt den Wettbewerb um. Der Admin legt im Wertekatalog einen eigenen Knopf an und blendet ihn aus; der Trainer pflegt den Katalog nicht. Fehlerzeilen, Formel-Zellen, Mandantentrennung und die Regel „Standardwerte nicht umdefinieren“ prüft `m15c.test.ts`.

- **Leistungstests (M16)** (`leistungstests.spec.ts`): Trainer legt am Handy einen Testtag an und erfasst Versuche, ein Wert ohne Netz wartet („1 Wert wartet auf das Senden“) und kommt mit Netz an; der Testtag zeigt den gezählten Wert und die Versuche. Der Teamvergleich zweier Testtage zeigt die Veränderung je Spieler und darunter „Mittlere Veränderung“ und „Spannweite der Veränderung“ mit Vorzeichen. Ein Elternteil sieht unter „Tests“ nur das eigene Kind (auch im Profil), nach der Freigabe durch den Trainerstab das ganze Team. Bei ausgeschaltetem Modul nennen Testtag, Erfassen und Vergleich den Grund statt „nicht gefunden“. Rechte, CSV, Richtwerte, Konflikte zweier Geräte, Körpermaße und Datenschutz prüfen die API-Tests (`m16.test.ts`, `m16b.test.ts`, `m16c.test.ts`); dass die Warteschlange während des Sendens neue Einträge im selben Lauf mitnimmt, `apps/web/test/outbox.test.ts`.
- **Belastung (v0.9.0 Teil G)** (`belastung.spec.ts`): Admin schaltet das Modul und den gemeinsamen Schalter „Wellness und Belastung auch für Minderjährige“ ein, der Trainer richtet die Abfrage nach Training und Spiel ein („0 von 10 eingewilligt“), ein Elternteil willigt für Ben ein und sieht „Belastung von Ben“, der Trainer sieht „1 von 10 eingewilligt“, öffnet „Belastung im Team“ (noch keine Werte) und speichert Methode und Grenze; am Ende schaltet der Admin das Modul wieder aus. Antworten, Rechnen (Anstrengung × Minuten, Verhältnis ab 21 Tagen) und Widerruf prüft `apps/api/src/v090g.test.ts`.
- **Fitnessdaten (v0.9.0 Teil I)** (`fitnessdaten.spec.ts`): Admin schaltet Belastung und Fitnessdaten ein, ein Elternteil willigt für Ben in „Fitnessdaten aus Dateien“ ein, lädt eine CSV (Minuten, Anstrengung) hoch, sieht „2 neue Tage, 0 schon da“ und übernimmt 6 Werte (Belastung gerechnet); beim zweiten Hochladen ist alles „schon da“ und Übernehmen gesperrt. Am Ende schaltet der Admin beide Bereiche aus. Ruhepuls, Schlaf, Spalten ausgeschalteter Bereiche, Trainerstab, Widerruf nur dieser Quelle: `apps/api/src/v090i.test.ts`.
- **Gesundheit (v0.9.0 Teil J)** (`gesundheit.spec.ts`): Admin schaltet das Modul ein, ein Elternteil willigt unter „Mein Konto → Gesundheit“ für Ben ein und sieht leere Einträge und ein leeres Protokoll, der Trainer öffnet „Gesundheit“ und sieht nur die Spielfähigkeit („nicht angegeben“), ohne Link zum Spieler. Am Ende schaltet der Admin das Modul aus. Erfassen mit `health:record` (Gruppe „Physio“), Protokoll jedes Lesezugriffs, Auskunft, Widerruf, Löschfrist und Anonymisieren: `apps/api/src/v090j.test.ts`.
- **Video (v0.9.0 Teil K–M)** (`video.spec.ts`): Admin schaltet das Modul ein, der Trainer lädt ein mit FFmpeg erzeugtes 4-Sekunden-Video per tus hoch („in der Warteschlange“), der Test startet den Video-Dienst mit `--once`, der Trainer öffnet das fertige Video und setzt den Marker „Tor“; das Elternteil von Ben willigt unter „Mein Konto → Video“ ein und sieht, dass noch nichts geteilt ist. Am Ende schaltet der Admin das Modul aus. Braucht `ffmpeg` auf dem Rechner (CI installiert es). Signierte Links, Pfade, Ausschnitte, Freigaben, Kommentare, Widerruf, Auskunft und Löschfrist: `apps/api/src/v090k.test.ts`.
- **Wellness (v0.9.0 Teil E)** (`wellness.spec.ts`): Admin schaltet das Modul und „Wellness auch für Minderjährige“ ein, der Trainer richtet den Check-in ein („0 von 10 eingewilligt“); das Elternteil von Ben sieht ohne Einwilligung keinen Check-in, willigt unter „Mein Konto → Wellness“ ein und beantwortet ihn; der Trainer sieht „1 von 10 eingewilligt“ und Bens Werte. Volljährige, Widerruf löscht, Ausschalten für Minderjährige löscht, Admin ohne Teambezug sieht nichts, Löschfrist und Anonymisieren prüfen `v090e.test.ts` und `packages/shared/src/wellness.test.ts`.
- **Fragebögen (v0.9.0 Teil D)** (`frageboegen.spec.ts`): Trainer legt einen einmaligen Fragebogen mit Skala und Freitext an, der erste Durchgang öffnet sofort („0 von 10 geantwortet“); das Elternteil von Ben bekommt die Mail, antwortet für Ben und sieht danach „Schon beantwortet“, aber kein Ergebnis; der Trainer sieht „1 von 10 haben geantwortet“ und die Einzelantwort mit Namen. Zeitplan, Sommerzeit, zwei Läufe, Erinnerung, anonym ab 3 Antworten, nach dem Termin, Modul aus, Löschfrist und Anonymisieren prüfen `v090d.test.ts` und `packages/shared/src/surveys.test.ts`.

- **QA-Funde Pilotstart** (`qa-pilotstart.spec.ts`): Ein Konto, das aus seinem letzten Verein entfernt wurde (Archiv), sieht keinen Kalender, sondern den Hinweis „Dein Konto gehört zu keinem Verein (mehr)“, und die Seite `/kalender` fragt keine Termine ab (keine 403-Antwort von `/events`). Löschlauf und Archivfristen prüfen die API-Tests (`retention.test.ts`).

- **QA-Funde M14** (`qa-m14.spec.ts`): Anmelden und „Neues Passwort“ senden nie per GET (kein Passwort in der Adresszeile, auch bevor das Skript geladen ist), die Terminseite fragt für Eltern keine Anwesenheit ab. Dass Zusagen wegfallen, wenn eine Teilgruppe oder „nur nominierte Termine“ die Einladung nimmt, prüfen die API-Tests (`qa-m14.test.ts`).

- **QA-Funde Design Teil 3–5** (`qa-design.spec.ts`): `/konto/eltern` ohne eigenen Spieler zeigt einen Hinweis statt einer leeren Seite; Kontaktdaten, Lizenzen und Einwilligungstext lassen sich erst nach einer Änderung speichern. Dass ein unveränderter Einwilligungstext die Version nicht erhöht, prüft `m4.test.ts`, die Meldung bei offenen Kindern ohne Elternkonto `erinnern.test.ts`.

- **QA-Funde v0.7.0** (ohne eigene E2E-Spec): Eine nachträgliche Korrektur eines vergangenen Termins schickt keine „Geändert“-Mails, und die Statistik liefert `regularPeriods` für die Beschriftung „Verlängerung“ statt „4“ (`qa-v070.test.ts`); der Spielbericht nennt die eigene Vorlage auch ohne sichtbaren Torschützen (`apps/web/test/spielbericht.test.ts`).

- **QA-Funde v0.8.1** (ohne eigene E2E-Spec): Nach dem Wechsel auf NestJS 11, Express 5 und zod 4 bleibt die Schnittstelle wie in v0.8.0. Deutsche Fehlertexte, Zeiten ohne Sekunden oder mit Versatz ohne Doppelpunkt, eine Zeit ohne Zeitzone (Eingabefehler statt 500) und „Pflichtfeld fehlt“ bei fehlendem Auswahlfeld prüft `zod-errors.test.ts`; dass eine Anfrage ohne Inhalt die fehlenden Felder nennt, `spieltag.test.ts`; den CSV-Import am Testtag über 100 kB `m16b.test.ts`. Dass eine zweite Korrektur desselben Werts auf dem gerade gesendeten Stand aufbaut (Erfassen und Live), prüft `apps/web/test/outbox.test.ts`.

- **PWA und Push (M3)** (`push.spec.ts`): Manifest und Icons, `sw.js` ohne Cache, Service Worker registriert sich, Push-Bereich ausgeblendet ohne VAPID, Schalter und Knopf mit aktivem Push (Serverantwort simuliert), `?club=` im Klick-Link. Echte Zustellung prüft die CI nicht (headless Chromium kann keine echten Abos bei FCM anlegen), dafür die manuelle Checkliste unten.

Lokal starten (Postgres mit Rolle `oh`/`oh` auf Port 5432 nötig):

```bash
pnpm install
pnpm --filter @openhockey/e2e exec playwright install chromium
pnpm --filter @openhockey/e2e e2e
```

Die Tests legen die Datenbank `openhockey_e2e` bei jedem Lauf neu an. Eigene Adressen: `E2E_DATABASE_URL` (Datenbank, bewusst nicht `DATABASE_URL`, damit nie die Dev-Datenbank überschrieben wird) und `E2E_ADMIN_DATABASE_URL` (Verbindung zum Anlegen der Datenbank). Mit `PW_CHROMIUM=/pfad/zu/chrome` lässt sich ein vorhandener Browser verwenden.

Die API läuft dabei mit `DISABLE_RATE_LIMIT=1`, damit die vielen Anmeldungen nicht in die Ratenbegrenzung laufen. Die Variable ist in Produktion verboten (die API startet dann nicht).

Bei Fehlern lädt die CI den Bericht mit Screenshots und Traces als Artefakt `playwright-report` hoch.

## Compose-Smoke-Test (`scripts/smoke-compose.sh`)

Baut alle Images, startet den Stack wie in der README (wartet auf die Health-Checks von `api`, `web` und `backup`), legt den Dummy-Verein an und prüft über den Web-Proxy: `/api/health` mit Version, Anmeldung (richtig, falsch, ohne Sitzung), `/me`, und dass die Passwort-vergessen-Mail über SMTP bei Mailpit ankommt.

Seit M8 außerdem der Betrieb aus [Betrieb.md](Betrieb.md): `club:create` im Produktionscontainer (Einladung kommt bei Mailpit an, doppelter Name bricht ab), `scripts/backup-now.sh` (Datei enthält das Schema `drizzle`), eine Änderung nach der Sicherung, `scripts/restore.sh` mit fehlender Datei (verändert nichts) und mit der Sicherung (Änderung weg, Anmeldung geht, keine Migration doppelt), und `docker compose stop api` in unter 8 Sekunden (geordnetes Herunterfahren). Nicht automatisch: `update.sh` zwischen zwei echten Tags und ein Neustart des Servers (Checkliste in Betrieb.md).

## Manuelle Checkliste Push (Pflicht vor dem ersten echten Verein)

Voraussetzung: HTTPS-Instanz mit gesetzten VAPID-Schlüsseln (`.env`), Dummy-Verein, ein Elternkonto mit Kind im Team, ein Trainerkonto.

Je Gerät: **Android Chrome**, **iPhone Safari als installierte App** (Teilen, Zum Home-Bildschirm; im normalen Tab muss die Anleitung statt des Knopfs erscheinen), **Desktop Firefox**.

1. Als Elternteil anmelden, unter Termine „Push auf diesem Gerät einschalten“, Berechtigung erlauben. Gerät erscheint unter „Geräte mit Push“.
2. Als Trainer (anderes Gerät) einen Termin anlegen. Push kommt innerhalb von ca. 15 Sekunden an. Text: Art, Team, Zeit, Ort, **kein Kindername**.
3. Termin ändern, dann absagen: je ein Push; ein noch nicht zugestellter älterer Push zum selben Termin wird ersetzt.
4. Klick auf den Push öffnet den Termin im richtigen Verein (bei Konto mit zwei Vereinen prüfen). Ist die App schon offen, wird das Fenster wiederverwendet.
5. Push-Schalter „generell“ aus: kein Push mehr, E-Mail kommt weiter. Mail aus und Push an: nur Push.
6. Abmelden: Gerät verschwindet serverseitig (als anderes Konto auf demselben Handy anmelden, Push einschalten: Termine des ersten Kontos kommen dort nicht an). Ohne Netz abmelden und später wieder verbinden: Abo wird aufgeräumt.
7. Teamwechsel eines Kindes genehmigen: Push „Teamwechsel, Details in der App“, ohne Namen.

## Manuelle Checkliste Kalender-Abo (vor dem ersten echten Verein)

Braucht eine öffentlich erreichbare Test-Instanz mit `https://`.

1. Als Admin unter Einstellungen das Kalender-Abo freigeben. Als Elternteil unter „Mein Konto“ „Link erzeugen“.
2. **Google Kalender** (Web): „Weitere Kalender“, „Per URL“, Link einfügen. Termine erscheinen (kann einige Minuten dauern), Titel „Training U11 A“, keine Kindernamen.
3. **iPhone**: „In Kalender-App öffnen“ antippen, Abo bestätigen. **Outlook** (Web): „Kalender hinzufügen“, „Aus dem Internet abonnieren“.
4. Termin absagen: erscheint nach der nächsten Aktualisierung als abgesagt bzw. verschwindet (Google kann bis zu einem Tag brauchen).
5. „Neuen Link erzeugen“: das alte Abo liefert keine neuen Termine mehr. „Abo beenden“ ebenso.
