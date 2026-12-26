# OpenHockey

Freie Vereinssoftware für Hockey: Teamorganisation, später Leistungsdaten, Verwaltung und Spielberichte in einem System. Gedacht als offene, selbst hostbare Lösung für Vereine jeder Größe, damit sie nicht mehrere getrennte Programme brauchen.

**Status:** Alpha, Version 0.10.1 (siehe [CHANGELOG](CHANGELOG.md)). V1 (Teamorganisation: Termine, Zusagen, Helferdienste, Fahrgemeinschaften, Benachrichtigungen, Elternkonten, Teamwechsel, Push/PWA) und der Vereinsbetrieb für einen Pilotverein (Stammdaten, CSV-Import, Saisonwechsel, Datenschutz-Funktionen, Erinnerungen, Kalender-Abo, Spielerkonten ab 14, Ersteinrichtung im Browser, Sicherung und Update, siehe [Betrieb](docs/Betrieb.md)), die neue Oberfläche nach [DESIGN.md](DESIGN.md), die Rollen- und Personenverwaltung für große Vereine, Kader und Profile (Position, Rückennummer, Kontakte, Hallen und Eiszeiten), Gruppen mit Ämtern und abschaltbare Bereiche, Mitteilungen mit Abstimmungen, Dienste für Gruppen und eine Suche, Training (Übungen, Pläne, Anwesenheit, Bericht), Teams und Kader (Abteilungen, Teilgruppen, Stammteam, Zweitteam und Gast, Nominierung, Trainerstab mit Zeitraum), Spiele und Statistik (Wettbewerbe, Aufstellung, Live-Erfassung an der Bande, Spielbericht, Statistik nach den im Eishockey üblichen Werten, Spielplan per CSV), Leistungstests (Testkatalog, Testtage mit Erfassen am Handy und CSV, Verlauf im Profil, Teamvergleich, eigene Richtwerte je Altersklasse, Testpakete aus einer Datei, Soll-Ist je Team), Maßnahmen über mehrere Teams, Kaderplanung, Englisch als zweite Sprache für die ganze App, Fragebögen sowie abschaltbar (Standard aus) Wellness, Belastung, Fitnessdaten aus Dateien, Körper- und Vitalwerte, Gesundheit und Video sind umgesetzt und laufen mit einem Dummy-Verein. Vor dem Einsatz bei einem echten Verein stehen die rechtliche Prüfung und die Checkliste in der Betriebsanleitung.

## Konzept

- [Design-Dokument V1](docs/V1-Design-Dokument.md)
- [Architektur-Konzept V1](docs/V1-Architektur-Konzept.md)
- [Fahrplan](docs/Roadmap.md) mit Milestones auf GitHub
- Umsetzungspläne: [M0](docs/M0-Plan.md), [M1](docs/M1-Plan.md), [M2](docs/M2-Plan.md), [M3](docs/M3-Plan.md), [M4](docs/M4-Plan.md), [M5](docs/M5-Plan.md), [M6](docs/M6-Plan.md), [M7](docs/M7-Plan.md), [M8](docs/M8-Plan.md), [M9](docs/M9-Plan.md), [M10](docs/M10-Plan.md), [M11](docs/M11-Plan.md), [M12](docs/M12-Plan.md), [M13](docs/M13-Plan.md), [M14](docs/M14-Plan.md), [M15](docs/M15-Plan.md), [M16](docs/M16-Plan.md), [M21](docs/M21-Plan.md), [M22](docs/M22-Plan.md), [Mehrsprachigkeit](docs/Mehrsprachigkeit-Plan.md), [Plan bis 0.9.0](docs/v0.9.0-Plan.md), [QA-Fixes](docs/QA-Fixes-Plan.md)
- [E2E-Tests](docs/E2E-Tests.md)

Stack: Next.js (PWA), NestJS, PostgreSQL, Drizzle, Docker Compose, REST mit OpenAPI.

## Lizenz

[GNU AGPL-3.0](LICENSE). Wer OpenHockey als Dienst anbietet, muss den Quellcode samt Änderungen ebenfalls offenlegen. Die Fußzeile der App verlinkt den Quellcode; wer eine geänderte Fassung betreibt, trägt unter `SOURCE_URL` sein eigenes Repo ein (siehe [Betrieb](docs/Betrieb.md)). Die Lizenzen der mitgelieferten Bibliotheken liegen in den Docker-Images unter `/app/THIRD_PARTY_LICENSES.txt`.

## Haftung

OpenHockey ist eine Alpha-Version und wird ohne Gewähr bereitgestellt. Der Betrieb erfolgt in eigener Verantwortung des Vereins; der Verein ist für den Datenschutz verantwortlich. Es gelten die Haftungsregeln der AGPL-3.0 und des Gesetzes. Die Datenschutzunterlagen in [docs/datenschutz](docs/datenschutz/) sind Vorlagen, keine Rechtsberatung.

## Mitmachen

Siehe [CONTRIBUTING.md](CONTRIBUTING.md). Es gilt der [Verhaltenskodex](CODE_OF_CONDUCT.md). Sicherheitslücken bitte nach [SECURITY.md](SECURITY.md) melden.

## Unterstützen

OpenHockey wird in der Freizeit entwickelt. Wenn es euch hilft, freue ich mich über eine Spende über [GitHub Sponsors](https://github.com/sponsors/reingeklickt). Spenden sind freiwillig und mit keinem Anspruch auf Funktionen, Support oder sonstige Gegenleistungen verbunden. OpenHockey ist kein gemeinnütziger Verein, eine Zuwendungsbestätigung (Spendenquittung) ist deshalb nicht möglich.

## Entwickeln

Voraussetzungen: Node 22, pnpm, PostgreSQL 16 (oder Docker).

```bash
pnpm install
export DATABASE_URL=postgres://oh:oh@localhost:5432/openhockey
pnpm --filter @openhockey/db migrate
pnpm --filter @openhockey/db seed     # Dummy-Verein, Passwort aller Nutzer: dummy-passwort
pnpm --filter @openhockey/db seed:testverein   # optional: großer Testverein (siehe unten)
APP_SECRET=mindestens-16-zeichen pnpm --filter @openhockey/api dev   # Mails erscheinen im Log
pnpm --filter @openhockey/web dev
psql -U oh -h localhost openhockey -c 'create database openhockey_test'   # einmalig, für pnpm test
pnpm test
```

`pnpm test` nutzt für die Paket-Tests die Datenbank aus `TEST_DATABASE_URL` (Standard `postgres://oh:oh@localhost:5432/openhockey_test`), die es vorher geben muss.

Außerhalb der Produktion (`NODE_ENV` nicht `production`, z. B. bei `pnpm --filter @openhockey/api dev`) zeigt die API ihre OpenAPI-Doku unter `http://localhost:3001/api/docs`. In Produktion ist sie aus, außer mit `ENABLE_API_DOCS=1`; im Compose-Betrieb bleibt sie aus. Oberflächentests und Compose-Smoke-Test: [docs/E2E-Tests.md](docs/E2E-Tests.md).

### Test-Zugangsdaten (nur Entwicklung)

Der Seed legt den erfundenen Verein „EC Dummy Eisbären“ (Teams U11 A und U13 A) mit diesen Konten an. **Das sind reine Testdaten. Sie gelten nur für Entwicklung, Tests und lokales Ausprobieren, niemals für einen echten Verein.** Passwort bei allen Konten: `dummy-passwort`.

| E-Mail | Rolle |
| --- | --- |
| `admin@dummy.test` | Admin des Dummy-Vereins |
| `kader@dummy.test` | Kaderverantwortliche (entscheidet über Teamwechsel) |
| `trainer@dummy.test` | Cheftrainer U11 A |
| `manager@dummy.test` | Teammanagerin U11 A |
| `eltern@dummy.test` | Eltern von Anna (U11 A) und Paul (U13 A) |
| `eltern1@dummy.test` bis `eltern9@dummy.test` | Eltern je eines Kindes in U11 A |
| `admin@fremd.test` | Admin eines zweiten Vereins (nur für Tests der Mandantentrennung) |

### Vereinsdaten pflegen (M4)

Admins und Kaderverantwortliche pflegen Saisons, Teams und Spieler unter **Stammdaten**, dort gibt es auch den CSV-Import (Pflichtspalten `vorname;nachname;geburtsdatum`, optional `team`, `eltern_email_1`, `eltern_email_2`, `eltern_name_1`, `eltern_name_2`; aus Excel als „CSV UTF-8“). Zum Saisonende übernimmt der **Saisonwechsel** die Kader in die nächste Saison. Auskunft, Löschantrag und Einwilligung finden Eltern unter **Mein Konto** → „Meine Daten“.

### Erinnerungen und Helferdienste (M5)

Die API erinnert selbst, ohne zusätzlichen Dienst: Eltern und Spieler an eine fehlende Zu- oder Absage (Standard 48 Stunden vorher), Eingetragene an ihren Helferdienst (24 Stunden) und den Trainerstab an offene Dienste (72 Stunden; ohne Trainerstab die Admins). Admins ändern die Vorlaufzeiten unter **Einstellungen** (0 = aus). Erinnerungen gehen nur zwischen 8 und 21 Uhr Vereinszeit raus, nie später als 2 Stunden vor Beginn, und je Termin nur einmal (erneut nur, wenn der Termin auf einen anderen Tag oder um mindestens 2 Stunden verschoben wird). Jede Person kann sie unter **Mein Konto** → Benachrichtigungen abschalten. Am Termin kann der Trainerstab zusätzlich von Hand **Familien erinnern**, die noch nicht geantwortet haben (einmal in 12 Stunden je Termin); danach steht dort, wann erinnert wurde und ab wann es wieder geht. Wer einen Dienst nicht schafft, kann ihn **abgeben**; andere Eltern **übernehmen** ihn mit einem Klick. Wird ein Dienst oder eine Fahrgemeinschaft gestrichen oder trägt jemand anderes eine Person oder ein Kind aus, bekommen die Betroffenen eine Nachricht.

### Kalender-Abo (M6)

Jede Person kann unter **Mein Konto** einen geheimen Link für Google, Apple oder Outlook erzeugen. Der Kalender zeigt die Termine ihrer Teams (30 Tage zurück bis 12 Monate voraus) mit Ort, Notiz und Link zur Terminseite, ohne Kindernamen oder Zusagen. Die Rechte prüft die API bei jedem Abruf neu. Das Abo ist **standardmäßig aus**: Admins schalten es unter **Einstellungen → Bereiche** frei, sinnvollerweise erst nach der Datenschutzprüfung des Vereins. Abschalten stoppt alle Abrufe sofort, die Links bleiben bestehen. Links ohne Abruf seit 180 Tagen werden gelöscht.

### Spielerkonten ab 14 (M7)

Jugendliche ab 14 können ein eigenes Konto bekommen: In den Stammdaten beim Spieler „Spielerkonto einladen“ (nur Admin, mit der eigenen E-Mail des Spielers, nicht der der Eltern). Sie sagen dann selbst zu und tragen sich für Dienste und Fahrten ein. Bis zur Altersgrenze (Standard 16, unter Einstellungen zwischen 14 und 18 einstellbar) sagen auch die Eltern weiter zu. Ab dem Geburtstag sehen und antworten Eltern nur noch, wenn der Spieler es unter „Mein Konto“ → „Eltern-Zugriff“ erlaubt; ihre eigene Einwilligung (z. B. Wellness, Gesundheit, Video) können sie bis zum 18. Geburtstag weiter widerrufen. Zustimmen geht schon vorher. 30 Tage vor dem Stichtag bekommen die Eltern eines Spielers ohne eigenes Konto eine Mail, und die Stammdaten zeigen einen Filter dafür. „Konto trennen“ (z. B. falsche E-Mail) setzt die Zustimmungen zurück.

### Oberfläche und Vereinsfarbe (M9)

Gestaltung nach [DESIGN.md](DESIGN.md): Seitenleiste am Rechner mit nur den Bereichen, die die Rolle braucht (Eltern und Spieler: Termine, Kalender, Mitteilungen, Team; Trainerstab dazu Training, Spiele, Leistung und die Sammelseite „Verein“; oben die Suche, unten der eigene Name mit „Mein Konto“), Menü und Tab-Leiste mit höchstens vier Einträgen am Handy, heller und dunkler Modus nach Systemeinstellung oder nach eigener Wahl unter **Mein Konto → Darstellung** (dort auch hoher Kontrast). Admins setzen unter **Verein > Einstellungen** die Vereinsfarbe; die Lesbarkeit von Text und Schrift auf der Farbe wird automatisch sichergestellt. Auf den geöffneten Seiten **Termine** (seit v0.9.1) und Termin (seit v0.9.2) gehen Zu- und Absagen auch ohne Netz: Die Antwort bleibt auf dem Gerät und wird gesendet, sobald wieder Netz da ist; gibt es inzwischen eine neuere, gilt die neuere. Auf der Terminseite lädt „In meinen Kalender“ den Termin als Kalenderdatei (`GET /events/:id/ics`). Bausteine liegen in `apps/web/lib/ui`, der Rahmen und die eine Navigationsliste in `apps/web/lib/shell`.

Dazu kommen eigene Ansichten: **Heute** für alle, die Termine planen oder den Kader verwalten (z. B. Cheftrainer, Teammanager, Admins; was heute ansteht mit „x von y dabei“, unter „Braucht dich“ offene Antworten, freie Dienste und wer nicht verfügbar ist, dazu die nächsten Termine und die Teams), **Kalender** für alle (Monat als Liste oder Raster, Teamfilter), **Team** mit Kader und Kontakten und das **Spielerprofil**. Geburtsdatum, Eltern und Spielerkonto sehen im Profil nur Admins und Kaderverantwortliche. Eltern, Spieler und Betreuer starten auf **Termine**; Eltern haben den Kalender als Tab.

### Kader, Kontakte und Hallen (M10)

Im **Spielerprofil** stehen Position, Schusshand bzw. Fanghand und die Rückennummer je Team (0 bis 99, eindeutig im Team), dazu „ehemalig seit“, die Historie und Leihen an andere Vereine. Größe, Sitzhöhe und Gewicht gibt es nur, wenn der Admin sie unter **Einstellungen** → „Spielerprofile“ einschaltet; dort legt der Verein auch fest, welche Angaben Eltern und Spieler selbst pflegen. Unter „Ehemalige“ lässt sich eine Frist setzen, nach der ehemalige Spieler in den **Stammdaten** als „Löschung fällig“ erscheinen; anonymisiert wird nur von Hand.

Unter **Mein Konto** → Kontaktdaten trägt jede Person ihre Telefonnummer ein und gibt Telefon und E-Mail einzeln frei (Standard: nichts). Die Seite **Kontakte** zeigt je Team den Trainerstab und nur die Familien, die etwas freigegeben haben. Die Funktion im Trainerstab (z. B. Torwarttrainer) pflegen Admins unter **Stammdaten**. Lizenzen mit Ablaufdatum trägt die Person selbst unter Kontaktdaten ein; Admins sehen sie in den Stammdaten beim Trainerstab, sonst sieht sie niemand. Kaderverantwortliche können beides nicht pflegen und sehen keine Lizenzen (dafür braucht es das Recht „Teams und Trainerstab pflegen“, das ein Admin auch über eine Gruppe geben kann).

Unter **Einstellungen** → „Hallen und Eisflächen“ pflegen Admins die Hallen und teilen mit „Eiszeiten“ feste wöchentliche Blöcke den Teams zu. Termine wählen eine Halle; ist sie schon belegt oder liegt der Termin außerhalb der eigenen Eiszeiten, kommt eine Warnung, anlegen geht trotzdem. Der Kalender filtert nach Halle.

### Bereiche, Gruppen und „Wer ist wer“ (M11)

Unter **Einstellungen → Bereiche** schalten Admins Teile von OpenHockey für ihren Verein an oder aus (Kontaktliste, Hallen und Eiszeiten, Kalender-Abo, Gruppen und Organigramm, Mitteilungen und Abstimmungen, Training, Spiele und Statistik, Leistungstests, Körper- und Vitalwerte, Fragebögen, Wellness, Belastung, Fitnessdaten, Gesundheit, Video, Maßnahmen). Ausschalten löscht nichts: Seiten und Menüpunkte verschwinden, die API antwortet dort mit 404, nach dem Einschalten ist alles wieder da.

Unter **Gruppen** legen Admins Ämter und Gruppen an, zum Beispiel Vorstand, Jugendleitung, Sportliche Leitung, Kampfgericht oder Elternrat (Vorlagen bringen Funktionen und passende Rechte mit). Eine Gruppe gilt für den ganzen Verein, für eine **Abteilung** (dann in allen Teams der Abteilung) oder für ein Team, Mitglieder haben Amtszeiten (ab, bis). Rechte kommen nur aus einer festen Liste; Rollen vergeben, Daten löschen und Einstellungen bleiben bei den Admins. Neue Personen bekommen ihre Gruppe gleich mit der Einladung. **Wer ist wer** zeigt Gruppen und Trainerstab; Telefon und E-Mail nur, wenn die Person sie dafür unter Mein Konto freigibt.

Im Trainerstab eines Teams gibt es die Funktionen Cheftrainer, Co-Trainer, Teammanager und **Betreuer** (sieht Termine, Zusagen, Ausfälle und Kontakte, übernimmt Dienste und Fahrten, bestätigt die Anwesenheit, erfasst Spiele live und sieht die Statistik mit Namen, plant keine Termine). Admins nehmen Personen mit Beginn und optionalem Ende in den Trainerstab auf; ein künftiger Beginn ist „geplant“ und gibt erst ab dann Rechte. Herausnehmen beendet den Eintrag, er bleibt unter „Früher im Trainerstab“ sichtbar. Eine Person kann in mehreren Teams verschiedene Funktionen haben und zugleich Elternteil oder im Vorstand sein; die Rechte addieren sich, jede gilt in ihrem Bereich.

### Mitteilungen, Abstimmungen und Suche (M12)

Unter **Mitteilungen** schreibt der Trainerstab (Cheftrainer, Co-Trainer, Teammanager) an seine Teams, Admins an Teams, Gruppen oder den ganzen Verein; andere bekommen das Recht „Mitteilungen und Abstimmungen senden“ über eine Gruppe (gilt es im ganzen Verein, auch an alle; dann höchstens eine Mitteilung an den ganzen Verein alle 10 Minuten). Betreuer und Kaderverantwortliche senden ohne dieses Gruppenrecht nicht. Empfänger bekommen eine E-Mail und, wenn eingeschaltet, eine Push-Meldung ohne den Text; wer eine Mitteilung sieht, prüft die App beim Öffnen. Ungelesene zeigt eine Zahl in der Navigation. Absender und Admins sehen „x von y geöffnet“ und auf Knopfdruck die Namen. Bearbeiten gibt es nicht; Zurückziehen (Absender oder Admin) löscht die Mitteilung samt Abstimmung sofort. Nach 12 Monaten löscht OpenHockey Mitteilungen automatisch.

An eine Mitteilung lässt sich eine **Abstimmung** hängen (eine oder mehrere Antworten, optional mit Frist). Bei Teams stimmen Eltern je Kind ab (Spieler mit eigenem Konto selbst), bei Gruppen und Verein jedes Konto einmal. Eine Abstimmung geht entweder an Teams oder an Gruppen und den Verein, nicht an beides. Das Ergebnis sieht man nach der eigenen Stimme oder nach der Frist. Bei offenen Abstimmungen sehen Absender und Admins, wer was gewählt hat, und eine Stimme lässt sich bis zur Frist ändern. **Anonyme** Abstimmungen speichern nur, wer teilgenommen hat, und je Antwort eine Zahl; die Stimme ist endgültig, das Ergebnis erscheint erst ab 3 Stimmen. 24 Stunden vor der Frist erinnert die App einmal alle, die noch nicht abgestimmt haben.

Helferdienste können einer **Gruppe** gehören (z. B. Kampfgericht oder Elternrat beim Turnier): Mitglieder sehen den Termin mit den Diensten ihrer Gruppe (ohne Zusagen und Fahrten) und bekommen den Hinweis auf offene Dienste; eintragen können sich nur sie und der Trainerstab. Die **Suche** findet Teams, Termine (ab 30 Tagen zurück), Spieler, Personen und Mitteilungen, aber nur, was die Person auch sonst sehen darf (höchstens 8 Treffer je Bereich).

### Training (M13)

Unter **Training** pflegt der Trainerstab einen **Übungskatalog** (Ablauf, Dauer, Schlagworte, eine Skizze als JPG, PNG oder WebP bis 5 MB; „nur für mich“ oder für alle Trainer im Verein) und plant Einheiten: Ein **Trainingsplan** hängt an einem Termin und gilt für das ganze Team, eine Teilgruppe oder einzelne Spieler; Vorlagen gibt es je Team oder für den ganzen Verein. Ist ein Plan „für Spieler sichtbar“, sehen Spieler und Eltern ihn ohne die Liste der anderen Spieler. Ab Beginn eines Termins bestätigt der Trainerstab (auch Betreuer) die **Anwesenheit**, vorbelegt aus Zusagen und Ausfallmeldungen; Gäste aus anderen Teams lassen sich ergänzen. Der **Bericht** je Team und Zeitraum zeigt Trainings, geplante Stunden und je Spieler anwesend, entschuldigt, unentschuldigt, nicht erfasst und Quote; „Drucken“ ergibt eine Druckansicht, auch als PDF. Namen in der Anwesenheit löscht OpenHockey nach 24 Monaten, die Zahlen am Termin bleiben. Wer außer dem Trainerstab planen, erfassen oder Berichte sehen darf, regeln die Gruppenrechte `training:plan`, `attendance:record` und `attendance:view`. `attendance:record` allein reicht zum Bestätigen am Termin, den Bericht sieht nur, wer `attendance:view` hat.

### Abteilungen, Teilgruppen und Nominieren (M14)

Unter **Stammdaten** → Teams fassen **Abteilungen** (z. B. Nachwuchs, Leistung) Teams zusammen; Teamauswahlen sind danach gruppiert. Im **Kader** legt der Trainerstab **Teilgruppen** an (z. B. Torhüter, Gruppe A); Termine und Mitteilungen lassen sich an eine Teilgruppe richten, Spieler und Eltern sehen dann nur, was ihr Kind betrifft. Unter Stammdaten hat jede Teamzugehörigkeit eine Art (**Stammteam**, **Zweitteam** oder **Gast**), eine Position im Team und die Wahl „alle Termine“ oder „nur nominierte Termine“; am Termin **nominiert** der Trainerstab weitere Spieler, die dann eingeladen sind.

### Spiele und Statistik (M15)

Unter **Spiele** legt der Trainerstab Wettbewerbe an (Liga, Pokal, Turnier, Freundschaftsspiel) und an einem Spiel-Termin das Spiel mit Gegner, Heim oder Auswärts und Ergebnis. Die **Aufstellung** mit Reihen und Torhütern ist aus den Zusagen und aus Teilgruppen wie „1. Reihe“ vorbelegt; aufstellen lässt sich nur, wer zum Termin eingeladen ist (Gäste aus anderen Teams also standardmäßig erst nach einer Nominierung). Einen **Spielplan** lädt hoch, wer Spiele pflegen und Termine anlegen darf, als CSV (Spalten `datum`, `uhrzeit`, `gegner`, optional `heim`, `halle`, `ende`, `wettbewerb`, `spielnummer`), mit Vorschau vor dem Anlegen; dieselbe Datei ein zweites Mal legt nichts doppelt an. Verbandsdaten anderer Anbieter folgen über einen austauschbaren Adapter, sobald ein Verein einen Zugang hat.

An der Bande erfasst der Trainerstab (auch Betreuer) das Spiel **live**: Tor mit Vorlagen, Schuss, geblockter Schuss, Bully, Strafe, Torhüterwechsel und eigene Zählwerte des Vereins, links das eigene Team, rechts der Gegner (nur als Rückennummer). Ohne Netz bleiben die Einträge auf dem Gerät und gehen beim nächsten Netz raus. Bis 24 Stunden nach Spielende nimmt die Live-Seite Nachgesendetes an, danach korrigiert der Trainerstab im **Spielbericht**. Die **Statistik** rechnet je Team und Wettbewerb nach den im Eishockey üblichen Werten (Feldspieler, Torhüter, Team). Je Team legt der Trainerstab fest, was erfasst und angezeigt wird und ob Spieler und Eltern in Statistik, Spielbericht und Ereignissen alle Namen sehen oder nur das eigene Kind (Standard). Im **Spielerprofil** stehen die Werte des Spielers für alle, die das Profil sehen dürfen. Im **Wertekatalog** (unter Statistik) legen Admins eigene Werte an, benennen um oder blenden aus; die Standardwerte lassen sich nicht umdefinieren.

Rechte: `game:manage` (Spiele, Wettbewerbe, Aufstellung, Einstellungen der Statistik; für den CSV-Spielplan zusätzlich Termine anlegen), `game:record` (erfassen und korrigieren, auch Betreuer), `stats:view` (Statistik und Spielbericht mit allen Namen) und `metric:manage` (Wertekatalog, Admins), alle über Gruppen vergebbar. Der Bereich „Spiele und Statistik“ lässt sich unter **Einstellungen → Bereiche** abschalten (Standard an).

### Leistungstests (M16, seit 0.8.0)

Unter **Tests** steht der Testkatalog des Vereins: typische Eishockey-Tests (Eis, Athletik, Ausdauer) als Vorlage, dazu eigene Tests mit Einheit, Versuchen, Zählregel („bester Versuch“, „Mittel“ …) und sinnvollem Wertebereich gegen Tippfehler. Der Trainerstab legt je Team **Testtage** an und erfasst die Versuche am Handy, ein Spieler nach dem anderen; ohne Netz bleiben die Werte auf dem Gerät und gehen beim nächsten Netz raus. Ändert ein zweites Gerät denselben Versuch, gewinnt keiner still: der ältere Stand wird abgelehnt und angezeigt. Alternativ eine **CSV-Vorlage** herunterladen, ausfüllen und mit Vorschau hochladen (vorhandene Werte nur mit Haken „überschreiben“). Abgeschlossene Testtage nehmen keine Eingaben mehr an, bis sie wieder geöffnet werden. Größe, Gewicht und seit v0.9.1 Sitzhöhe stehen im Spielerprofil als Verlauf mit Datum (nur mit Vereinsschalter), der BMI als Anzeige erst ab 18. **Testsets** je Altersklasse (seit v0.9.1, fünf änderbare Vorschläge) wählen beim neuen Testtag die passenden Tests vor. Tests und Testsets lassen sich als Vorgabe des Verbands kennzeichnen; ganze Pakete mit Tests, Testsets und Richtwerten liest der Verein aus einer Datei ein ([docs/Testpakete.md](docs/Testpakete.md)).

Seit v0.9.0 enthält die Vorlage die **Grundtests Nachwuchs**: Standweitsprung (3 Versuche, bester zählt), Klimmzüge, Liegestütze im Takt von 50 pro Minute, Unterarmstütz in Sekunden, Pendellauf über 300 m neben dem Eis und auf dem Eis (6 × 25 m hin und zurück, zwei Läufe mit 5 Minuten Pause, das Mittel zählt; das Profil zeigt dazu die mittlere Geschwindigkeit in m/s) und Technikbewertungen von 1 bis 5 mit zwei Versuchen (U13: Übergang vorwärts und rückwärts, Gleichgewicht und Kanten, Scheibenführung und Täuschen; ab U15 ein Parcours für Feldspieler und einer für Torhüter). Bewertung: 1 = Elemente nicht ausführbar, 2 = nur teilweise und fehlerhaft, 3 = ausgeführt mit einzelnen Fehlern, 4 = flüssig und fehlerfrei, 5 = flüssig, fehlerfrei und schnell. Normwerte bringt OpenHockey nicht mit, Richtwerte trägt der Verein selbst ein.

Im **Spielerprofil** zeigt der Abschnitt „Leistungstests“ je Test den letzten gezählten Wert, die Veränderung zum vorherigen Testtag und den Verlauf als Diagramm mit Tabelle. Der **Teamvergleich** (`/tests/vergleich`) zeigt den letzten Wert je Spieler und Test oder die Veränderung zwischen zwei Testtagen, mit Teammittel und Spannweite. Spieler und Eltern sehen standardmäßig nur eigene Werte; der Trainerstab kann je Team freigeben, dass sie die Testergebnisse des ganzen Teams sehen (Körpermaße anderer nie). **Richtwerte** trägt der Verein je Test und Altersspanne selbst ein (keine mitgelieferten Normwerte), seit v0.9.1 mit Ziel- und Mindestwert, auf Wunsch getrennt nach Feldspieler, Torhüter oder Bereich; das Alter zählt nach Jahrgang oder am Testtag. Profil und Teamvergleich zeigen dann, was erreicht ist, bei anderen Spielern ohne dieses Urteil. **Soll-Ist** wertet das für ein ganzes Team aus. Plan und Einzelheiten: [M21](docs/M21-Plan.md). API: `GET /players/:id/tests`, `GET /teams/:id/tests?from=&to=&metric=`, `GET|PUT /teams/:id/test-settings`, `PUT /tests/catalog/:key/targets`, `GET /tests/catalog/:key/distribution`, `PUT /tests/settings`, `GET /teams/:id/tests/target-export`, `GET|POST /tests/programs`, `PUT|DELETE /tests/programs/:id`, `POST /tests/packages`.

Rechte: `test:manage` (Testtage anlegen, ändern, abschließen, Schalter je Team), `test:record` (Ergebnisse erfassen, CSV, auch Betreuer) und `test:view` (alle Ergebnisse sehen, auch Kaderverantwortliche), alle über Gruppen vergebbar; Testkatalog und Richtwerte pflegt, wer `metric:manage` hat. Der Bereich „Leistungstests“ lässt sich unter **Einstellungen → Bereiche** abschalten (Standard an).

### Fragebögen (v0.9.0)

Unter **Fragebögen** legt der Trainerstab Fragebögen für ein Team oder eine Teilgruppe an: Fragen als Skala (mit Beschriftung der Enden), Zahl, Auswahl, Ja/Nein oder Freitext, einmalig, täglich, wöchentlich oder nach Training und Spiel (gefragt ist dann, wer zugesagt hat oder als anwesend bestätigt ist; abgesagte Termine zählen nicht). Jeder Durchgang ist eine festgelegte Zeit offen; zum Öffnen kommt eine Benachrichtigung, zur Hälfte der Zeit einmal eine Erinnerung an alle ohne Antwort. Spieler mit eigenem Konto antworten selbst, Eltern stellvertretend wie bei Zusagen, jeweils einmal. **Anonyme** Fragebögen speichern nur, wer geantwortet hat, die Antworten ohne Bezug; ihr Ergebnis erscheint erst ab 3 Antworten. Das Ergebnis zeigt je Frage Mittel und Verteilung, bei nicht anonymen auch die Einzelantworten mit Namen (nur Trainerstab); auf Wunsch sieht das Team nach der eigenen Antwort die Zusammenfassung. Fragen mit Messwert schreiben die Antwort als Messwert in den Wertekatalog (Grundlage für Wellness und Belastung). Antworten werden 12 Monate nach Schluss des Durchgangs gelöscht.

Rechte: `survey:manage` (anlegen, archivieren, löschen, auswerten) und `survey:view` (nur auswerten), beide beim Trainerstab und über Gruppen vergebbar. API: `GET /teams/:id/surveys`, `POST /surveys`, `GET|PATCH|DELETE /surveys/:id`, `GET /me/surveys`, `GET /survey-rounds/:id`, `POST /survey-rounds/:id/answers`, `GET /survey-rounds/:id/results`. Der Bereich „Fragebögen“ lässt sich unter **Einstellungen → Bereiche** abschalten (Standard an).

### Wellness (v0.9.0)

Der Bereich **Wellness** (Standard aus, braucht Fragebögen) bringt einen täglichen Check-in mit sechs kurzen Fragen: Schlafqualität, Schlafdauer, Frische, Muskelkater, Stress und Stimmung (Skala 1–5, 5 ist jeweils der gute Zustand). Jede Antwort ist ein Messwert im Wertekatalog (Kategorie Wellness, Schlüssel `wellness_*`, Präfixe `wellness_` und `load_` sind für Vorlagen reserviert); der Verein kann Werte ausblenden. Der Trainerstab richtet den Check-in unter **Fragebögen** je Team ein (Uhrzeit, 12 Stunden offen). Das sind Gesundheitsdaten: Gefragt wird nur, wer eingewilligt hat (unter **Mein Konto → Wellness und Belastung**). Volljährige willigen selbst ein, für Minderjährige ein Elternteil, und nur wenn der Admin unter **Einstellungen → Wellness und Belastung** „auch für Minderjährige“ eingeschaltet hat; Jugendliche mit eigenem Konto stimmen zusätzlich selbst zu. Der Widerruf löscht alle Wellness-Werte sofort, sonst nach 12 Monaten. Lesen dürfen die betroffene Person, ihre Eltern und im Team nur, wer `wellness:view` hat (Standard Cheftrainer und Co-Trainer, über Gruppen nur ausdrücklich); Admins ohne Teambezug sehen nichts. Vor dem Einschalten bei einem echten Verein: volle DSFA und rechtliche Prüfung (siehe [docs/datenschutz](docs/datenschutz/)). Unter **Mein Konto → Wellness und Belastung** sehen Spieler und Eltern ihren eigenen Verlauf (4 oder 12 Wochen, Diagramm mit Tabelle). Die **Tagesübersicht** des Teams (nur `wellness:view`) zeigt, wer geantwortet hat, und markiert nur Werte, die deutlich vom eigenen Mittel der letzten 28 Tage abweichen (ab 5 Werten; keine festen Grenzwerte, keine Rangliste). API: `GET /players/:id/wellness?weeks=4|12`, `GET /teams/:id/wellness/day?date=`, `GET|POST /teams/:id/wellness`, `GET|PUT /club/wellness-settings`, `GET /me/wellness-consents`, `PUT|DELETE /me/wellness-consents/:playerId/wellness`.

### Belastung (v0.9.0)

Der Bereich **Belastung** (Standard aus, braucht Fragebögen) fragt nach jedem Training und Spiel kurz ab, wie anstrengend es war (0–10) und wie lange man dabei war (Minuten, aus der Termindauer vorbelegt). Der Server rechnet daraus die Belastung der Einheit (Anstrengung × Minuten) und speichert alle drei als Messwerte (Kategorie Belastung, Schlüssel `load_*`). Das Verhältnis der letzten 7 zu den letzten 28 Tagen (akut zu chronisch) wird beim Lesen gerechnet, Standard gleitend gewichtet, wahlweise einfacher Durchschnitt; ein Verhältnis gibt es erst ab 21 Tagen mit Werten. Die Bereiche (Standard unter 0,8 „weniger als sonst“, über 1,3 „mehr als sonst“, über 1,5 „deutlich mehr als sonst“) sind Hinweise zum Hinschauen, keine Diagnose; der Trainerstab stellt Methode und Grenzen je Team ein. Einwilligung, Minderjährigen-Schalter, Widerruf (löscht sofort) und Frist (12 Monate) wie bei Wellness, mit eigener Einwilligung. Lesen dürfen die betroffene Person, ihre Eltern und im Team nur, wer `load:view` hat (Standard Cheftrainer und Co-Trainer). API: `GET|POST /teams/:id/load/setup`, `PUT /teams/:id/load/settings`, `GET /teams/:id/load`, `GET /players/:id/load`, `PUT|DELETE /me/wellness-consents/:playerId/load`.

### Fitnessdaten (v0.9.0)

Der Bereich **Fitnessdaten** (Standard aus, braucht Wellness oder Belastung) übernimmt Werte von Uhr, Brustgurt oder App über austauschbare Adapter (`apps/api/src/adapters/fitness.ts`). Der erste Adapter ist der Datei-Import: eine CSV mit der Spalte `datum` (TT.MM.JJJJ oder JJJJ-MM-TT), optional `id`, und mindestens einer dieser Spalten: `minuten`, `anstrengung` (0–10), `belastung`, `ruhepuls`, `schlaf_stunden`. Fehlt die Belastung, wird sie aus Minuten × Anstrengung gerechnet; Spalten eines ausgeschalteten Bereichs werden abgelehnt. Erst kommt eine Vorschau, dann das Übernehmen; derselbe Tag (oder dieselbe `id`) wird nicht doppelt übernommen. Die Werte landen als Messwerte mit der Quelle `adapter:csv` und zählen in Verlauf, Tagesübersicht und Belastungswert mit. Übernehmen dürfen der Spieler selbst, ein Elternteil und Cheftrainer und Co-Trainer (`fitness:import`), immer nur mit der Einwilligung „Fitnessdaten aus Dateien“ (eigene Einwilligung je Quelle, unter **Mein Konto → Wellness und Belastung**); der Widerruf löscht sofort alle Werte dieser Quelle. Anbieter mit Kontozugang folgen später (je Verein, eigene Prüfung). API: `GET /players/:id/fitness`, `POST /players/:id/fitness/csv/preview`, `POST /players/:id/fitness/csv/import`, `PUT|DELETE /me/wellness-consents/:playerId/fitness%3Acsv`.

### Gesundheit (v0.9.0)

Der Bereich **Gesundheit** (Standard aus, vor dem Einsatz rechtlich prüfen lassen: [Prüfliste](docs/datenschutz/Pruefliste-Gesundheit.md)) hält Verletzungen, Erkrankungen und Behandlungen fest und zeigt die Spielfähigkeit (spielfähig, eingeschränkt, nicht spielfähig, optional „bis“). Die Rechte sind strikt getrennt: Details nur mit „Verletzungen und Behandlungen erfassen und lesen“ (`health:record`), das keine Standardrolle hat, auch der Admin nicht; der Admin vergibt es über eine Gruppe im Team (z. B. „Physio“, zusammen mit „Team sehen“). Cheftrainer, Co-Trainer und Teammanager sehen unter **Gesundheit** nur die Spielfähigkeit. Einträge und die Spielfähigkeit gibt es nur mit Einwilligung (unter **Mein Konto → Gesundheit**, für Minderjährige ein Elternteil); sie gilt auch als Entbindung von der Schweigepflicht gegenüber der Physio. Ohne Einwilligung bleibt die Ausfallmeldung „nicht verfügbar bis“ ohne Grund. Jeder Lesezugriff anderer steht im Protokoll, das Spieler und Eltern dort sehen. Widerruf löscht alle Einträge und die Spielfähigkeit sofort, abgeschlossene Einträge fallen 12 Monate nach dem Abschluss weg, ohne gültige Einwilligung nach 12 Monaten auch offene. API: `GET /teams/:id/health`, `GET /players/:id/health`, `PUT /players/:id/health/status`, `POST /players/:id/health/records`, `PATCH|DELETE /health/records/:id`, `POST /health/records/:id/treatments`, `GET /me/health`, `PUT|DELETE /me/health-consents/:playerId`.

### Video (v0.9.0)

Der Bereich **Video** (Standard aus, braucht Spiele; vor dem Einsatz rechtlich prüfen lassen: [Prüfliste](docs/datenschutz/Pruefliste-Video.md)) nimmt Spielvideos auf den eigenen Server. Cheftrainer und Co-Trainer laden unter **Video** ein Video hoch (fortsetzbar, bis 16 GB, Obergrenze je Verein Standard 50 GB), der Dienst `video-worker` wandelt es mit FFmpeg in Streaming-Stücke (720p und 360p) um. Danach setzen sie mit Knöpfen Markierungen (Vorlage: Tor, Schuss, Bully, Strafe, Überzahl, eigene Knöpfe möglich), übernehmen auf Wunsch die Ereignisse des verknüpften Spiels, schneiden Ausschnitte, stellen Wiedergabelisten zusammen und geben Ausschnitte oder Listen an einen Spieler, das ganze Team oder eine Gruppe dieses Teams frei; an Ausschnitten kann man kommentieren. Teammanager sehen die Team-Videos, Spieler und Eltern nur Freigegebenes. Spieler markieren und persönlich teilen geht nur mit Einwilligung (unter **Mein Konto → Video**, für Minderjährige ein Elternteil); der Widerruf entfernt die Markierungen sofort. Wiedergabe nur über signierte Links (4 Stunden), ein Ausschnitt liefert nur seinen Zeitraum. Für ein Team mit Spielern unter 14 Jahren lässt sich ein Video erst anlegen, wenn für alle diese Spieler die Einwilligung vorliegt. Videos fallen nach der Frist des Vereins weg (Standard 6 Monate, höchstens 12, unter **Video → Einstellungen**). Betrieb: Profil `video` und Volume `videodata`, siehe [docs/Betrieb.md](docs/Betrieb.md). Bibliotheken: tus (`@tus/server`, `@tus/file-store`, `tus-js-client`, MIT), hls.js (Apache-2.0), FFmpeg als Programm (LGPL). API: `GET|POST /teams/:id/videos`, `GET|PATCH|DELETE /videos/:id`, `POST /videos/:id/play`, `POST /videos/:id/markers`, `POST /videos/:id/markers/from-game`, `PATCH|DELETE /video-markers/:id`, `POST /video-markers/:id/clip`, `POST /videos/:id/clips`, `GET|DELETE /video-clips/:id`, `POST /video-clips/:id/comments`, `GET|POST /teams/:id/video-playlists`, `GET|PUT|DELETE /video-playlists/:id`, `POST|DELETE /video-shares`, `GET|PUT /video-settings`, `POST|PATCH /video-buttons`, `GET /me/videos`, `GET /me/video-consents`, `PUT|DELETE /me/video-consents/:playerId`; Upload per tus unter `/api/video-uploads`.

### Seit v0.9.1: Maßnahmen, Kaderplanung, Kaderliste als CSV, Video II, Körper- und Vitalwerte

- **Maßnahmen** (Bereich „Maßnahmen“, Standard an, #93): Lehrgänge, Turniere und Fahrten über mehrere Teams mit Zeitraum, Teilnehmern aus Kader und Trainerstab der gewählten Teams (plus Begleitung aus dem Verein), eigenen Terminen und einer Aufgabenliste mit Verantwortlichen, Fälligkeit und Status. Eltern sagen für ihr Kind zu oder ab. Anlegen und pflegen mit `measure:manage` (Admin, über Gruppen vergebbar); der Trainerstab der Teams und teilnehmende Personen lesen alles, Spieler und Eltern nur Rahmen, Termine und die eigene Antwort. Gelöscht 24 Monate nach dem Ende. API: `GET|POST /measures`, `GET|PATCH|DELETE /measures/:id`, `GET /measures/:id/candidates`, `PUT /measures/:id/participants`, `PATCH /measure-participants/:id`, `POST /measures/:id/events`, `PATCH|DELETE /measure-events/:id`, `POST /measures/:id/tasks`, `PATCH|DELETE /measure-tasks/:id`.
- **Kaderplanung** (#94): Der **Saisonwechsel** lässt sich als Entwurf speichern und über Wochen weiter planen (Teams, Aufrücken, Austritte, Trainerstab: wer nicht mitgeht und wer neu dazukommt). Beim Laden fällt heraus, was nicht mehr passt (z. B. ein Spieler, der das Team verlassen hat). Neue Personen im Trainerstab plant der Admin. API: `GET|PUT|DELETE /seasons/:id/rollover/plan`.
- **Kaderliste als CSV** (#95): Unter **Team** wählt man Team oder Abteilung und die Spalten; Geburtsdatum, E-Mail und Eltern nur mit `player:manage`, freigegebene Kontakte nur mit Kontaktrecht. Jeder Export steht im Protokoll. API: `GET /roster-export/options`, `GET /roster-export`.
- **Video II** (#54): Auf dem angehaltenen Bild zeichnen (Pfeil, Linie, gestrichelt, Kreis, Laufweg, Text), Zeitlupe bis 0,1×, Einzelbild vor und zurück (Umschalt+Pfeil) und zwei Videos nebeneinander unter **Video → Vergleichen**. Bibliotheken: Konva und react-konva (MIT). Videos können auch in einem S3-kompatiblen Speicher liegen (#172, siehe [Betrieb](docs/Betrieb.md)). API: `POST /videos/:id/drawings`, `DELETE /video-drawings/:id`.
- **Körper- und Vitalwerte** (Standard aus, braucht Leistungstests; vor dem Einsatz rechtlich prüfen lassen: [Prüfliste](docs/datenschutz/Pruefliste-Vitalwerte.md)): Körperfett, Muskelmasse, Ruhepuls, Blutdruck und höchster Puls im Spielerprofil, erst ab 14 Jahren und nur mit Einwilligung (unter **Mein Konto → Wellness und Belastung**, für Minderjährige ein Elternteil). Lesen und eintragen können der Spieler, seine Eltern und der Trainerstab des Teams mit `test:manage`; jeder Lesezugriff des Trainerstabs steht im Protokoll. Widerruf löscht alle Werte sofort, sonst fallen sie nach zwei Jahren weg. API: `GET|POST /players/:id/vitals`, `DELETE /players/:id/vitals/:measurementId`.

### Sprache (Deutsch und Englisch)

Jede Person wählt ihre Sprache unter **Mein Konto** bei „Sprache“; sie gilt auf allen Geräten. Vor der Anmeldung gilt die Wahl auf der Anmeldeseite oder die Sprache des Browsers. Seit v0.9.0 gibt es alle Seiten, Mails und Push-Meldungen in beiden Sprachen. Texte schreiben und neue Sprachen anlegen: [docs/Mehrsprachigkeit.md](docs/Mehrsprachigkeit.md).

### Rollen ändern und Personen entfernen

Admins ändern unter **Verwaltung** bei jeder Person mit „Rollen ändern“ die Vereinsrollen (Admin, Kaderverantwortlich), trennen ein Elternteil von einem Kind oder entfernen die Person aus dem Verein, etwa nach dem Austritt. Rollen gibt es direkt nur für Personen, die schon zum Verein gehören; alle anderen kommen per Einladung, die sie selbst bestätigen. Beim Entfernen enden Rollen, Trainerstab, Kinder und Spielerkonto in diesem Verein, künftige Dienste und Fahrten werden frei, das Konto selbst bleibt für andere Vereine bestehen. Gehört es danach zu keinem Verein mehr, wird es archiviert (die Startseite nennt das Datum) und nach 12 Monaten deaktiviert, also anonymisiert wie bei „Konto löschen“; wer vorher zurückkommt, beendet das Archiv (Fristen im [Löschkonzept](docs/datenschutz/Loeschkonzept.md)). Ein Verein behält immer mindestens eine Admin-Person. Den Trainerstab eines Teams pflegen Admins unter **Stammdaten**.

Was jede Rolle darf, steht an einer Stelle im Code (Rollenkatalog `ROLE_PERMISSIONS` in `packages/shared/src/permissions.ts`); Admins rufen daraus die Rechte-Übersicht ab (`GET /admin/permissions`). Für große Vereine kann die Personenliste gesucht, gefiltert und seitenweise geladen werden, Massenaktionen gelten für bis zu 200 Personen auf einmal (`GET /admin/users?q=&teamId=&role=&status=&cursor=&limit=`, `GET /admin/users/summary`, `POST /admin/users/bulk`). In der **Verwaltung** stehen dafür Suchfeld, Filter, Auswahl mit Sammelaktion und unter „Wer darf was“ die Rechte-Übersicht.

## Lokal ausprobieren mit Docker Compose

```bash
cp .env.example .env       # POSTGRES_PASSWORD, APP_SECRET (mind. 16 Zeichen) setzen
echo 'SMTP_URL=smtp://mailpit:1025' >> .env
docker compose --profile dev up --build    # Mails siehst du auf http://localhost:8025
```
OpenHockey startet leer, ohne Testverein und ohne Konten. Beim ersten Öffnen von `http://localhost:3000` (`127.0.0.1` geht auch) kommt die **Einrichtung**:

1. Einrichtungscode eingeben. Er steht im Protokoll der API: `docker compose logs api | grep Einrichtungscode`
2. **Testverein** wählen, die Datei [testdaten/testverein.json](testdaten/testverein.json) hochladen und ein Passwort für alle Testkonten festlegen. Oder gleich den **eigenen Verein** mit dir als erstem Admin anlegen.

`WEB_URL=http://localhost:3000` ist nur zum Ausprobieren erlaubt. Der Testverein heißt „EC Talsee Falken“, alle Namen, Orte und Gegner sind erfunden. Mehr dazu: [docs/Testverein-Datei.md](docs/Testverein-Datei.md).

Inhalt: Abteilungen Herren, Frauen und Nachwuchs mit zwölf Teams (Herren 1 und 2, Frauen 1 und 1b, Mädchen, U20, U17, U15, U13, U11, U9, Laufschule), rund 240 Spieler mit Positionen und Rückennummern, Zweitteams, Trainerstab je Team, Vorstand mit Ämtern, Jugendleitung als Abteilungsgruppe, Eltern für alle unter 16 (auch mit Geschwistern in zwei Teams), eigene Spielerkonten ab 16 (sonst könnte für sie niemand zusagen, weil Eltern nur bis 16 stellvertretend handeln), drei Hallen mit Eiszeiten, Trainings der nächsten drei Wochen, Ligaspiele an den nächsten drei Wochenenden mit Helferdiensten, ein U9-Turnier und erste Zusagen. Dazu der bisherige Saisonverlauf: sechs Wochen Trainings mit Anwesenheit, beendete Ligaspiele mit Aufstellung und Spielereignissen, zwei Testtage, Übungen und Trainingspläne, Mitteilungen mit Abstimmung, eine Umfrage und ein Trainingslager. In eine Installation mit Verein lädt ein Admin den Testverein unter Einstellungen → Testverein. Logins mit dem gewählten Passwort, alle `@testverein.test`: `admin@`, `vorsitz@`, `kader@` (Kaderverantwortliche), `jugend@` (Jugendleitung), `trainer@` (U15), `manager@` (Mannschaftsleitung U15), `eltern@` (zwei Kinder), `spieler@` (Herren 1), `spielerin@` (Frauen 1).

Unten auf jeder Seite steht die laufende Version, z. B. `OpenHockey v0.10.1 (1a9dd92)`. Den Commit in Klammern gibt es bei `pnpm dev` automatisch; mit Docker nur, wenn er beim Bauen mitgegeben wird: `GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose --profile dev up --build` (`scripts/update.sh` macht das selbst). Bei `pnpm dev` hängt `-dirty` an, wenn es ungesicherte Änderungen gibt; der Hash wird beim Start der API ermittelt und ist nach einem Commit ohne Neustart noch der alte.

## Betrieb mit Docker Compose

Für einen echten Verein: **[docs/Betrieb.md](docs/Betrieb.md)** (Installation mit TLS-Proxy, ersten Verein im Browser einrichten, Sicherung und Wiederherstellung, Update, Überwachung, Checkliste). Kurz: wie oben, aber `WEB_URL` muss eine `https://`-Adresse sein (sichere Cookies; davor gehört ein TLS-Proxy), und `SMTP_URL` zeigt auf einen echten Mailserver (Microsoft 365 ohne Passwort über Graph oder SMTP mit App-Token, siehe [Betrieb, Mail](docs/Betrieb.md#mail)); was der Server können muss, steht in [docs/Server-Anforderungen.md](docs/Server-Anforderungen.md); einen TLS-Proxy bringt OpenHockey als Zusatzdienst mit (`COMPOSE_PROFILES=tls`). Testdaten kommen nie von selbst dazu; den echten Verein legst du beim ersten Öffnen im Browser an. Vor dem ersten echten Verein gehört eine Datenschutzprüfung dazu, die Vorlagen liegen in [docs/datenschutz/](docs/datenschutz/README.md).

### Push-Meldungen und App installieren (optional, M3)

Neben der E-Mail gibt es Web Push aufs Handy; die Web-App ist als PWA installierbar (Android/Desktop: „Installieren“, iPhone: Safari, Teilen, „Zum Home-Bildschirm“, Push geht dort nur mit installierter App). Push ist ein Zusatz, die E-Mail bleibt der verlässliche Kanal.

```bash
pnpm --filter @openhockey/api vapid:generate   # gibt VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT aus
```

Die drei Werte in `.env` eintragen (`VAPID_SUBJECT` als `mailto:…` oder `https://…`). Ohne Schlüssel ist Push aus und die Oberfläche blendet den Bereich aus. Schlüssel gehören zur Instanz: ein Wechsel macht alle Geräte-Abos ungültig, Nutzer müssen Push dann neu einschalten. Erlaubt sind nur die Push-Dienste von Google, Mozilla, Apple und Microsoft; weitere Hosts über `PUSH_ENDPOINT_ALLOWLIST` (kommagetrennt, `*.` als Platzhalter).

Datenschutz: Die Meldungen sind verschlüsselt (RFC 8291), laufen aber über die Push-Dienste der Browserhersteller; dort liegen Metadaten (IP, Zeitpunkt, Geräte-Endpunkt). Das gehört in den Datenschutz-Check und in die Datenschutzhinweise vor dem ersten echten Verein. Sperrbildschirm-Texte enthalten keine Kindernamen.

### Kalender-Abo im Betrieb (M6)

Kalender-Apps holen `https://<WEB_URL>/api/calendar/<token>.ics` ohne Anmeldung ab, Google von eigenen Servern. Das geht nur mit einer öffentlich erreichbaren `https://`-Adresse (mit `http://localhost` klappt nur der Abruf vom selben Rechner). Der Token steht im Pfad: Wer vor OpenHockey einen Reverse-Proxy mit Zugriffslog betreibt, sollte den Pfad `/api/calendar/` dort maskieren oder das Log kurz aufbewahren. Je Link sind 60 Abrufe pro Stunde erlaubt.

## Anmeldung

Better Auth (E-Mail und Passwort, mind. 10 Zeichen, Passwort-vergessen per Mail). Es gibt keine offene Registrierung: Den ersten Admin legt die [Ersteinrichtung](docs/Betrieb.md#ersten-verein-anlegen) an, weitere Konten ein Admin unter `/admin`; die Person bekommt per E-Mail einen Link und setzt ihr Passwort selbst. In Produktion ist ein Mailversand Pflicht (`SMTP_URL` oder Microsoft 365).
