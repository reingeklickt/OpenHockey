# Changelog

## [0.14.1] - 2027-01-02

Vier Korrekturen nach dem Test von 0.14.0. Keine Migration, keine neue Abhängigkeit, in `.env` ist nichts Neues nötig. Wer von 0.13.0 kommt, liest vorher die Hinweise zu 0.14.0 unten und in [docs/Betrieb.md](docs/Betrieb.md#update).

### Behoben
- **Verwaltung, „Zu erledigen“**: Offene Aufnahmeanträge, Anträge von Mitgliedern wie ein Austritt und ungesehene Änderungen stehen jetzt auch in der Übersicht. Bisher standen sie nur als Zahl im Menü, das am Handy zugeklappt ist.
- **Aufnahmeantrag**: Wer nach einem Verbindungsfehler noch einmal auf „Antrag absenden“ tippt, stellt keinen zweiten Antrag mehr und bekommt nur eine E-Mail (#502).
- **Rechnungen**: Ein langer Name aus der Suche nach dem Empfänger wird beim Anlegen nicht mehr gekürzt. Ein negativer Einzelpreis bleibt stehen, und die Seite sagt, warum er nicht geht (#502).

## [0.14.0] - 2027-01-02

Eigener Verwaltungsbereich, Mitglieder und Adressen, Rechnungen, Anmeldung und Kalender über Google Workspace oder Microsoft 365 und Leistungstests, die ihre damalige Bewertung behalten. **Vor dem Update** prüfen, ob `APP_SECRET` mindestens 32 Zeichen hat; sonst ist in `.env` nichts Neues nötig. Hinweise für den Betrieb, auch zum Zurückgehen: [docs/Betrieb.md](docs/Betrieb.md#update). Neue Abhängigkeiten: rate-limiter-flexible (ISC), xmlbuilder2 und pdfmake (MIT), ibantools (MIT oder MPL-2.0), Schrift Atkinson Hyperlegible Next (OFL-1.1).

Elf Migrationen: 0065 ergänzt eine Spalte für den Rollenwechsel im Testsystem, 0066 legt die Tabellen für das Vereinskonto an, 0067 die Tabellen für das Adressbuch, 0068 die Tabellen für den Vereinskalender, 0069 die Tabelle für gespeicherte Listen, 0070 die Tabellen für den Mitgliederbereich, 0071 die Tabellen für den Aufnahmeantrag, 0072 die Tabelle für die Mitgliederzahlen, 0073 die Tabellen für die Finanzen, 0074 die Tabelle für geleerte Testversuche, 0075 die Tabellen für den Maßstab der Testbewertung. Vorhandene Daten ändern sie nicht, außer dass 0075 schon abgeschlossene Testtage als „Bewertung unbekannt“ kennzeichnet.

### Neu
- **Finanzen mit Rechnungen**: Der Verein schreibt Rechnungen, stellt sie mit fortlaufender Nummer aus und lädt sie als PDF mit Code zum Überweisen (zwei Module, Standard aus). Fehlt eine Pflichtangabe, sagt die Seite welche. Ausgestellte Rechnungen lassen sich nicht ändern, nur stornieren. Zahlungen trägt man von Hand ein, auch Teilzahlungen, Rückläufer, Guthaben und Auszahlungen; der Überblick zeigt, was offen und überfällig ist. Sehen, ändern und Bankkonten pflegen sind drei eigene Rechte, alle mit zweitem Faktor. Belege bleiben so lange, wie das Gesetz es verlangt. Beiträge, Lastschrift, Kontoauszug und Buchhaltung folgen ([docs/Finanzen-Plan.md](docs/Finanzen-Plan.md)). E-Rechnungen kann OpenHockey noch nicht ausstellen.
- **Mitglieder und Adressen**: Ein Adressbuch für Mitglieder, Sorgeberechtigte, Spender, Sponsoren und Lieferanten (Modul, Standard aus). Je Person stehen Mitgliedschaften mit Beginn, Art und Ende, Abteilungen, Kennzeichen, Familie und eigene Felder des Vereins; Mitgliedsnummern vergibt OpenHockey fortlaufend. Ein Mitglied lässt sich mit einem Athleten im Kader verknüpfen, Name und Geburtsdatum stehen dann nur einmal da. Sehen und ändern dürfen es nur Admins und Personen mit dem neuen Recht dazu, beide mit zweitem Faktor. Ein Jahr nach dem Austritt löscht OpenHockey den Eintrag von selbst.
- **Mitgliederbereich**: Mitglieder und Eltern von Mitgliedern unter 18 bekommen auf Einladung ein Konto (Untermodul, Standard aus). Unter „Mein Konto“, „Mitgliedschaft“ sehen sie ihre Angaben, ändern Anschrift und Kontakt sofort und beantragen Änderungen von Name, Geburtsdatum, Mitgliedsart und Abteilung oder den Austritt; Eingang und Entscheidung kommen per E-Mail. Die Geschäftsstelle sieht offene Anträge und eigene Änderungen als Zahl im Menü. Einwilligungen wie Fotos auf der Website legt der Verein mit eigenem Text an, Mitglieder geben und widerrufen sie selbst. Der Zugang endet mit der Mitgliedschaft, und getrennte Eltern erfahren die Anschrift der anderen Person nicht.
- **Aufnahmeantrag**: Wer Mitglied werden will, füllt ein öffentliches Formular ohne Konto aus, für sich oder die ganze Familie (Untermodul, Standard aus). Alle Beteiligten stimmen über einen Link per E-Mail zu, bei Personen unter 18 alle Sorgeberechtigten. Die Geschäftsstelle sieht erst dann den Antrag, mit Prüfhinweisen und möglichen Treffern im Adressbuch und im Kader, und nimmt ihn mit einem Klick an: Einträge, Familie, Sorgeberechtigte und Mitgliedschaften entstehen zusammen. Link und QR-Code für Website und Aushang gibt es in den Einstellungen des Moduls, Satzung und Datenschutzhinweise schreibt der Verein selbst. Unbestätigte Anträge löscht OpenHockey nach 7 Tagen, abgelehnte nach 90. Veröffentlichen geht nur, wenn auf dem Server `TRUSTED_PROXIES` gesetzt ist; in den mitgelieferten Compose-Dateien ist es das.
- **Zahlen und Bestandsmeldung**: Zu jedem Stichtag zeigt OpenHockey, wie viele Mitglieder der Verein hat, nach Alter, Geschlecht, Mitgliedsart und Abteilung, dazu Ein- und Austritte, runde Geburtstage und Jubiläen (Untermodul, Standard aus). Die jährliche Meldung an den Landessportbund entsteht als XML-Datei im Austauschformat 1.3 oder als CSV-Tabelle, mit Zahlen je Geburtsjahrgang und ohne Namen. Vorher nennt die Seite alle, bei denen eine Angabe fehlt. Die Zahlen zum 1. Januar bleiben auch dann erhalten, wenn alte Einträge gelöscht sind; kleine Werte zeigt OpenHockey darin nicht, damit niemand erkennbar ist. Ob der eigene Landessportbund die Datei annimmt, prüft der Verein am besten einmal mit einem Testlauf.
- **Mitglieder einlesen und herunterladen**: Die bisherige Kartei kommt als CSV-Datei ins Adressbuch, mit Vorschau und ohne etwas zu überschreiben; wer vor mehr als einem Jahr ausgetreten ist, wird übersprungen. Jede Auswahl lässt sich mit frei gewählten Spalten herunterladen (eigenes Recht, mit Protokoll) und als Liste speichern. Mitgliedsart, Abteilung, Kennzeichen und eigene Felder ändern sich für mehrere Einträge auf einmal, mit Vorschau. Doppelte Einträge findet OpenHockey und führt sie nach Bestätigung zusammen. Athleten ohne Eintrag kommen mit wenigen Klicks aus dem Kader ins Adressbuch.
- **Testbewertung mit ihrem damaligen Richtwert**: Beim Abschließen eines Testtags hält OpenHockey fest, nach welchem Richtwert, Alter, welcher Position und welchem Bereich die Ergebnisse bewertet sind. Spätere Änderungen im Verein verschieben diese Bewertung nicht mehr. Profil, Teamvergleich und Soll-Ist zeigen auf Wunsch getrennt davon dieselben Werte mit dem heutigen Maßstab, die CSV enthält beides (neue Spaltennamen). War eine Angabe am Testtag falsch, berichtigt sie der Trainerstab mit Vorschau und Grund; die erste Bewertung bleibt sichtbar. Für Testtage, die vor dem Update abgeschlossen wurden, steht dort „Ursprüngliche Bewertung unbekannt“ (#321, [docs/Richtwerte-Stand-Plan.md](docs/Richtwerte-Stand-Plan.md)).
- **Rollen wechseln im Testsystem**: Admins sehen in Testsystemen über jeder Seite, als wen sie gerade unterwegs sind, und wechseln ohne Passwort in eine andere Rolle und zurück. Nur mit `TEST_ROLE_SWITCH=1`, im Produktionsmodus zusätzlich mit `TEST_SYSTEM=1`. Anleitung: [docs/Teststack-Portainer.md](docs/Teststack-Portainer.md).
- **Verwaltung des Vereins**: Admins haben einen eigenen Bereich „Verwaltung“ mit eigenem Menü. Die Startseite zeigt zuerst, was zu erledigen ist (zum Beispiel offene Löschanträge, abgelaufene Einladungen, Teams ohne Trainerstab), dann Zahlen und die letzten Änderungen.
- **Module und Untermodule**: Alle Module stehen nach Bereichen geordnet, Zusammengehöriges als Untermodul unter seinem Hauptmodul (Video und Anschlüsse unter Spiele, Wellness und Belastung unter Fragebögen, Vitalwerte unter Leistungstests). Jedes Modul hat eine Seite mit Schalter, Einstellungen und seinen Seiten.
- **Grundmodule und mehr Schalter**: Helferdienste, Fahrgemeinschaften und Teamwechsel lassen sich je Verein abschalten, Standard ist an. Dann fehlen auch die Erinnerungen und Hinweise dazu; gespeicherte Daten bleiben. Sechs Grundmodule, ohne die kein Verein arbeiten kann, stehen als eigener Bereich oben in der Modulliste ([docs/Grundmodule.md](docs/Grundmodule.md)).
- **Protokoll der Verwaltung**: Wer hat wann Rollen, Teams, Athleten, Module oder Einstellungen geändert, nach Bereich filterbar und als CSV. Nur für Admins; Zusagen, Anwesenheit, Gesundheits- und Leistungsdaten stehen nicht darin. Einladungen stehen mit dem eingetragenen Namen darin. Jeder Download wird selbst protokolliert.
- **Seite je Person**: Konto, Rollen, Teams, Kinder, Gruppen und die letzten Änderungen an dieser Person an einer Stelle.
- **Anmeldung mit dem Vereinskonto**: Vereine mit Google Workspace oder Microsoft 365 schalten das neue Modul „Vereinskonto“ ein (Standard aus). Wer dort ein Konto hat, verknüpft es unter „Mein Konto“ und meldet sich damit an. Das gilt nur für diesen Verein und 24 Stunden, der zweite Faktor bleibt, das Passwort auch. Mit echten Konten der Anbieter noch nicht erprobt. Anleitung: [docs/Vereinskonto.md](docs/Vereinskonto.md).
- **Vereinskalender bei Google Workspace oder Microsoft 365**: OpenHockey legt dort auf Wunsch einen eigenen Kalender an und hält die Termine aller Teams aktuell, ohne Namen, Notizen und Zusagen (Untermodul, Standard aus). Mit echten Konten der Anbieter noch nicht erprobt. Anleitung: [docs/Vereinskonto.md](docs/Vereinskonto.md#5-vereinskalender).
- **Mailversand über Google Workspace**: Anleitung in [docs/Betrieb.md](docs/Betrieb.md#google-workspace-einrichten).

### Sicherheit
- **Anmeldung**: Nach zehn Fehlversuchen für ein Konto innerhalb von 15 Minuten wartet jede weitere Anmeldung bis zum Ende dieser Zeit, egal von welcher Adresse. Wo die Person noch angemeldet ist, kommt sie weiter hinein, und ein neues Passwort hebt die Wartezeit auf (#476).
- **Vor dem Update prüfen:** `APP_SECRET` braucht im Betrieb mindestens 32 Zeichen, sonst startet die API nicht. Was bei einem zu kurzen Wert zu tun ist, steht in [docs/Betrieb.md](docs/Betrieb.md) (#479).
- **Testsysteme im Produktionsmodus** brauchen zusätzlich `TEST_SYSTEM=1`, sonst bleibt der Rollenwechsel aus (#477).
- Links zum Setzen des Passworts stehen nur noch als Prüfsumme in der Datenbank (#478). Schon verschickte Links gelten weiter.
- Auskunft, Protokoll und Kaderexport gehen je Konto 20-mal in 15 Minuten, Bilder hochladen 60-mal (#481). Im Aufnahmeformular lösen höchstens drei unbestätigte Anträge je E-Mail-Adresse und Tag eine Mail aus (#482).
- Abspiel-Links für Videos gelten eine Stunde statt vier; beim Ansehen erneuert OpenHockey sie von selbst (#483). Kamera, Mikrofon, Standort und weitere nicht gebrauchte Gerätefunktionen sind im Browser für OpenHockey abgeschaltet (#484).
- Der Browser führt auf allen Seiten nur noch Skripte aus, die OpenHockey selbst ausliefert; in eine Seite eingeschleuste Skripte laufen nicht (#480).
- PostgreSQL und die Basis-Images sind auf einen festen Stand gesetzt. Neue Stände, auch Sicherheitsupdates von PostgreSQL 16, kommen mit einer neuen Version von OpenHockey (#485).

### Geändert
- **Leistungstests nach einem Teamwechsel**: Der neue Trainerstab sieht im Profil den ganzen Verlauf und damit auch den Ausgangswert vor dem Wechsel, wie schon bei Einschätzungen. Das gilt für jedes Team, in dem der Athlet gerade ist, auch als Zweitteam oder Gast. Das frühere Team sieht nichts Neues (#492).
- **Anonymisieren mit Adressbuch**: Hat ein Athlet einen Eintrag im Adressbuch, wählst du unter „Stammdaten“, ob nur seine sportlichen Daten oder die ganze Person gelöscht wird.
- „Einstellungen“ ist in die Verwaltung gezogen und auf Vereinsauftritt, Regeln und Profile, Datenschutz und Sicherheit, Erweiterungen, Testverein und die Seiten der Module verteilt. Alte Links führen weiter. Die Personenliste heißt jetzt „Personen“.
- **Athlet statt Spieler**: In der Oberfläche, in Mails, Ausdrucken, Hilfetexten und Anleitungen heißt es jetzt „Athlet“ (englisch „athlete“), zum Beispiel Athletenprofil und Athletenkonto. Feste Begriffe wie Spielerpass und Feldspieler bleiben, ebenso Links und die Spalte `spieler_id` in CSV-Dateien. In heruntergeladenen CSV- und Excel-Listen heißen die Spalten „Athlet“ und „E-Mail Athletenkonto“. Die Einwilligungstexte für Wellness und Video haben deshalb eine neue Fassung; erteilte Einwilligungen gelten weiter.
- **Neuer Testtag mit Teilgruppe oder Termin**: Beim Anlegen wählt der Trainerstab, wer teilnimmt: ganzer Kader (wie bisher), eine Teilgruppe oder die Eingeladenen eines Termins. Mit Termin gilt dessen Datum in Vereinszeit, ein Nachtest an einem anderen Tag ist ein eigener Testtag. Wird der Termin verschoben, wandert ein offener Testtag ohne Werte mit. Mit Werten oder abgeschlossen behält er sein Datum, die Seite zeigt dann beide Tage. (#382)

### Behoben
- **Testtag**: Wer erst nachmittags in ein Team kommt, steht am Testtag desselben Tages mit auf der Liste. Bisher zählte der Kader von 12 Uhr UTC, und Werte für ihn wurden abgelehnt (#497).
- **Gesundheit**: Der Abschluss eines Eintrags kann nicht mehr vor seinem Beginn und nicht in der Zukunft liegen. Ein Zahlendreher im Jahr hätte den Eintrag samt Verlauf sonst schon beim nächsten Löschlauf entfernt. Beginn und Abschluss lassen sich jetzt über „Daten ändern“ berichtigen. Alte Einträge mit diesem Widerspruch löscht OpenHockey nicht nach Frist, sondern zeigt sie Berechtigten in der Teamübersicht mit „Daten prüfen“ (#455).
- **Modulseiten auf Englisch**: Die Überschrift steht beim Laden nicht mehr kurz auf Deutsch da.
- **Belastung im Team am Handy**: Das Verhältnis steht wieder ohne seitliches Rollen neben dem Namen. Der seit 0.13.0 längere Grund darunter schob es aus dem Bild.
- **Leistungstests im Athletenprofil am Handy**: Der Wert steht in der Tabelle neben dem Testtag im Bild. Lange Namen von Testtagen brechen um, und ob das Ziel erreicht ist, steht beim Ziel.
- **Nach einem Rückweg auf eine ältere Version**: Wurde dort ein Athlet anonymisiert, löscht OpenHockey Spielerpass, Karriere und eingelesene Karrieredateien jetzt nach. Bisher blieben sie in der Datenbank, und die Passnummer galt als vergeben.
- Die Auskunft zu einem Athleten („Meine Daten“) enthält jetzt auch Anträge auf Teamwechsel, auch abgelehnte: von welchem in welches Team, Stand, Zeitpunkte und Notiz. Namen anderer Athleten in der Notiz sind geschwärzt; wer beantragt oder entschieden hat, steht nicht darin.
- Beim Anonymisieren eines Athleten wird auch die Notiz an bereits entschiedenen Anträgen auf Teamwechsel gelöscht. Bisher blieb sie stehen und konnte seinen Namen enthalten. Bei früher anonymisierten Athleten löscht OpenHockey sie nach dem Update und nach dem Einspielen einer alten Sicherung von selbst nach (#446).
- Einladungen zum eigenen Konto nennen im Protokoll der Verwaltung und in der CSV keine E-Mail mehr, wenn der Athlet schon vor dem Update anonymisiert wurde. OpenHockey räumt das nach dem Update und nach dem Einspielen einer alten Sicherung von selbst auf; Vorgang und Zeitpunkt bleiben (#456).
- **Datenschutz und Sicherheit** (Verwaltung): Nach dem Speichern von Einwilligungstext oder Frist für Ehemalige zeigt der Stand oben gleich den neuen Wert. Lädt er nicht neu, sagt die Seite das und bietet „Erneut versuchen“ an (#424).
- Einwilligungstext, Erinnerungen und Frist für Ehemalige sind gesperrt, solange sie speichern. Vorher konnte eine Eingabe in dieser Zeit als gespeichert gelten, ohne es zu sein (#425).
- Die Fristen des Protokolls stehen jetzt vollständig da: in der Regel 365 Tage, bestimmte Nachweise zum Datenschutz bis zum Ende des dritten Folgejahres. An den Fristen selbst ändert sich nichts (#429).
- Module: Mehrfaches Tippen auf einen Schalter löst nur eine Änderung aus. Lädt nach dem Speichern nur die Liste nicht neu, bleibt die Seite stehen.
- Hallen: „Gespeichert.“ erscheint auf Englisch auch auf Englisch.
- **Erfassen am Testtag in zwei Fenstern**: Jedes Fenster zeigt nach dem Senden den Wert, der beim Server steht. Wer auf einem alten Stand weitertippt, bekommt einen Hinweis, statt die Korrektur aus dem anderen Fenster zu überschreiben. Drei schnelle Korrekturen hintereinander melden keinen Konflikt mehr mit sich selbst. (#431)
- **Geleerter Versuch am Testtag**: Hat jemand einen Versuch geleert, holt eine verspätete Eingabe von einem anderen Gerät den alten Wert nicht mehr zurück und ersetzt auch keinen danach neu eingegebenen. Der Hinweis nennt den Wert beim Server und die eigene Eingabe, und mit „Meine Eingabe übernehmen“ gilt bewusst die eigene. (#454)
- **Protokoll der Verwaltung** nennt bei jedem Vorgang, was geändert wurde, in der Anzeige und in der CSV (neue Spalte „Objekt“): Saison, Abteilung, Halle, Partner, Anschluss, beide Teams eines Wechsels, den angelegten Athleten, den Eintrag im Adressbuch (nur für alle, die es sehen dürfen) und wer aus Trainerstab oder Gruppe genommen wurde. Auch nach dem Löschen bleibt der Name stehen, außer bei Personen. Ältere Einträge ohne diese Angabe zeigen „ohne Angabe“ (#430).
- **Wartezeit des Servers beim Erfassen**: Bittet der Server um eine Pause, gilt sie jetzt auch nach dem Neuladen und in weiteren Fenstern desselben Geräts. Bisher sendete jede neu geöffnete Seite sofort wieder. Eine genannte Wartezeit gilt höchstens eine Stunde, ohne Angabe sind es 10 Sekunden bis 5 Minuten. (#428)
- **Wert am Testtag in einem Fenster gelöscht**: Ein zweites Fenster zeigte den alten Wert manchmal weiter, obwohl er beim Server gelöscht war.
- **Zusagen ohne Netz in zwei Fenstern**: Lehnt der Server eine wartende Antwort ab und antwortet jemand im selben Moment in einem anderen Fenster neu, bleibt die neue Antwort erhalten. Bisher konnte sie verloren gehen. (#432)
- **Mitteilung nach verlorener Antwort**: Wer eine Mitteilung nach einem Netzfehler ändert und noch einmal sendet, sieht jetzt, welche Fassung schon gesendet ist. Die geänderte geht erst nach Rückfrage als eigene Mitteilung raus. Bisher meldete OpenHockey Erfolg, obwohl nur die erste Fassung angekommen war. Dieselbe Fassung geht weiterhin nie doppelt raus. Während des Sendens ist das Formular gesperrt, und „Abbrechen“ fragt nach, bevor ein Text verloren geht. (#433)

## [0.13.0] - 2027-01-01

Sechzehnte Alpha-Version: Vereinslogo und bis zu drei Vereinsfarben, der Spielerpass, eine Karrieredatei zum Mitnehmen beim Vereinswechsel und der vorbereitete Anschluss an Verbandssysteme. Dazu über 50 Korrekturen, vor allem beim Erfassen ohne Netz, bei Belastung, Leistungstests, Training und Video.

Keine neue Abhängigkeit, in `.env` ist nichts Neues nötig. Hinweise für den Betrieb, auch zum Zurückgehen: [Update von v0.12.1](docs/Betrieb.md#update). Wer von v0.12.0 oder älter kommt, liest dort auch die Hinweise darunter.

Sechs Migrationen (0059 bis 0064) ergänzen nur: Tabellen für Vereinslogo, Spielerpässe, Karriere-Einträge, Anschlüsse und eingelesene Karrieredateien sowie Spalten für weitere Vereinsfarben und die Erinnerung an die Karrieredatei.

### Neu
- **Karriere und Karrieredatei**: Im Spielerprofil stehen Erfolge und Stationen, auch aus anderen Vereinen. Familie, Spieler und Admins laden die Karrieredatei herunter (Stationen, Saisonstatistik, Leistungstests, Erfolge; ohne Gesundheit, Körpermaße und Einschätzungen) und geben sie beim Vereinswechsel selbst weiter. Im neuen Verein liest die Familie oder der Verein sie ein: erst Vorschau, dann übernehmen. Frühere Vereine stehen danach mit dem Hinweis „nicht geprüft“ im Profil und zählen nie in Teamstatistik oder Richtwerte. Format: [docs/Karrieredatei.md](docs/Karrieredatei.md).
- **Erinnerung vor dem Anonymisieren**: Admins erinnern die Familie eines Ehemaligen unter „Stammdaten“ per E-Mail an die Karrieredatei. Mit Vereinsfrist geht die Mail auch von selbst raus, einmal 30 Tage vor „Löschung fällig“; wer beim Einschalten der Frist schon so weit war, bekommt keine. Kann niemand die Datei selbst laden, steht das da und der Admin lädt sie zum Übergeben. Vor dem Anonymisieren zeigt OpenHockey, wer nicht oder erst in den letzten 14 Tagen erinnert wurde.
- **Vereinslogo**: Admins laden es unter „Einstellungen“ hoch (PNG, JPG oder WebP, höchstens 5 MB). Es steht neben dem Vereinsnamen und auf Ausdrucken. Sehen können es nur Mitglieder des Vereins.
- **Bis zu drei Vereinsfarben**: Zur Hauptfarbe kommen auf Wunsch zwei weitere. Sie erscheinen als Streifen am Vereinsnamen, an der Trikotnummer im Spielerprofil und auf Ausdrucken. Knöpfe und Links bleiben in der Hauptfarbe.
- **Spielerpass**: Im Spielerprofil stehen Verband, Passnummer und Gültigkeit, auch mehrere Pässe je Spieler. Kaderverantwortliche und Admins pflegen sie dort, Admins auch per CSV („Daten importieren“ → „Spielerpässe“). Trainerstab und die eigene Familie sehen sie, andere Familien nie. Der Kader weist auf fehlende und abgelaufene Pässe hin, sobald ein Team Pässe pflegt. Gruppen brauchen dafür das neue Recht „Spielerpass sehen“.
- **Anschlüsse an Verbandssysteme (vorbereitet)**: Der Kern steht, ein Verbandssystem ist noch nicht eingebaut. Solange keins dabei ist, steht der Bereich „Anschlüsse“ als geplant in den Einstellungen. Später hinterlegt der Verein dort eigene Zugangsdaten und ordnet Teams zu, auch für mehrere Verbände gleichzeitig. Neue Spiele, Verlegungen und Ergebnisse kommen als Vorschlag unter „Spiele“, der Trainerstab übernimmt oder verwirft sie.

### Geändert
- Werden mehrere Spiele auf einmal geändert, bekommen Familien eine gesammelte Nachricht statt einer je Spiel.
- Der CSV-Spielplan legt Spiele und Wettbewerbe jetzt an beiden Stellen (Spiele und „Daten importieren“) auf demselben Weg an.

### Behoben
- Eltern, deren Verknüpfung beendet und später erneuert wurde, werden nicht mehr abgewiesen (Datenauskunft, Einwilligungen, Zusagen).
- Ausdrucke sind auch im Dunkelmodus schwarz auf weiß. Bisher kam die Schrift blass oder die Seite dunkel aus dem Drucker.
- Vereinslogo und Farbstreifen bleiben in Windows-Kontrastdesigns sichtbar; lange Vereinsnamen werden in der Seitenleiste mit Trennstrich umbrochen.
- Vereinsfarben: „Standardfarbe“ verwirft keine eingetippten weiteren Farben, ein mit Leerzeichen eingefügter Farbwert wird nicht mehr gekürzt, das Kreuz zum Entfernen ist breit genug zum Tippen.
- Spielerprofil am Handy: Bei Spielerpass, Leihe und Vereinswechsel steht die Fehlermeldung jetzt direkt über dem Knopf und verschwindet mit „Abbrechen“. Bisher stand sie außerhalb des Bildes.
- Leistungstests → Richtwerte: Der Hinweis unter „Alter zählt nach“ klebt nicht mehr am Umschalter darüber.
- Englische Oberfläche: Statistikwerte stehen im englischen Zahlenformat (12.5 % statt 12,5 %).
- Rückfragen mit langem Text, z. B. „Fällige anonymisieren“ bei vielen Ehemaligen, passen auf den Bildschirm: Der Text blättert, die Knöpfe bleiben erreichbar.
- CSV-Spielplan: Ein Datum vor 2020 oder mehr als drei Jahre voraus wird als Fehler gemeldet. Bisher legte ein Vertipper im Jahr das Spiel an und benachrichtigte das ganze Team.
- CSV-Dateien (Spieler, Testwerte, Spielplan, Fitness): Die genannte Zeile stimmt auch dann, wenn die Datei leere Zeilen enthält.
- Spiele ohne Angabe zu Heim oder Auswärts und ohne Halle heißen „Ort offen“ statt „Heimspiel“. Bestehende Termine bleiben unverändert.
- „Spiele“ auf Englisch: Vor dem Gegner steht „against“ und „at“ statt „gegen“ und „bei“.
- **Erfassen am Testtag und im Spiel**: Nimmt das Gerät eine Eingabe nicht an (Speicher voll oder gesperrt), steht das da, mit „Erneut versuchen“; sie gilt erst dann als erfasst. Bei einer Störung oder Bremse des Servers wartet die Warteschlange, statt alle paar Sekunden zu senden, und nennt den nächsten Versuch. „Verwerfen“ gilt nur dem angezeigten Wert, falsche Eingaben bleiben beim Wechsel des Spielers stehen, „Weiter“ reagiert auch dann beim ersten Druck, und „Ohne Netz“ verschwindet nicht mehr von selbst. (#328, #364, #365, #383, #384, #392)
- **Live-Spiel**: Abgelehnte Einträge zählen nicht mehr im Spielstand und lassen sich mit „Korrigieren“ berichtigen. „Spiel beenden“ sendet erst und fragt nach, wenn noch Einträge fehlen. (#391, #393)
- **Belastung und Wellness**: Die Zeiträume stimmen auch bei der Zeitumstellung. Die Tabelle nennt beide Mindestzahlen und den Grund, wenn ein Verhältnis fehlt. „Tage mit Belastung 0“ heißt so, weil dazu auch Einheiten mit 0 zählen. Der Verlauf steht zusätzlich als Tabelle da und folgt dem Farbschema. Eingaben in den Einstellungen gehen beim Laden und Speichern nicht verloren. Wer in mehreren Teams spielt, sieht im eigenen Verlauf, nach welchem Team gerechnet ist, und wählt es selbst; ohne Wahl gilt das Stammteam. (#319, #323, #348 bis #353, #394)
- **Leistungstests**: Werte und Veränderungen stehen so genau da, wie sie gemessen sind. Entwürfe für Richtwerte überstehen den Wechsel zu einem anderen Test. Zweimal derselbe Testtag zeigt einen Hinweis statt lauter Nullen. Testsets werden nicht mehr doppelt angelegt, stehen sofort beim neuen Testtag zur Wahl und behalten Tests, die im Katalog ausgeblendet sind. Ladefehler bieten „Erneut versuchen“. Ziel- und Mindestwert stehen im Verlauf je Testtag, im Diagramm mit Lücken bei einem Wechsel und als Spalte in der Tabelle; bisher zog sich der letzte Richtwert über alle älteren Testtage. (#320, #359 bis #362, #366 bis #369)
- **Training**: Lange Listen von Übungen, Vorlagen und Plänen lassen sich weiter laden, Schlagworte gehören zum gezeigten Bestand. Im Plan stehen alle kommenden Termine zur Wahl, abgesagte nur, wenn sie schon gewählt sind. Eine leere Dauer nimmt sichtbar die aus dem Katalog. Während des Speicherns ist das Formular gesperrt, und ein zweiter Versuch legt keinen doppelten Plan an. Der Bericht erklärt, wie die Quote zustande kommt. (#370 bis #381)
- **Fitnessdaten als CSV**: Steht eine Spalte zweimal in der Kopfzeile, meldet das die Vorschau, statt still eine zu nehmen. Die Vorschau zeigt Werte ungerundet, und die Hilfe erklärt die Spalte `id` für mehrere Einheiten am Tag. (#356 bis #358)
- **Video**: Im Vergleich folgt die gemeinsame Taste dem, was wirklich läuft, das Tempo gilt auch nach dem Wechsel des zweiten Videos, und ein Ladefehler sieht nicht mehr aus wie eine leere Liste. In der Playlist bleibt der gewählte Clip beim Umsortieren gewählt, „läuft“ steht nur während der Wiedergabe da. Marker auf der Zeitleiste sind groß genug zum Tippen, enge stehen als Gruppe mit Auswahl. (#385 bis #390)

### Für Entwickler
- Bricht das Einrichten einer API-Testdatei ab, bleibt nur der ursprüngliche Fehler stehen. (#355, #408)
- Ein weiteres Verbandssystem ist eine Datei unter `apps/api/src/adapters/connections/` und ein Eintrag in deren `index.ts`. `CONNECTION_TEST_URL` schaltet einen Test-Anbieter für die Oberflächentests ein, in Produktion verboten.
- API-Tests haben 60 statt 10 Sekunden, um ihre Datenbank anzulegen. In der CI hatte das einmal länger gedauert, und eine ganze Testdatei scheiterte. Die Ursache ist nicht belegt. Das Zeitlimit einzelner Tests ist unverändert.

## [0.12.1] - 2026-12-28

Korrekturen zu 0.12.0 und ein deutlich kleineres Docker-Image. Keine Migration, in `.env` ist nichts Neues nötig. Wer von v0.11.0 kommt, liest vorher die Hinweise zu 0.12.0. Hinweise für den Betrieb: [Update von v0.12.0](docs/Betrieb.md#update).

### Geändert
- **Kleineres api-Image**: Die Abhängigkeiten lagen doppelt im Image. Es belegt jetzt rund 1,6 statt 2,8 GB. Die Anleitung zum [Testsystem mit Portainer](docs/Teststack-Portainer.md) erklärt, wie man alte Images löscht und was bei voller Festplatte zu tun ist.

### Behoben
- **Dateirechte alter Sicherungen**: Schaltet man die Verschlüsselung ein, werden die vorhandenen Sicherungen nachträglich verschlüsselt. Diese Dateien hatten danach die Rechte `644` statt `600`. Der Inhalt blieb verschlüsselt, und im Ordner mit den empfohlenen Rechten (`700`) kam kein anderes Konto heran. Jetzt liest sie nur der Besitzer. Schon verschlüsselte Dateien behalten ihre Rechte, bis sie ablaufen, oder du änderst sie mit `sudo find backups -name '*.age' -exec chmod 600 {} +`.
- **Lange Wörter im Seitentitel** machen die Seite am Handy nicht mehr breiter als den Bildschirm, sie brechen um.
- Unter „Partner“ und „Maßnahmen“ kleben der Hinweis bei leerer Liste und die Ladeanzeige nicht mehr am Umschalter darüber.

## [0.12.0] - 2026-12-27

Fünfzehnte Alpha-Version: zweiter Faktor bei der Anmeldung, ein Protokoll, wer sensible Daten gelesen hat, verschlüsselte Sicherungen, Termine nur für nominierte Spieler und Partner des Vereins.

**Vor dem Update lesen:** Ist in deinem Verein ein Bereich mit sensiblen Daten an (Wellness, Belastung, Fitnessdaten, Gesundheit, Körper- und Vitalwerte), brauchen Admins und alle mit Zugriff auf diese Daten ab jetzt einen zweiten Faktor. Bis sie ihn unter „Mein Konto“ im Abschnitt „Anmeldung und Sicherheit“ eingerichtet haben, ruhen ihre Admin-Rolle und die Rechte auf diese Daten. Die Einrichtung dauert zwei Minuten und braucht eine Authenticator-App. Hinweise für den Betrieb: [Update von v0.11.0](docs/Betrieb.md#update).

Vier Migrationen: 0055 ergänzt nur Tabellen und leere Spalten für Partner, 0056 den Schalter „nur Nominierte“ am Termin (aus bei allen vorhandenen Terminen), 0057 eine Tabelle und einen Schalter für den zweiten Faktor (aus bei allen Konten), 0058 eine Tabelle für das Protokoll der Lesezugriffe.

### Neu
- **Zweiter Faktor bei der Anmeldung** (#324): Code aus einer App auf dem Handy, dazu zehn Wiederherstellungscodes. Freiwillig für alle, Pflicht für Admins und alle mit Zugriff auf Gesundheits-, Wellness-, Belastungs-, Fitness- und Vitaldaten, sobald ein solcher Bereich an ist. Ohne ihn ruhen nur diese Rechte und die Admin-Rolle. Admins setzen ihn unter „Verwaltung“ zurück, der Betreiber mit `pnpm mfa:reset`.
- **Wer hat gelesen** (#325): Öffnet jemand aus dem Trainerstab Wellness-, Belastungs- oder Fitnesswerte, steht das jetzt wie bei Gesundheit und Vitalwerten in einem Protokoll (ohne Werte, 12 Monate). Spieler und Eltern sehen alle Zugriffe unter „Mein Konto“ → „Wer hat gelesen“.
- **Mail bei neuem Zugriff** (#325): Bekommt jemand über eine Gruppe neu ein Recht auf sensible Daten, erfahren es alle Admins per Mail.
- **Verschlüsselte Sicherungen** (#326): Mit `BACKUP_AGE_RECIPIENT` in `.env` liegen Sicherungen nur noch verschlüsselt auf der Platte (age, BSD-3-Clause), auch die schon vorhandenen. `restore.sh` nimmt den geheimen Schlüssel mit `--identity`. Ohne die Angabe bleibt alles wie bisher. Verschlüsselte Sicherungen und eine verschlüsselte Platte stehen als Pflichtpunkte vor sensiblen Bereichen in der [Checkliste](docs/Betrieb.md#checkliste-vor-dem-ersten-echten-verein). Der Dienst `backup` wird dafür jetzt beim Update gebaut statt nur geladen.
- **Kader für Spiele und Turniere**: Ein Termin lässt sich auf „Nur nominierte Spieler“ stellen, beim Anlegen oder später am Termin unter „Nominieren“. Nur die ausgewählten Spieler und ihre Eltern bekommen eine Einladung und können zusagen. Beim Umstellen bleibt nominiert, wer schon zugesagt hat oder in der Aufstellung steht; Fahrten und Dienste von Familien, die den Termin dann nicht mehr sehen, entfallen mit Nachricht. Das gilt jetzt auch beim Wechsel der Teilgruppe und beim Zurücknehmen einer Nominierung. „Nicht erfasst“ im Trainingsbericht zählt nur noch Eingeladene. Bisher ließen sich nur Spieler nominieren, die nicht ohnehin eingeladen waren (Zweitteam, Gast, andere Teilgruppe).
- **Partner des Vereins** (Bereich, Standard aus): Physiopraxis, Hallenbetreiber, Kooperationsverein und andere Externe mit Ansprechpersonen und Absprachen, verknüpft mit Gruppen und Hallen. „Zusammenarbeit beenden“ nimmt auf Wunsch allen in den Gruppen des Partners den Zugang, auch zu einem Datum in der Zukunft. Auf Wunsch stehen Partner in „Wer ist wer“, Absprachen nie. Neue Rechte `partner:view` und `partner:manage`, Löschung 12 Monate nach dem Ende.

### Geändert
- **Auskunft durch Admins** (#325): Ruft ein Admin die Auskunft zu einem Spieler ab, fehlen darin sensible Daten; die Datei nennt, was fehlt. Spieler und Eltern bekommen weiter alles. Für Familien ohne Konto erstellt der Betreiber sie mit `pnpm player:export` ([Betrieb](docs/Betrieb.md#vollständige-auskunft-für-familien-ohne-konto)).

### Behoben
- Kriterien für Einschätzungen: Wer beim Bearbeiten ein anderes Kriterium öffnet oder ein neues anlegt, verliert seine Eingaben nicht mehr. Mehrere Formulare dürfen zugleich offen sein (#286).
- Einladungen: Eine erneute Einladung in dieselbe Gruppe ersetzt die frühere, und beim Bestätigen gilt der aktuelle Stand der Einladung.
- „Neuer Plan“ und „Neue Vorlage“ im Training bauen sich nur noch einmal auf (#337).
- Termin absagen: Die Rückfrage nennt jetzt, wer wirklich informiert wird, nämlich alle Eingeladenen.
- Belastung im Team: Der Hinweis, wer die Werte sieht, nennt auch Personen, denen der Admin das Recht gegeben hat.

### Für Entwickler
- Neue Abhängigkeiten: `uqr` (MIT) in der Web-App für den QR-Code des zweiten Faktors, `age` (BSD-3-Clause) nur im Sicherungsdienst.
- ShellCheck prüft jetzt auch die Skripte des Sicherungsdienstes (`docker/backup`).

## [0.11.0] - 2026-12-27

Vierzehnte Alpha-Version: Einschätzungen und Spielvorbereitung für den Trainerstab, Import aller Vereinsdaten aus CSV-Dateien, Fitnessdaten vom Konto beim Anbieter, Erweiterungen von außen, automatische Erkennung im Video und HTTPS als Zusatzdienst. Alle neuen Bereiche mit sensiblen Daten sind Standard aus. **Vor dem Update lesen:** Port 3000 ist ohne weitere Angabe nur noch auf dem Server selbst erreichbar, und Mails gehen nur noch verschlüsselt an den Mailserver ([Betrieb](docs/Betrieb.md#update)).

Acht Migrationen: 0047 ergänzt nur (Wechselfrist an der Saison und eine Tabelle für Vereinswechsel), 0048 entfernt die Spielfähigkeit aus alten Einträgen im Audit-Log, 0049 (Einschätzungen und Spielvorbereitung), 0050 (Fitness-Anbieter), 0051 (Erweiterungen), 0052 (Erkennung im Video) und 0053 (Prüfung von Videos, übernimmt den Spieltag in vorhandene Videos) ergänzen nur, 0054 ergänzt die Mindestzahl erfasster Tage je Team und stellt den Ruhepuls auf „ohne Wertung“.

### Neu
- **Einschätzungen** (Bereich, Standard aus): Cheftrainer und Co-Trainer halten Punkte zu eigenen Kriterien des Vereins, Stärken und nächste Ziele je Spieler fest und geben sie für Spieler und Eltern frei. Ohne Gesamtwert und Rangliste, Löschung nach 24 Monaten, enthalten in der Auskunft (Namen anderer Spieler geschwärzt); neues Recht `assessment:manage`.
- **Fitnessdaten vom Konto beim Anbieter** (#171, zuerst Polar Flow): Der Verein hinterlegt eigene Zugangsdaten, Spieler oder Eltern willigen ein und verbinden ihr Konto. Danach kommen Trainingsminuten, Anstrengung und Schlafdauer von selbst. Steht eine Einheit auch im Fragebogen, zählt sie für die Belastung nur einmal. Der Widerruf löscht die Werte und beendet die Verbindung. Geprüft gegen einen Nachbau der Schnittstelle, noch nicht mit einem echten Konto.
- **Erweiterungen von außen** (#56, Standard aus): Der Betreiber installiert eigene Dienste neben OpenHockey, jeder Verein schaltet sie einzeln ein und sieht vorher Lizenz, Quellcode, Datenzugriff und Löschfrist. Sie lesen nur Teams, Termine oder Spielernamen, nie Kontakte oder Gesundheitsdaten, und werden über Löschungen informiert. Mit Beispiel und [Anleitung](docs/Erweiterungen.md).
- **Automatische Erkennung im Video** (#55, Standard aus): Ein eigener Dienst zählt je Sekunde die Personen im Bild und zeichnet sie im Standbild ein, ohne Namen und ohne Zuordnung zu Spielern. Läuft auf dem eigenen Server auch ohne Grafikkarte. Den Puck erkennt das mitgelieferte Modell nicht ([Anleitung](docs/Video-Analyse.md)).
- Belastung: Spieler und Eltern bestätigen unter „Mein Konto“ Ruhetage, der Trainerstab sieht je Spieler, wie viele der letzten 7 und 28 Tage erfasst sind, und stellt die Mindestzahl je Team ein (#280). Der Einwilligungstext zur Belastung nennt jetzt auch Ruhetage (Fassung 2), bestehende Einwilligungen gelten weiter. Rechenweg, Grenzen und Quellen: [Belastung](docs/Belastung.md).
- **Spielvorbereitung** am Spiel: Notizen zum Gegner und eigener Plan für den Trainerstab, freigegebene Hinweise fürs Team direkt beim Termin, dazu frühere Spiele gegen denselben Gegner.
- **Leistung → Heute im Team**: Verfügbarkeit, Spielfähigkeit, Wellness und Belastung je Spieler auf einen Blick, nur mit den Spalten, die man ohnehin sehen darf.
- **Verein → Daten importieren** (nur Admins): Saisons und Teams, Hallen, Eiszeiten, Spieler mit Eltern, Trainerstab mit Lizenzen, Vereinswechsel, Trainings, Spielplan mit Ergebnissen, Dienste, Übungen, Trainingspläne und Leistungstests aus je einer CSV-Datei, auch für vergangene Saisons. Mit Vorlage und Vorschau; dieselbe Datei zweimal legt nichts doppelt an ([Anleitung](docs/Datenimport.md)).
- Vereinswechsel im Spielerprofil: Zugang von oder Abgang zu einem anderen Verein mit Datum. Sie stehen in der Auskunft und verschwinden beim Anonymisieren.
- Wechselfrist je Saison (freiwillig, unter Stammdaten → Saisons). Der Import weist auf Wechsel außerhalb der Frist hin.
- Der große Testverein umfasst jetzt zwei Saisons mit allen Ergebnissen, zwei Eisflächen, Zugänge und Abgänge, Lizenzen, Dienste bei allen Heimspielen sowie allgemeine und individuelle Trainingspläne. Logins sind unverändert. Zum Ausprobieren der Importe liegen dieselben Daten als CSV in `testdaten/csv`.
- Betrieb: HTTPS mit automatischem Zertifikat als Zusatzdienst, einzuschalten mit `COMPOSE_PROFILES=tls` ([Betrieb](docs/Betrieb.md#tls-proxy-davor)).
- Betrieb: Fertige Docker-Images in der GitHub-Registry und eine Vorlage für ein Testsystem mit Portainer und Traefik ([Anleitung](docs/Teststack-Portainer.md)).

### Geändert
- Belastung: Ein Tag ohne Angabe zählt nicht mehr als Tag ohne Belastung. Das Verhältnis der letzten 7 zu den letzten 28 Tagen erscheint erst, wenn mindestens 21 der 28 Tage erfasst oder als Ruhetag bestätigt sind. Nach dem Update steht deshalb bei vielen Spielern zunächst „zu wenig erfasst“, bis Ruhetage eingetragen sind (#280).
- Ruhepuls: Ein niedrigerer Wert gilt nicht mehr als besser, weder bei den Vitalwerten noch bei Werten aus Uhr oder App. Der Verlauf steht ohne Wertung da, eine deutliche Abweichung heißt „ungewöhnlich“ (#281).
- Video: Fällt die Einwilligung für ein Kind weg, das beim Dreh unter 14 war, bekommt der Trainerstab einen Hinweis und entscheidet je Video innerhalb von 14 Tagen: nicht zu erkennen, durch eine geschnittene Fassung ersetzen oder löschen. Ohne Entscheidung ist das Video gesperrt. Das gilt auch, wenn die Daten des Kindes gelöscht werden, und einmalig nach dem Update für ältere Widerrufe.
- Video: Für die Sperre bei Spielern unter 14 zählt das Alter am Spieltag statt am Tag des Hochladens. Geprüft werden alle, die am Spieltag oder beim Hochladen im Kader waren.
- Datenschutzunterlagen: neue ausfüllbare [Folgenabschätzung](docs/datenschutz/DSFA-Vorlage.md) und ein [Muster für die Absprache mit einer Physiopraxis](docs/datenschutz/Muster-Absprache-Physiopraxis.md); die Datenschutzhinweise nennen jetzt die ausdrückliche Einwilligung für Gesundheitsdaten. Neu ist auch der Hinweis, dass die Pflicht zur Folgenabschätzung eine datenschutzbeauftragte Person nötig macht.
- Betrieb: Die Web-App ist auf Port 3000 ohne weitere Angabe nur noch auf dem Server selbst erreichbar. Wer den TLS-Proxy auf einem anderen Rechner betreibt und `WEB_PORT` nicht gesetzt hat, muss das vor dem Update eintragen ([Betrieb](docs/Betrieb.md#update)).
- Mails gehen im Betrieb nur noch verschlüsselt an den Mailserver. Bietet er das nicht an, scheitert der Versand sichtbar, statt Einladungslinks offen zu verschicken.
- Einwilligungen zu Wellness, Belastung, Fitnessdaten, Vitalwerten, Gesundheit und Video speichern, welche Fassung des Textes angezeigt wurde.

### Sicherheit
- Entwicklung: Alle Bausteine der CI sind auf einen geprüften Stand festgelegt und werden monatlich über einen gesammelten Pull Request erneuert (#279).
- Vereinsweite Rechte gelten nur noch für Teams des eigenen Vereins. Laufen mehrere Vereine auf einer Installation, konnte jemand mit einem vereinsweiten Recht und der ID eines fremden Teams bei Gesundheit, Wellness und Video die Namen der Spieler sehen, bei Gesundheit auch die Spielfähigkeit. Verletzungseinträge waren nicht betroffen.
- Antworten zur Belastung sieht nur, wer das Recht dafür hat. Bisher reichte über eine Gruppe das Recht für Wellness. Ist der Bereich ausgeschaltet, sind auch alte Antworten nicht mehr abrufbar.
- Der Anzeigename lässt sich nicht mehr an der App vorbei ändern: Von der Anmeldung sind nur noch die Endpunkte erreichbar, die die App nutzt.
- „Passwort vergessen“ wartet nicht mehr auf den Mailserver. Bisher ließ sich an der Dauer erkennen, ob es zu einer E-Mail ein Konto gibt.
- Betrieb: Die Web-App läuft im Container ohne root.
- Video: Wird ein Video nach einem Widerruf gesperrt, enden auch schon ausgestellte Abspiel-Links sofort. Bisher liefen sie bis zu 4 Stunden weiter.
- Vitalwerte: Wird die Einwilligung widerrufen, während gerade ein Wert gespeichert wird, bleibt kein Wert zurück.
- Betrieb: Auch die Zieladresse nach der Anmeldung (`next=`) kann geheime Schlüssel enthalten. Der neue mitgelieferte TLS-Proxy schwärzt sie; wer einen eigenen Proxy nutzt, ergänzt das in dessen Protokoll ([Betrieb](docs/Betrieb.md#tls-proxy-davor)).

### Behoben
- Oberfläche (Design-Durchgang über alle Seiten): Der Kader steht wieder in geraden Spalten, und „nicht verfügbar“ wird dort nicht mehr abgeschnitten. Rückwege stehen auf allen Unterseiten an derselben Stelle. Breite Tabellen (Statistik, Richtwerte, Soll-Ist) nutzen den Platz am Rechner und lassen sich mit der Tastatur verschieben. Werte eines Tests haben überall gleich viele Nachkommastellen. Soll-Ist zeigt ohne Richtwert „–“ statt „0 von 26“. Der Kalender beginnt am Handy bei heute, frühere Tage stehen hinter einem Knopf. Kleine Texte, zu kleine Tippflächen, schwache Kontraste und fehlende Abstände sind behoben.
- Wiederherstellen einer Sicherung: Seitdem gelöschte Spieler und Konten, widerrufene Einwilligungen, gelöschte Gesundheitseinträge und gelöschte Einschätzungen kommen nicht mehr zurück. Alte Anmeldungen und Links zum Passwort-Setzen gelten danach nicht mehr.
- Das Audit-Log nennt bei der Spielfähigkeit nicht mehr den Wert. Alte Einträge bereinigt die Migration 0048.
- Suche: Ein Treffer unter „Teams“ öffnet wieder etwas, nämlich den Kader des Teams (Eltern und Spieler: die Seite „Team“). Bisher kam „Seite nicht gefunden“.
- Termin ändern: Gespeichert wird nur, was geändert wurde. Bisher setzte ein länger offenes Formular still zurück, was jemand anderes inzwischen gespeichert hatte, zum Beispiel den Ort, und die Familien bekamen dazu eine Mail. Halle und Ort werden immer zusammen gespeichert.
- Ladefehler: Lässt sich ein Teil einer Seite nicht laden (Termin, Spielerprofil, Umfragen, Einstellungen, Mein Konto), steht dort jetzt eine Meldung mit „Erneut versuchen“. Bisher fehlte der Teil einfach, die Terminseite blieb bei „Lädt …“ stehen, und die Einwilligungen behaupteten, es gebe nichts zu tun.
- Handy: Fehler beim Ändern eines Termins, bei einer Zusage und bei „Familien erinnern“ stehen dort, wo getippt wurde, statt außerhalb des Bildschirms am Seitenanfang.
- „Termine“: Sehr lange Wörter in Hinweisen brechen um, statt abgeschnitten zu werden.
- Fitnessdaten aus Dateien: CSV-Dateien bis 1 MB lassen sich jetzt wirklich prüfen und übernehmen. Bisher war schon bei gut 100 kB Schluss („Die Anfrage ist zu groß“).
- Fitnessdaten aus Dateien: Die Vorschau zählt Zeilen statt „Tage“ und sagt bei langen Dateien, wie viele Zeilen oder Fehler gerade zu sehen sind; „Mehr anzeigen“ holt den Rest. Während des Ladens steht dort eine Ladeanzeige statt nichts.
- Englische Oberfläche: Fehler in einzelnen Zeilen einer CSV-Datei (Fitnessdaten, Spieler, Spielplan, Leistungstests) erscheinen auf Englisch statt auf Deutsch.
- CSV-Vorschau von Spielern, Spielplan und Leistungstests: Bei vielen Fehlern steht dabei, wie viele zu sehen sind, „Mehr anzeigen“ holt die nächsten. Bisher fehlte der Rest ohne Hinweis.
- CSV-Dateien: Eine korrigierte Datei mit demselben Namen lässt sich direkt noch einmal wählen. Bei Fitnessdaten und Leistungstests gilt immer die Vorschau zur zuletzt gewählten Datei.
- CSV-Dateien: Hat eine Zeile mehr Einträge als die Kopfzeile Spalten, meldet jeder Import die Zeile. Bisher fiel der Rest still weg.
- CSV-Dateien: Lässt sich eine Datei nicht lesen, steht das da, und die nächste geht. Bei Spielern und Spielplan gilt immer die Vorschau der zuletzt gewählten Datei.
- Trainings und Spiele aus CSV-Dateien, die über Mitternacht gehen, enden auch in der Nacht der Zeitumstellung zur angegebenen Uhrzeit.
- Testpaket: Übernehmen geht nur, wenn die Vorschau zum gewählten Bereich gelungen ist. Nach „Abbrechen“ geht die Vorschau nicht mehr von selbst wieder auf.
- Richtwerte: Wer den Altersbezug umstellt, verliert offene Änderungen an den Altersklassen nicht mehr. Die Verteilung im Verein zeigt immer den zuletzt gewählten Test und lässt sich nach einem Ladefehler neu laden.
- Teamvergleich: Ein Team mit nur einem Testtag zeigt den letzten Wert, auch wenn vorher „Zwei Testtage“ gewählt war. Wer zu keinem Team gehört, sieht einen Hinweis statt „Lädt …“.
- Nach dem Setzen eines neuen Passworts bestätigt die Anmeldeseite, dass es gespeichert ist.
- Erfassen am Testtag, Live-Erfassung und Zusagen ohne Netz: Wer einen Wert korrigiert, während der vorige noch gesendet wird, verliert die Korrektur nicht mehr, wenn der Server den vorigen Wert ablehnt (#278).
- Englische Oberfläche: Warum eine Video-Umwandlung gescheitert ist, steht in der Videoliste auf Englisch statt auf Deutsch.

### Für Entwickler
- Neue Abhängigkeiten: `oauth4webapi` und `standardwebhooks` (beide MIT) in der API, `onnxruntime-node` (MIT) und das Modell YOLOX-s (Apache-2.0) nur im Analyse-Dienst, Caddy (Apache-2.0) nur im Zusatzdienst für HTTPS, `fake-indexeddb` (Apache-2.0) nur in Tests.
- Neue Prüfungen in der CI: `pnpm lint` (ESLint), `pnpm deadcode` (knip) und ShellCheck. Altfunde stehen gezählt in `eslint-suppressions.json`, die Zahlen dürfen nur sinken.
- Entwicklungs- und Testwerkzeuge aktualisiert (`drizzle-kit` 0.31, dazu `domutils` und `esbuild`): `pnpm audit` meldet keine Sicherheitslücken mehr. Der Betrieb war nicht betroffen.
- `pnpm --filter @openhockey/api export:testverein-csv` gibt den Testverein als CSV-Dateien für den Datenimport aus.

## [0.10.1] - 2026-12-25

Dreizehnte Alpha-Version, nur Fehlerbehebungen: zwei Fehler beim Teamwechsel im Teamvergleich und während eines Video-Uploads, dazu eine Ergänzung der Betriebsanleitung. Keine Migration, keine neue Abhängigkeit.

### Behoben
- Teamvergleich: Wer die Sichtbarkeit umschaltet und gleich das Team wechselt, sieht nicht mehr die Werte des vorigen Teams.
- Video: Während ein Video hochlädt, lässt sich das Team erst nach „Anhalten“ wechseln. Bisher verschwanden Fortschritt, „Anhalten“ und Fehlermeldung, obwohl das Hochladen weiterlief.
- Betriebsanleitung: Hinter nginx braucht der TLS-Proxy `client_max_body_size 8m;`, sonst scheitern das Einlesen des mitgelieferten Testvereins und größere Bilder zu Übungen ([Betrieb](docs/Betrieb.md#tls-proxy-davor)).

## [0.10.0] - 2026-12-25

Zwölfte Alpha-Version: OpenHockey startet ohne Testdaten und wird im Browser eingerichtet, Tests und Richtwerte lassen sich als Paket aus einer Datei einlesen, und Eltern können ihre Einwilligung auch dann noch widerrufen, wenn das Kind schon selbst entscheidet. Zwei Migrationen (0045 und 0046), sie ergänzen nur Spalten; Hinweise zum Update in [docs/Betrieb.md](docs/Betrieb.md#update).

### Neu
- Tests und Testsets lassen sich als „Vorgabe Verband“ kennzeichnen und einer Altersklasse zuordnen. Testkatalog und neuer Testtag filtern danach; beim Testtag ist die Altersklasse des Teams vorgewählt.
- **Tests → Richtwerte → Testpaket einlesen**: Tests, Testsets und Richtwerte aus einer Datei übernehmen, mit Vorschau. Aufbau der Datei in [docs/Testpakete.md](docs/Testpakete.md). OpenHockey selbst liefert weiter keine Richtwerte eines Verbands mit.
- Die Tabelle der Richtwerte zeigt auf Wunsch die Werte eines Bereichs (z. B. Mädchen und Damen) oder nur die Vorgaben des Verbands.
- **Ersteinrichtung im Browser:** OpenHockey startet ohne Testdaten und ohne Konten. Beim ersten Öffnen liest man mit dem Einrichtungscode aus dem Protokoll den Testverein samt Benutzern ein oder legt den eigenen Verein mit dem ersten Admin an ([Betrieb](docs/Betrieb.md#ersten-verein-anlegen)). Bestehende Installationen merken davon nichts.
- Testverein als Datei: Admins legen unter Einstellungen → Testverein einen kompletten Verein mit erfundenen Personen an, mit Vorschau und eigenem Passwort. Er steht als eigener Verein neben dem eigenen ([Anleitung](docs/Testverein-Datei.md)).
- Der große Testverein bringt jetzt den bisherigen Saisonverlauf mit: Anwesenheit, Ergebnisse, Statistik, Leistungstests, Mitteilungen, Umfrage und Trainingslager.

### Geändert
- „Testprogramme“ heißen in der Oberfläche jetzt „Testsets“.
- Ein Testtag nimmt bis zu 40 Tests auf (bisher 30), so viele wie ein Testset.
- Eltern können ihre eigene Einwilligung auch dann noch widerrufen, wenn das Kind ab der Altersgrenze selbst entscheidet. Neu erteilen oder Einträge lesen können sie nicht mehr.
- Gesundheitseinträge ohne gültige Einwilligung sind für die Physio ausgeblendet und werden nach 12 Monaten gelöscht, auch offene.

### Behoben
- Wer angemeldet ist und die Adresse öffnet, landet auf seiner Startseite. Bisher kam jedes Mal die Anmeldung, auch beim Start der installierten App.
- Admins und Kaderverantwortliche haben „Verein“ (Verwaltung, Stammdaten, Einstellungen) auch dann im Menü, wenn es noch keine oder nur archivierte Teams gibt. „Heute“ und „Team“ führen dann zu den Stammdaten.
- Testkatalog: Lässt sich ein Test nicht speichern, steht der Grund direkt am Formular statt unsichtbar am Seitenanfang.
- Testpaket einlesen: Fehler nennen den Test und die Altersspanne; eine andere JSON-Datei wird als „kein Testpaket“ gemeldet.
- Sicherheit: Nach der Anmeldung führt ein präparierter Link nicht mehr auf eine fremde Seite.
- Passwort per Link gesetzt: Danach kommt immer die Anmeldung. War im selben Browser noch jemand anderes angemeldet, wird diese Person abgemeldet und bekommt dort keine Push-Meldungen mehr.
- „Wellness und Belastung auch für Minderjährige“ ausschalten: Die Rückfrage nennt genau, welche Einwilligungen enden und dass Körper- und Vitalwerte bleiben.
- „Meine Daten“ zeigte auf Englisch „eingewilligt“ auf Deutsch.
- Wer mehrere Teams betreut, behält das gewählte Team beim Wechsel zwischen den Reitern (Kader und Kontakte, Spiele und Statistik, Tests, Gesundheit, Video) und beim Neuladen. „Gesundheit“ öffnet das Team aus dem Link.
- Schneller Teamwechsel: Soll-Ist, Teamvergleich, Gesundheit und Video zeigten bei langsamem Netz Daten des vorigen Teams unter dem neuen Namen.
- Ein Doppelklick legt nichts mehr doppelt an. Bisher entstanden zum Beispiel zwei gleiche Termine, und die Familien bekamen zwei Mails.
- Testtage nennen in der Übersicht die richtige Zahl der Werte, bisher stand dort immer „0 Werte“.
- Die Suche findet Personen auch mit dem Nachnamen zuerst („Brunner Robin“, „Brunner, Robin“), ebenso die Suche in der Verwaltung.
- Spielerprofil am Handy: Die Torhüterwerte überlappen sich nicht mehr.
- Eltern, die nur ihre eigene Einwilligung widerrufen, lesen auf dem Knopf nicht mehr „Widerrufen und löschen“: Gelöscht wird nur, wenn danach keine Einwilligung mehr gilt.

### Für Entwickler
- Neue Abhängigkeit `drizzle-zod` (Apache-2.0): prüft die Zeilen der Datei gegen das Datenbankschema.
- `pnpm --filter @openhockey/db export:testverein <datei.json>` gibt den Testverein als Datei aus.

## [0.9.2] - 2026-12-24

Elfte Alpha-Version, nur Fehlerbehebungen: Zusagen gehen auch auf der Seite eines Termins ohne Netz nicht mehr verloren, das Zeichnen im Video stürzt nicht mehr ab, und Texte in Videos sind in Datenauskunft und Löschung berücksichtigt. Keine Migration.

### Behoben
- Terminseite: Eine Zu- oder Absage ohne Netz bleibt auf dem Gerät und wird gesendet, sobald wieder Netz da ist. Bisher ging sie verloren, zusammen mit einer schon wartenden Antwort. Lehnt der Server sie ab, nennt die Seite den Grund und zeigt wieder den echten Stand.
- Video: „Standbild zeichnen“ brachte in v0.9.1 die ganze Videoseite zum Absturz.
- Datenauskunft: Kommentare und Zeichnungen an Videos sind jetzt enthalten. Namen anderer Spieler in solchen Texten sind geschwärzt.
- Löschen eines Spielers: Sein Name wird auch aus Titeln, Notizen, Kommentaren und Zeichnungen der Videos entfernt, ebenso aus dem Protokoll, wenn ein Knopf der Knopfleiste nach ihm benannt war. Grenzen (Spitznamen, Tippfehler) stehen im [Löschkonzept](docs/datenschutz/Loeschkonzept.md).
- Videos mit abgelaufener Löschfrist lassen sich nicht mehr abspielen und bleiben nach einem Speicherfehler nicht mehr liegen: Der nächste Löschlauf versucht es erneut.
- Die Videoliste sagt, wenn die Löschfrist eines Videos abgelaufen ist, statt auf „Nicht gefunden“ zu führen. Die Dauer steht als „Länge 0:20“ da.
- Video hochladen: Die Meldung zu fehlenden Einwilligungen nennt bis zu 30 Spieler und danach die Zahl der übrigen. Bisher hörte sie ohne Hinweis nach fünf auf.
- Video-Einstellungen: Vor- und Nachlauf werden nur bei einer echten Änderung gespeichert, ein geleertes Feld wird nicht mehr zu 0.
- „Video“ und „Fragebögen“ öffnen das Team aus dem Link, auch über „Zurück“.
- Neue Mails gehen zuverlässig beim nächsten Versandlauf raus. Bisher konnte eine gerade eingereihte Mail eine Runde warten.
- Wellness und Belastung: Der Trainerstab sieht Werte und Antworten nur noch, solange die Einwilligung gilt. Bisher blieben sie sichtbar, wenn ein Jugendlicher ein eigenes Konto bekam oder volljährig wurde und selbst noch nicht zugestimmt hatte. Spieler und Eltern sehen sie weiter.
- Gesundheit: Verletzungen und Behandlungen sind für die Physio ausgeblendet, solange die Einwilligung nicht gilt. Gelöscht werden sie dabei nicht; nach neuer Zustimmung sind sie wieder da.
- „Wellness und Belastung auch für Minderjährige“ ausschalten löscht keine Körper- und Vitalwerte mehr und beendet deren Einwilligung nicht.

### Für Entwickler
- CI ohne Dauermeldungen: Die Bereitschaftsprüfung der Datenbank nennt die Datenbank (#215), die Actions laufen mit Node.js 24 (#211).
- „Termine“ und die Terminseite teilen sich `useRsvpQueue` (`apps/web/lib/rsvp-queue.ts`).
- `react-konva` 19.2.7 (MIT) statt 19.3: Die neuere Fassung verlangt React 19.3, Next.js 15 bringt React 19.2 mit.
- Zwei zufällig scheiternde Tests sind behoben. `.env.example` nennt die Einstellungen für den S3-Speicher.

## [0.9.1] - 2026-12-24

Zehnte Alpha-Version: Die Oberfläche ist einfacher, jede Rolle sieht nur noch, was sie braucht. Neu sind außerdem Maßnahmen über mehrere Teams, Kaderplanung, Leistungsdiagnostik nach Altersklassen und der Mailversand über Microsoft 365 ohne Passwort. **Vor dem Update** den Abschnitt „Update von v0.9.0“ in [docs/Betrieb.md](docs/Betrieb.md) lesen: Sechs Migrationen laufen, eine davon löscht Angaben zur Spielfähigkeit ohne Einwilligung.

### Neu
- Einfachere Navigation: Eltern und Spieler haben vier Einträge (Termine, Kalender, Mitteilungen, Team), der Trainerstab sieben plus die Sammelseite „Verein“ für alles, was verwaltet wird. **Leistung** bündelt Tests, Wellness, Belastung, Gesundheit und Video eines Teams. Alte Links gelten weiter, die Suche findet Seiten auch unter ihrem früheren Namen.
- Termine: oben steht „Für dich zu tun“ (Einwilligungen, Fragebögen, ungelesene Mitteilungen), dann der nächste Termin groß, darunter die Wochen. Familien mit mehreren Kindern filtern nach Kind.
- Zusagen ohne Netz: Die Antwort bleibt auf dem Gerät und geht raus, sobald wieder Netz da ist. Gibt es inzwischen eine neuere Antwort, gilt die neuere. Wer absagt und noch einen Helferdienst hat, bekommt einen Hinweis.
- Termin anlegen geht schneller: Eiszeiten des Teams setzen Tag, Uhrzeit und Halle mit einem Tipp, das Ende wandert mit dem Beginn mit.
- Terminseite: „In meinen Kalender“ lädt den Termin als Kalenderdatei, der Ort öffnet die Karte, die Zusagen nennen die Position. Ein Spiel von heute lässt sich direkt auf **Heute** live erfassen.
- **Mein Konto → Darstellung**: hell, dunkel oder wie das Gerät, dazu hoher Kontrast. Die Wahl gilt nur für dieses Gerät.
- Maßnahmen über mehrere Teams (#93): Lehrgang, Turnier oder Fahrt mit Zeitraum, Teilnehmern aus mehreren Teams, eigenen Terminen und Aufgabenliste (Verantwortliche, Fälligkeit, Status). Eltern sagen für ihr Kind zu.
- Kaderplanung (#94): Saisonwechsel als Entwurf speichern und über Wochen planen, auch den Trainerstab der neuen Teams.
- Kaderliste als CSV (#95) mit Spaltenauswahl je Team oder Abteilung; heikle Spalten nur mit passendem Recht, jeder Export im Protokoll.
- Video II (#54): Zeichnen auf dem Standbild, Zeitlupe 0,1× und 0,25×, Einzelbild vor und zurück, zwei Videos im Vergleich.
- Video-Speicher S3 (#172): Videos wahlweise in einem S3-kompatiblen Speicher statt im Volume.
- Mailversand über Microsoft 365 ohne Passwort: über Microsoft Graph (`MAIL_TRANSPORT=microsoft-graph`) oder SMTP mit App-Token (`SMTP_OAUTH=microsoft`), angemeldet als App mit Recht nur für ein Postfach. Microsoft schaltet SMTP mit Passwort ab Ende Januar 2027 ab. Versand bei Microsoft 365 automatisch höchstens 30 Mails je Minute, sonst einstellbar mit `MAIL_MAX_PER_MINUTE`.
- Anforderungen an den Server (docs/Server-Anforderungen.md): Größen mit und ohne Video, Netz, Mail, Sicherung, Pflichten.
- Richtwerte je Altersklasse (M21 Teil A): Ziel- und Mindestwert je Test, Einstufung in drei Stufen (Ziel erreicht, Mindestwert erreicht, darunter), optional getrennt nach Feldspieler/Torhüter oder Bereich (z. B. Damen). Neue Übersicht „Richtwerte“ (Test × Altersklasse) unter „Tests“, Raster der Altersklassen je Verein. Das Alter zählt jetzt standardmäßig nach Jahrgang (Alter im Kalenderjahr des Saisonbeginns); „Alter am Testtag“ wie bisher ist als Einstellung wählbar.
- Körper- und Vitalwerte (M21 Teil B, Modul Standard aus): Körperfett, Muskelmasse, Ruhepuls, Blutdruck und höchster Puls im Spielerprofil, erst ab 14 Jahren und nur mit Einwilligung (unter „Mein Konto → Wellness und Belastung“). Sehen nur Spieler, Eltern und Trainerstab des Teams, jeder Lesezugriff im Protokoll; Widerruf löscht sofort, sonst nach zwei Jahren.
- Körpermaße: Sitzhöhe dazu, BMI als Anzeige ab 18. Zehn neue Testvorlagen (Sprünge, Einbeinsprung, Intervall-Ausdauerlauf, Kraft mit 3 Wiederholungen, Rumpfkette, Gleichgewicht, Sprunggelenk) und die Gruppen Kraft sowie Gleichgewicht und Beweglichkeit.
- Testprogramme je Altersklasse: fünf mitgelieferte Vorschläge (änderbar, Kraft mit Zusatzgewicht erst ab U17); beim neuen Testtag ist das Programm vorgewählt, das zu den meisten Spielern im Team passt.
- Soll-Ist je Team (M21 Teil C) unter „Tests“: je Test wie viele Spieler Ziel, Mindestwert oder keins erreichen, Median, mittlerer Abstand zum Ziel und die Entwicklung über die letzten Testtage; Export als CSV (im Protokoll). Der Teamvergleich zeigt „Ziel erreicht x von y“. Unter „Richtwerte“ die Verteilung je Altersklasse im Verein (Median, mittlere Hälfte, mittlere 80 %, erst ab fünf Spielern) als Hilfe für eigene Richtwerte.

### Geändert
- Formulare in Verwaltung, Teamwechsel und Leistungstests öffnen erst auf Knopfdruck; der Saisonwechsel führt in Schritten. Fehlende Einwilligungen stehen als Zahl mit Filter statt als Hinweis in jeder Zeile.
- Nach der Anmeldung startet der Trainerstab auf **Heute**. „Braucht dich“ hebt dort nur noch Termine der nächsten 48 Stunden farbig hervor. Unterseiten haben einen Zurück-Link.
- Rechtsprüfung Video und Gesundheit (#33, #49): Für ein Team mit Spielern unter 14 lässt sich ein Video nur anlegen, wenn für alle diese Spieler die Video-Einwilligung vorliegt. Freigaben nur noch an Gruppen des eigenen Teams (bestehende Freigaben an andere Gruppen werden zurückgenommen). Video-Löschfrist Standard 6 statt 12 Monate, höchstens 12 statt 36. Die Spielfähigkeit lässt sich nur noch mit Gesundheits-Einwilligung setzen und sehen, der Widerruf löscht sie, alte Werte ohne Einwilligung entfernt die Migration und der Löschlauf. Der Einwilligungstext Gesundheit enthält die Schweigepflichtentbindung gegenüber der Physio.
- Gruppenvorlage „Physiotherapie“; „Sportliche Leitung“ sieht die Anwesenheit.
- Lange Empfängerlisten bei Mitteilungen sind eingeklappt; das Gesundheitsprotokoll fasst wiederholte Lesezugriffe zusammen.
- Fragebögen nach Training und Spiel nennen den Termin; der eigene Teamwechsel-Antrag weist darauf hin, dass eine andere Person entscheidet.

### Behoben
- Docker: Der Dienst `migrate` baute unnötig das Video-Image mit FFmpeg (rund 650 MB mehr), auch ohne Video.
- Dunkelmodus: Links in der Vereinsfarbe sind auch in Hinweis- und Warnkästen gut lesbar.
- Teams stehen in natürlicher Reihenfolge (U9 vor U20), Zusagen und Auswahllisten nach Nachname. Der Teamwechsel bietet keine Teams vergangener Saisons mehr an.
- Zahlenfelder nehmen Komma und Punkt an; „5,5“ wurde in Browsern mit englischer Sprache als 55 gespeichert.
- Ausschnitt aus einem Marker legte bei zweitem Klick einen doppelten Ausschnitt an.
- Helferdienste ohne Recht erzeugten einen Fehler in der Konsole; Upload-Fehler und Elternzugriff zeigen verständliche Meldungen.
- Testverein: keine Trainings an Feiertagen.
- Belastung: Kurz nach Mitternacht umfasste der Verlauf eines Spielers einen Tag zu viel.
- Ladefehler: Tests, Richtwerte, Erfassen, Maßnahmen, Fragebögen, Kader-Export und Eiszeiten zeigen eine Meldung mit „Erneut versuchen“ statt einer endlosen Ladeanzeige (#176, #177, #205–#207, #218).
- Live-Erfassung und Testwerte melden abgelehnte Einträge, statt „Alles gesendet“ anzuzeigen (#208).
- Kalender: Absagen im Monatsraster sind auch ohne Farbe erkennbar, Tage auf schmalen Handys groß genug zum Antippen; Kalenderdateien tragen das Datum des Vereins (#190, #191, #216).
- Neuer Termin: Eiszeit-Knöpfe nennen den Tag (#217). Die Verteilung im Verein zählt keine Testtage in der Zukunft (#213).
- Englische Oberfläche: Datumsangaben, Vorschlagsnamen und einige Hinweise waren noch deutsch (#209, #210).
- Abgelehnte Einträge lassen sich auch beim ausgefallenen Spiel ansehen und verwerfen. „Erneut versuchen“ behält die Testauswahl im offenen Formular, ein zweiter Abruf beim Erfassen löscht keine Eingabe, ein vertipptes Jahr im Trainerstab wird gemeldet statt verschluckt.

### Für Entwickler
- `papaparse` 5.7.1 behebt zwei Sicherheitslücken (Formeln in CSV-Exporten, hohe Rechenlast bei präparierten Dateien).
- Neue Bibliotheken (AGPL-3.0-kompatibel): `@azure/msal-node` (MIT), `@aws-sdk/client-s3` (Apache-2.0), `konva` und `react-konva` (MIT), `simple-statistics` (ISC, Median und Perzentile).
- Migrationen 0039 (Zeichnungen), 0040 (Maßnahmen), 0041 (Kaderplanung), 0042 (Video-Frist, Gruppenfreigaben, Spielfähigkeit ohne Einwilligung); neues Recht `measure:manage`, neues Modul `measures`.
- Neue E2E-Specs `massnahmen`, `richtwerte`, `vitalwerte`.
- Migrationen 0043 (Richtwerte mit Mindestwert, Position, Bereich; Altersbezug und Altersklassen je Verein) und 0044 (Kategorie `vital`, Präfix `vital_` reserviert, Tabellen `test_programs`, `test_program_metrics`, `vital_access_log`); neues Modul `vital`.

## [0.9.0] - 2026-12-20

Neunte Alpha-Version: die ganze App auf Deutsch und Englisch, dazu sechs neue Bereiche für die Leistungsseite: Fragebögen, Wellness, Belastung, Fitnessdaten aus Dateien, Gesundheit und Video. Fragebögen sind im Verein gleich eingeschaltet, alle übrigen neuen Bereiche Standard aus. Wellness, Belastung, Fitnessdaten und Gesundheit verarbeiten Gesundheitsdaten, Video filmt Kinder: vor dem Einschalten bei einem echten Verein sind die Prüflisten in `docs/datenschutz/` und eine volle Datenschutz-Folgenabschätzung nötig (#33, #49).

### Neu
- Sprache: Alle Seiten, Fehlermeldungen der API, Mails, Push-Texte und das Kalender-Abo gibt es jetzt auf Deutsch und Englisch. Jede Person wählt ihre Sprache unter **Mein Konto → Sprache**; Mails und Push gehen in dieser Sprache raus.
- Fragebögen: Der Trainerstab stellt dem Team Fragen (Skala, Zahl, Auswahl, Ja/Nein, Text), einmalig, täglich, wöchentlich oder nach Training und Spiel, auf Wunsch anonym (Ergebnis erst ab 3 Antworten). Eltern antworten für ihre Kinder, Spieler mit Konto selbst. Antworten mit Zahlen können als Messwert in den Wertekatalog gehen. Antworten werden 12 Monate nach dem Schluss des Durchgangs gelöscht.
- Grundtests Nachwuchs: Der Testkatalog hat neue Vorlagen, u. a. Unterarmstütz, Liegestütze im Takt, 300-m-Pendellauf auf und neben dem Eis (mit Tempo in m/s) und Technikbewertungen 1 bis 5. Mitgeliefert werden wie bisher keine Richtwerte.
- Wellness: täglicher Check-in mit sechs kurzen Fragen (Schlaf, Schlafdauer, Frische, Muskelkater, Stress, Stimmung). Nur mit Einwilligung, für Minderjährige ein Elternteil und nur mit Vereinsschalter; Widerruf löscht sofort. Spieler und Eltern sehen den eigenen Verlauf, der Trainerstab eine Tagesübersicht, die nur deutliche Abweichungen vom eigenen Mittel markiert.
- Belastung: Nach Training und Spiel fragt OpenHockey nach Anstrengung (0–10) und Minuten; daraus entstehen die Belastung der Einheit und das Verhältnis der letzten 7 zu den letzten 28 Tagen. Einwilligung wie bei Wellness.
- Fitnessdaten aus Dateien: Werte aus einer Uhr oder App (Trainingsminuten, Anstrengung, Belastung, Ruhepuls, Schlaf) lassen sich als CSV übernehmen, mit Vorschau und nur mit eigener Einwilligung (für Minderjährige wie bei Wellness nur mit Vereinsschalter). Die Datei selbst wird nicht gespeichert.
- Gesundheit: Verletzungen, Erkrankungen und Behandlungen nur mit Einwilligung und nur für Personen, denen der Admin das Recht ausdrücklich über eine Gruppe gibt (z. B. „Physio“); keine Standardrolle hat es, auch der Admin nicht. Der Trainerstab sieht nur die Spielfähigkeit. Jeder Lesezugriff anderer steht im Protokoll, das Spieler und Eltern sehen.
- Video: Spielvideos auf den eigenen Server hochladen (fortsetzbar, bis 16 GB), umwandeln, abspielen, Szenen mit Knöpfen markieren (auch aus dem Spielbericht), Ausschnitte schneiden, Wiedergabelisten, Kommentare und Freigaben an Spieler, das Team oder eine Gruppe des Vereins. Spieler markieren und persönlich teilen nur mit Einwilligung. Abspielen nur über kurzlebige signierte Links. Speicher je Verein (Standard 50 GB) und Löschfrist (Standard 12 Monate) stellt der Verein ein.

### Geändert
- Saisonwechsel übernimmt die Teilgruppen der Teams; Listen in Heute, Kalender und Kader nennen die Teilgruppe.
- Gestaltung der neuen Seiten an das Designsystem angeglichen (Dateiauswahl, Markerliste, leere Diagramme, Kommas statt Mittelpunkte, Überschriften in „Mein Konto“).
- Auf Englisch heißt „Mitteilungen“ jetzt „News“ (passt in die Leiste am Handy).

### Behoben
- Eine Skala mit Ende vor dem Anfang meldet jetzt genau das statt „2 bis 11 Stufen“.
- Die Ergebnisseite eines Fragebogens sprach den Trainer mit „Deine Antworten“ an.

### Für Entwickler
- Neue Bibliotheken (alle AGPL-3.0-kompatibel): `@tus/server`, `@tus/file-store`, `tus-js-client` (MIT), `hls.js` (Apache-2.0); FFmpeg als Programm im neuen Container `video-worker` (LGPL-Build). CI installiert `ffmpeg`.
- Sichtbare Texte stehen in `packages/shared/messages/de.json` und `en.json`; `apps/web/test/i18n-coverage.test.ts` prüft den Syntaxbaum, `apps/api/src/server-texts.test.ts` jede deutsche Servermeldung auf einen englischen Eintrag.
- Einwilligungen für sensible Zwecke laufen über `apps/api/src/sensitive-consent.ts` (Zwecke `wellness`, `load`, `fitness:csv`, `health`, `video`).
- Neue E2E-Specs: `frageboegen`, `wellness`, `belastung`, `fitnessdaten`, `gesundheit`, `video`.

### Update
- Von 0.8.1 mit `sudo scripts/update.sh v0.9.0`. Sechs Migrationen (`0033`–`0038`) legen nur Neues an; eigene Wertekatalog-Schlüssel `wellness_…`/`load_…` heißen danach `eigen_…`. Für Video `COMPOSE_PROFILES=video` in `.env` (siehe `docs/Betrieb.md`). Das Volume `videodata` gehört nicht zur Datenbanksicherung.

### Bekannte Einschränkungen
- Vor dem ersten echten Verein: rechtliche Prüfung (#33 Gesundheit, #49 Video, #1), volle DSFA für die neuen Bereiche und die Checkliste in `docs/Betrieb.md` auf dem echten Server. Push und Kalender-Abo sind noch nicht auf echten Geräten geprüft.
- Einzelne Fehlermeldungen beim Video-Upload selbst (tus) kommen nur auf Deutsch.
- Video: noch keine Zeichnungen im Bild und kein Kamera-Abgleich (Video II/III, später). Fitnessdaten nur per Datei, keine Kontoanbindung an Anbieter.
- `esbuild` über `drizzle-kit` meldet weiter einen Sicherheitshinweis (nur Entwicklung).

## [0.8.1] - 2026-12-20

Korrekturversion zu 0.8.0: die zwei vorgemerkten Hinweise aus dem Review der Leistungstests, ein größerer CSV-Import am Testtag und aktuelle Server-Bibliotheken. Keine Migrationen.

### Behoben
- Wer denselben Wert am Testtag oder in der Live-Erfassung ein zweites Mal korrigiert, während die erste Korrektur noch gesendet wird, bekommt keinen Konflikt mehr mit der eigenen Änderung. Die zweite Korrektur baut jetzt auf dem gerade gesendeten Stand auf.
- Auf Englisch heißt der Hinweis bei ausgeschaltetem Bereich jetzt „Fitness tests“ wie der Seitentitel, nicht mehr „Performance tests“.
- Der CSV-Import am Testtag nimmt wie die Web-App Dateien bis 1 MB an. Vorher lehnte der Server größere Dateien schon ab 100 kB ab.

### Geändert
- Die API läuft auf NestJS 11 mit Express 5, die Prüfung der Eingaben auf zod 4 (beides MIT). Damit ist der Sicherheitshinweis zu `@nestjs/core` 10 erledigt. Für Nutzer und Schnittstelle bleibt alles wie in 0.8.0: Die deutschen Fehlermeldungen nennen weiter das betroffene Feld, Zeiten ohne Sekunden (`2026-12-20T18:00+01:00`) und Zeitzonen ohne Doppelpunkt (`+0100`) werden weiter angenommen, eine Zeit ganz ohne Zeitzone gibt eine verständliche Meldung statt eines Serverfehlers, ein fehlendes Auswahlfeld heißt wieder „Pflichtfeld fehlt“, und eine Anfrage ganz ohne Inhalt nennt die fehlenden Felder.
- `postcss` in der Web-App auf 8.5.35 angehoben (MIT), die mit Next.js gelieferte 8.4.31 hatte bekannte Sicherheitshinweise.

### Für Entwickler
- Zeitangaben in Schemas prüft die gemeinsame Regel `isoDateTime()` in `packages/shared/src/schemas.ts`, nicht `z.string().datetime()` (zod 4 verlangt dort Sekunden und `+01:00`).
- Neuer Test `apps/api/src/zod-errors.test.ts` sichert die deutschen Fehlertexte ab.
- Die Weiterleitung an Better Auth nutzt die Express-5-Schreibweise `/api/auth/{*splat}`.

### Update
- Von 0.8.0 mit `sudo scripts/update.sh v0.8.1`. Keine Migration, keine neuen Einstellungen.

### Bekannte Einschränkungen
- Wie bei 0.8.0: Englisch gilt erst für einen Teil der Oberfläche, Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft, und vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- `esbuild` über `drizzle-kit` meldet noch einen Sicherheitshinweis; das betrifft nur die Entwicklung, nicht den Betrieb.

## [0.8.0] - 2026-12-19

Achte Alpha-Version: Leistungstests (M16) und Englisch als zweite Sprache. Der Trainerstab führt einen Testkatalog, legt Testtage an, erfasst die Ergebnisse am Handy oder per CSV und sieht Verlauf und Teamvergleich; der Verein trägt eigene Richtwerte ein. Größe und Gewicht stehen als Verlauf mit Datum im Spielerprofil. Anmeldung, Navigation und die Übersicht von „Mein Konto“ gibt es jetzt auch auf Englisch, jede Person wählt ihre Sprache selbst.

### Neu
- M16 Testkatalog: Unter **Tests** stehen typische Eishockey-Tests (Eis, Athletik, Ausdauer) als Vorlage. Wer den Wertekatalog pflegen darf, legt eigene Tests mit Einheit, Zahl der Versuche, Zählregel („bester Versuch“, „Mittel“ …) und einem Wertebereich gegen Tippfehler an, benennt um oder blendet aus.
- M16 Testtage: Der Trainerstab legt je Team einen Testtag mit den gewünschten Tests an und erfasst die Versuche am Handy, ein Spieler nach dem anderen. Ohne Netz bleiben die Werte auf dem Gerät und gehen beim nächsten Netz raus. Ändern zwei Geräte denselben Versuch, gewinnt keines still: der ältere Stand wird abgelehnt und angezeigt. Ein abgeschlossener Testtag nimmt keine Eingaben mehr an, bis er wieder geöffnet wird.
- M16 CSV: Zu jedem Testtag gibt es eine CSV-Vorlage zum Herunterladen, Ausfüllen und Hochladen mit Vorschau. Vorhandene Werte werden nur mit dem Haken „überschreiben“ ersetzt.
- M16 Verlauf im Profil: Im **Spielerprofil** zeigt der Abschnitt „Leistungstests“ je Test den letzten gezählten Wert, die Veränderung zum vorherigen Testtag und den Verlauf als Diagramm mit Tabelle.
- M16 Teamvergleich: Im **Teamvergleich** (bei **Tests**) sieht der Trainerstab den letzten Wert je Spieler und Test oder die Veränderung zwischen zwei Testtagen, mit Teammittel und Spannweite.
- M16 Sicht für Spieler und Eltern: Sie sehen standardmäßig nur die eigenen Testergebnisse. Der Trainerstab kann je Team freigeben, dass sie die Ergebnisse des ganzen Teams sehen; Körpermaße anderer sind nie sichtbar.
- M16 Richtwerte: Der Verein trägt im Testkatalog je Test und Altersspanne eigene Richtwerte ein, mitgeliefert werden keine. Profil und Teamvergleich zeigen dann „Richtwert erreicht“ oder „nicht erreicht“ nach dem Alter am Testtag; bei fremden Spielern erscheint dieses Urteil nicht.
- M16 Körpermaße: Größe und Gewicht stehen im Spielerprofil als Verlauf mit Datum statt als einzelner Wert (weiter nur mit dem Vereinsschalter). Die bisherigen Werte übernimmt das Update als ersten Eintrag.
- M16 Rechte: Neue Aktionen `test:manage` (Testtage anlegen, ändern, abschließen), `test:record` (Ergebnisse erfassen, CSV) und `test:view` (Ergebnisse sehen). Trainerstab und Admin haben alle drei, Betreuer erfassen und sehen, Kaderverantwortliche sehen; alle über Gruppen vergebbar. Testkatalog und Richtwerte pflegt, wer `metric:manage` hat. Neuer Bereich „Leistungstests“ in den **Einstellungen** unter „Bereiche“ (Standard an).
- Mehrsprachigkeit: OpenHockey gibt es auf Deutsch und Englisch. Die Sprache gehört zum Konto und gilt auf allen Geräten (unter **Mein Konto** bei „Sprache“). Vor der Anmeldung gilt die Wahl auf der Anmeldeseite oder die Sprache des Browsers, und wer auf der Anmeldeseite wählt, nimmt die Sprache beim Anmelden ins Konto mit. Datum und Zahlen erscheinen im Format der gewählten Sprache. Einträge des Vereins (Teamnamen, Mitteilungen, Wertekatalog) werden nicht übersetzt.
- Neue Abhängigkeiten: `uplot` 1.6.32 (MIT) für die Verlaufsdiagramme, `next-intl` 4 und `use-intl` 4 (beide MIT) für die Übersetzungen, `@formatjs/icu-messageformat-parser` (MIT) zum Prüfen der Sprachdateien in den Tests.
- API: `GET|POST /tests/catalog`, `PATCH /tests/catalog/:key`, `GET /teams/:teamId/test-days`, `POST /test-days`, `GET|PATCH|DELETE /test-days/:id`, `PUT|DELETE /test-days/:id/results/:playerId/:key/:attempt`, `GET /test-days/:id/template`, `POST /test-days/:id/import/preview`, `POST /test-days/:id/import`, `GET|POST /players/:id/body`, `DELETE /players/:id/body/:measurementId`, `GET /players/:id/tests`, `GET /teams/:id/tests`, `GET|PUT /teams/:id/test-settings`, `PUT /tests/catalog/:key/targets`. `PATCH /me/settings` nimmt `locale` an; `GET /me` liefert `locale` und je Team `canViewTests` und `canManageTests`.

### Geändert
- Die Seitenleiste zeigt **Tests** als eigenen Eintrag, sobald der Bereich eingeschaltet ist.
- Wertekatalog der Spiele und Statistik zeigen nur Werte aus Spielen; Testwerte und Körpermaße lassen sich dort nicht als Spalte oder in Formeln wählen.
- Neue Konten starten in der Sprache der Person, die eingeladen hat.

### Behoben
Funde aus der Qualitätsprüfung (`/qa`) der Leistungstests, noch vor dem Release behoben:
- Teamvergleich zweier Testtage: Unter der Tabelle stehen jetzt „Mittlere Veränderung“ und „Spannweite der Veränderung“ mit Vorzeichen statt Teammittel und Spannweite der Werte.
- Am Handy steht in den Tabellen statt „Richtwert nicht erreicht“ ein kurzes Wort, das ganze Urteil bleibt für Bildschirmleser und als Tooltip; vorher wurde jede Spalte zu breit.
- Ist der Bereich „Leistungstests“ ausgeschaltet, nennen Testtag, Erfassen und Vergleich den Grund wie bei Spielen und Training, statt „Testtag nicht gefunden“ oder endlos „Lädt …“.
- Die Warteschlange für Werte ohne Netz nimmt Einträge, die während des Sendens dazukommen, im selben Lauf mit (auch bei der Live-Erfassung); vorher stand „2 Werte warten auf das Senden“ trotz Netz bis zu 10 Sekunden.
- Ein neuer Testtag schlägt das heutige Datum in der Zeitzone des Vereins vor, nicht in UTC (vorher kurz nach Mitternacht der Vortag).
- Beim Ausschalten von Größe und Gewicht zählt die Meldung die betroffenen Spieler, nicht die einzelnen Einträge.

### Datenschutz
- Beim Anonymisieren eines Spielers (nach Austritt und 12 Monaten Archiv) werden Testergebnisse und Körpermaße gelöscht, nicht am anonymisierten Spieler behalten: anders als bei Spielen hängt kein Teamergebnis daran. Die Auskunft nennt sie mit Test oder Maß und Datum. Das Löschkonzept beschreibt Werte und Messungen als eigenen Kernbereich.
- Verarbeitungsverzeichnis (neuer Abschnitt Leistungstests), Datenschutzhinweise-Vorlage und Löschkonzept nennen Testergebnisse, Teamschalter und Richtwerte. Die Schwellwertprüfung zur Datenschutz-Folgenabschätzung zählt die Leistungstests zum Grenzfall „Bewerten oder Einstufen“: Werte je Kind über Jahre und ein Richtwert-Urteil. Die Empfehlung einer schlanken Folgenabschätzung vor dem Einsatz mit echten Spielern gilt damit auch hier, sonst den Bereich „Leistungstests“ ausschalten.

### Für Entwickler
- Sichtbare Texte gehören in `packages/shared/messages/de.json` und `en.json` (siehe `docs/Mehrsprachigkeit.md`); Datum und Zahlen über `appLocale()`. `apps/web/test/i18n-coverage.test.ts` meldet feste Texte in schon umgestellten Dateien.
- Testumgebung auf vitest 4.1 und vite 8.4 angehoben.
- Neue E2E-Spec `leistungstests.spec.ts` (Testtag, Erfassen ohne Netz, Vergleich, Eltern, Bereich aus) und `apps/web/test/outbox.test.ts` für die Warteschlange.
- Der Token der CI-Workflows darf nur noch lesen, auch bei Pull Requests aus Forks.

### Update
- Von 0.7.1 mit `sudo scripts/update.sh v0.8.0`. Die Migrationen `0031` und `0032` laufen von selbst; `0031` übernimmt Größe und Gewicht als ersten Verlaufseintrag, `0032` legt Teamschalter und Richtwerte an. Die Schlüssel `test_…` und `body_…` sind ab jetzt für Vorlagen reserviert; hat ein Verein schon einen eigenen Statistikwert mit so einem Schlüssel, bricht die Migration mit einer Meldung ab. Einzelheiten und Rollback in `docs/Betrieb.md` unter „Update von v0.7.1“.

### Bekannte Einschränkungen
- Zwei kleine Hinweise aus dem Review der Qualitätsprüfung folgen in 0.8.1: Korrigiert man denselben Wert ein zweites Mal, während die erste Korrektur noch gesendet wird (Erfassen und Live), meldet OpenHockey fälschlich einen Konflikt mit der eigenen Änderung; auf Englisch heißt der Hinweis bei ausgeschaltetem Bereich noch „Performance tests“ statt „Fitness tests“.
- Englisch gilt bisher für Anmeldung, Passwort vergessen, Einladung, Navigation, die Übersicht von „Mein Konto“ mit der Sprachwahl, die allgemeinen Meldungen der Oberfläche sowie Verlauf, Teamvergleich und Richtwerte der Leistungstests. Die übrigen Seiten (auch Testtage und Erfassen), Fehlermeldungen des Servers, Mails, Push-Meldungen und das Kalender-Abo sind noch deutsch und folgen schrittweise.
- Weiter wie bei 0.7.1: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.

## [0.7.1] - 2026-12-19

Korrekturversion zu 0.7.0 mit den Funden aus der Qualitätsprüfung von Spielen und Statistik und überarbeiteten Datenschutzunterlagen. Keine Migrationen, keine neuen Abhängigkeiten.

### Behoben
- Wer einen schon vergangenen Termin nachträglich korrigiert (z. B. Uhrzeit oder Ort nachgetragen), schickt keine „Geändert“-Mails mehr an Eltern und Spieler, wie schon beim Nachtragen vergangener Termine.
- Spielbericht: Eltern und Spieler, die nur die Werte des eigenen Kindes sehen, lesen bei einem Tor jetzt „Vorlage: …“, wenn ihr Kind die Vorlage gegeben hat. Vorher stand dort nur der Spielstand, weil der Torschütze nicht angezeigt werden darf.
- Statistik: Die Tabelle „Tore je Abschnitt“ beschriftet Drittel und Verlängerung wie der Spielbericht, statt die Verlängerung als „4“ zu zeigen. `GET /teams/:id/stats` liefert dafür `regularPeriods` (bei Spielen mit unterschiedlicher Drittelzahl bleibt es bei der Nummer).

### Datenschutz
- Die Schwellwertprüfung zur Datenschutz-Folgenabschätzung bewertet jetzt auch Spiele und Statistik: Die Spielstatistik einzelner Kinder und Jugendlicher ist ein Grenzfall „Bewerten oder Einstufen“. Vor dem ersten Einsatz mit echten Spielern empfiehlt sie eine schlanke Folgenabschätzung für diesen Bereich, oder der Verein schaltet „Spiele und Statistik“ in den **Einstellungen** unter „Bereiche“ aus.
- Die technischen und organisatorischen Maßnahmen nennen für Spiele und Statistik, dass Gegner nur als Rückennummer erfasst werden, Namen nur nach Freigabe durch den Trainerstab sichtbar sind und Offline-Einträge bis zum Senden im Browser liegen. Verarbeitungsverzeichnis und Löschkonzept beschreiben die Spielereignisse ohne Verweis auf interne Bauabschnitte.

### Update
- Von 0.7.0 mit `sudo scripts/update.sh v0.7.1`. Keine Migration, bestehende Daten ändern sich nicht.

### Bekannte Einschränkungen
- Weiter wie bei 0.7.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.

## [0.7.0] - 2026-12-18

Siebte Alpha-Version: Spiele und Statistik (M15) und die überarbeitete Oberfläche. Der Trainerstab legt Wettbewerbe und Spiele an, stellt die Reihen auf, erfasst das Spiel live an der Bande, auch ohne Netz, und bekommt Spielbericht und Statistik nach den im Eishockey üblichen Werten. Die Navigation ist auf sechs Kerneinträge mit einer neuen Startseite **Heute** reduziert, Kader, Spielerprofil, Mein Konto, Einstellungen und Verwaltung sind neu gestaltet, und der Trainerstab kann Familien ohne Antwort von Hand erinnern.

### Neu
- M15 Wettbewerbe und Spiele: Unter **Spiele** legt der Trainerstab Wettbewerbe an (Liga, Pokal, Turnier, Freundschaftsspiel) und an einem Spiel-Termin das Spiel mit Gegner, Heim oder Auswärts und Ergebnis; ein Turnier-Termin kann mehrere Spiele haben. Die Übersicht zeigt alle Spiele je Team und Wettbewerb.
- M15 Aufstellung: Reihen und Torhüter, vorbelegt aus den Zusagen und aus Teilgruppen wie „1. Reihe“. Aufstellen lässt sich nur, wer zum Termin eingeladen ist.
- M15 Live-Erfassung an der Bande: Tor mit Vorlagen, Schuss, geblockter Schuss, Bully, Strafe (auch gleichzeitige Strafen und Matchstrafe), Torhüterwechsel und eigene Zählwerte; der Gegner nur als Rückennummer. Ohne Netz bleiben die Einträge auf dem Gerät und gehen beim nächsten Netz raus, ein altes Handy überschreibt keine spätere Korrektur. Bis 24 Stunden nach Spielende nimmt die Live-Seite Nachgesendetes an, danach korrigiert der Trainerstab im **Spielbericht**.
- M15 Statistik: Werte für Feldspieler, Torhüter und Team nach den im Eishockey üblichen Definitionen (u. a. Tore, Vorlagen, Plus/Minus, Strafminuten, Überzahl und Unterzahl, Gegentorschnitt, Fangquote, Siege, Unentschieden, Niederlagen nach Verlängerung oder Penaltyschießen). Je Team legt der Trainerstab fest, was erfasst und angezeigt wird und ob Spieler und Eltern alle Namen sehen oder nur das eigene Kind (Standard). Im Spielerprofil stehen die Werte des Spielers als Zahlenfelder.
- M15 Wertekatalog: Admins legen eigene Werte an, benennen um oder blenden aus; die Standardwerte lassen sich nicht umdefinieren. Der Katalog ist die gemeinsame Grundlage für spätere Tests und Leistungsdaten.
- M15 Spielplan per CSV: Wer Spiele pflegen und Termine anlegen darf, lädt einen Spielplan hoch (`datum`, `uhrzeit`, `gegner`, optional `heim`, `halle`, `ende`, `wettbewerb`, `spielnummer`), mit Vorschau vor dem Anlegen. Dieselbe Datei ein zweites Mal legt nichts doppelt an. Der Import läuft über einen austauschbaren Adapter, Verbandsdaten folgen, sobald ein Verein einen Zugang hat.
- M15 Rechte: Neue Aktionen `game:manage`, `game:record` (auch Betreuer), `stats:view` und `metric:manage`, alle über Gruppen vergebbar. Neuer Bereich „Spiele und Statistik“ in den **Einstellungen** unter „Bereiche“ (Standard an).
- Navigation und **Heute**: Sechs Kerneinträge statt einer langen Liste. Wer Termine plant oder den Kader verwaltet, startet auf **Heute** mit dem, was heute ansteht („x von y dabei“), und unter „Braucht dich“ offenen Antworten, freien Diensten und Ausfällen. Eltern, Spieler und Betreuer starten auf **Termine**.
- **Familien erinnern**: Am Termin erinnert der Trainerstab von Hand alle Familien, die noch nicht geantwortet haben, einmal in 12 Stunden je Termin. Danach zeigt der Termin, wann erinnert wurde und ab wann es wieder geht; die Meldung nennt auch Kinder ohne Elternkonto.
- **Mein Konto** als Übersicht mit eigenen Unterseiten für Benachrichtigungen, Kontaktdaten, Kalender-Abo, Eltern-Zugriff und Meine Daten.
- Neue Abhängigkeit: `idb-keyval` 6.3.0 (Apache-2.0) für die Warteschlange der Live-Erfassung im Browser.
- API: `GET|POST /teams/:id/competitions`, `PATCH /competitions/:id`, `GET /teams/:id/games`, `POST /teams/:id/games/import`, `GET|POST /events/:id/games`, `PATCH|DELETE /games/:id`, `GET|PUT /games/:id/lineup`, `GET /games/:id/lineup/suggestion`, `GET /games/:id/roster`, `GET /games/:id/events`, `PUT|DELETE /games/:gid/events/:id`, `POST /games/:id/status`, `GET|POST /metrics`, `PATCH /metrics/:key`, `GET /teams/:id/stats`, `GET /players/:id/stats`, `GET|PUT /teams/:id/stat-settings`, `POST /events/:id/remind`. `GET /events/:id` liefert für den Trainerstab `remindedAt` und `remindCooldownHours`.

### Geändert
- Kader als Spielerbogen mit Rückennummer, Spielerprofil mit Trikotzahl im Kopf.
- Einstellungen und Verwaltung mit Seitenverzeichnis am Rechner; Aufzählungen mit Kommas statt Mittelpunkten.
- Termine und Zusagen neu gestaltet: „Offen“ als hohler Ring, die Gruppe heißt wie die Zahl darüber, Seitentitel „Termine“ passend zum Tab.
- Speichern ist in allen Einstellungen, bei Kontaktdaten, Lizenzen und Einwilligungstext erst nach einer Änderung aktiv.
- Mein Konto nennt beim Kalender-Abo, wenn der Verein es nicht freigegeben hat.

### Datenschutz
- Spielwerte stehen mit Namen bis zum Austritt aus dem Verein und werden mit dem 12-Monats-Archiv anonymisiert. Die Auskunft nennt Aufstellungen, Spielereignisse mit Rolle und Messwerte; beim Anonymisieren bleiben vergangene Spiele am anonymisierten Spieler, damit Ergebnis und Teamzahlen stimmen, Aufstellungen künftiger Spiele werden gelöscht. Offline-Einträge der Live-Erfassung liegen bis zum Senden im Browser des Geräts, Spieler nur als ID. Löschkonzept, Verarbeitungsverzeichnis und Datenschutzhinweise-Vorlage nennen die Namensfreigabe für Statistik und Spielbericht.

### Behoben
- Ein unverändert gespeicherter Einwilligungstext erhöhte die Version, dadurch galten alle bisherigen Einwilligungen als fehlend. Die Version steigt jetzt nur bei einer echten Änderung.
- „Familien erinnern“ meldete „alle haben geantwortet“, obwohl nur Kinder ohne Elternkonto offen waren.
- Die Seite „Eltern-Zugriff“ unter Mein Konto war ohne eigenen Spieler eine leere Seite; jetzt steht dort ein Hinweis.
- Spiele zählten für Spieler mit Ereignis nicht, wenn die Aufstellung fehlte oder nur Torhüter enthielt.
- Die Anzahl der Spiele je Wettbewerb stand immer auf 0.
- Teamtabellen und der Ansichtsumschalter waren am Handy schwer lesbar, „Aufstellung bearbeiten“ passte nicht auf 320-px-Handys.
- Live-Erfassung: Auswahl nur aus der Aufstellung, Spielzeit höchstens bis zum Ende des Abschnitts, Warteschlange auch nach erneutem Öffnen, Anzeigetafel am Handy, Penaltyschießen im Bericht; das Nachsenden derselben Korrektur nach verlorener Antwort ist kein Konflikt mehr.
- Kein doppelter Wettbewerb mit gleichem Namen, Turnierspiele nur im Zeitraum des Termins.
- Name, Mein Konto und Abmelden bleiben unten in der Seitenleiste sichtbar.

### Update
- Von 0.6.1 mit `sudo scripts/update.sh v0.7.0`. Vier Migrationen (`0027` bis `0030`) laufen von selbst, bestehende Daten ändern sich nicht (Hinweise in `docs/Betrieb.md`).

### Bekannte Einschränkungen
- Weiter wie bei 0.6.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.

## [0.6.1] - 2026-12-17

Korrekturversion zu 0.6.0 mit den Funden aus der Qualitätsprüfung von Training und Gruppenrechten. Keine Migrationen, keine neuen Abhängigkeiten.

### Behoben
- Trainingsbericht am Handy: Die Namensspalte brach nach jedem Buchstaben um und war kaum lesbar. Namen stehen jetzt in einer Zeile, die Tabelle lässt sich seitlich wischen.
- Eine Gruppe, die nur das Recht „Anwesenheit bestätigen“ (`attendance:record`) hat, konnte die Anwesenheit nicht bestätigen, weil die Liste am Termin erst mit `attendance:view` erschien. Jetzt reicht eines der beiden Rechte für die Liste am Termin; den Bericht sieht weiter nur, wer `attendance:view` hat.
- Gruppen → „Person aufnehmen“: Die Knöpfe in der Trefferliste nennen für Screenreader den Namen der Person („Anna Beispiel auswählen“ statt nur „Auswählen“).

### Dokumentation
- README mit eigenen Abschnitten zu Training (M13) und zu Abteilungen, Teilgruppen und Nominieren (M14), Links auf die Pläne M12 bis M14.
- Datenschutzhinweise-Vorlage und Verarbeitungsverzeichnis nennen Teamart, Teilgruppen, Nominierungen und wer die Anwesenheit sieht oder bestätigt, präzise nach Recht.
- E2E-Tests.md beschreibt den neuen Regressionstest für eine Gruppe nur mit `attendance:record`.

### Update
- Von 0.6.0 mit `sudo scripts/update.sh v0.6.1`, es läuft keine Migration. Von 0.5.0 direkt auf 0.6.1 gilt der Hinweis zu 0.6.0 (vier Migrationen `0023` bis `0026`).

## [0.6.0] - 2026-12-17

Sechste Alpha-Version: Training (M13) und Teams und Kader (M14). Der Trainerstab pflegt einen Übungskatalog, plant Einheiten am Termin, bestätigt die Anwesenheit (vorbelegt aus den Zusagen) und druckt einen Bericht je Team und Zeitraum. Vereine fassen Teams in Abteilungen mit eigenen Zuständigen zusammen, der Trainerstab hat Beginn und Ende, Spieler sind in einem Stammteam und optional in Zweitteams oder als Gast, und Teilgruppen wie „Torhüter“ sind Ziel für Termine, Trainingspläne und Mitteilungen.

### Neu
- M13 Übungskatalog: Neue Seite **Training** mit Übungen (Ablauf, Dauer, Schlagworte, „nur für mich“ oder für alle Trainer im Verein, Archiv). Eine Skizze je Übung (JPG, PNG oder WebP bis 5 MB) wird als WebP ohne Metadaten gespeichert. Übungen erscheinen in der Suche, private nur für die eigene Person.
- M13 Trainingspläne: Plan am Termin für das ganze Team, eine Teilgruppe oder einzelne Spieler, Vorlagen je Team oder für den ganzen Verein, Kopieren auf einen Termin, „für Spieler sichtbar“ (ohne die Liste der anderen Spieler). Titel und Dauer bleiben im Plan erhalten, auch wenn die Übung später geändert wird.
- M13 Anwesenheit: Am Termin, ab Beginn und nicht bei Absage, vorbelegt aus Zusagen und Ausfallmeldungen; der Trainerstab inklusive Betreuer bestätigt (anwesend, entschuldigt, unentschuldigt), Gäste aus anderen Teams lassen sich ergänzen. Jeder Spieler braucht eine Angabe, nichts wird still als „unentschuldigt“ gespeichert.
- M13 Bericht: Auf **Training** → „Bericht“ je Team und Zeitraum: Trainings, geplante Stunden, je Spieler anwesend, entschuldigt, unentschuldigt, nicht erfasst und Quote. „Drucken“ ergibt eine helle Druckansicht, auch als PDF über den Browser.
- M13 Rechte: Neue Aktionen `training:plan`, `attendance:record` und `attendance:view`, alle über Gruppen vergebbar. Neuer Bereich „Training“ unter **Einstellungen** → „Bereiche“ (Standard an).
- M14 Abteilungen: Unter **Stammdaten** → Teams legen Admins Abteilungen an (z. B. Nachwuchs, Leistung), ordnen Teams zu, sortieren und archivieren sie. Stammdaten, Kalender, Kader und alle Teamauswahlen sind danach gruppiert. Eine Gruppe kann für eine Abteilung gelten; ihre Rechte gelten dann in allen Teams der Abteilung, auch in später zugeordneten.
- M14 Trainerstab mit Zeitraum: Beginn und optionales Ende je Eintrag. Ein späterer Beginn ist „geplant“ und gibt erst ab dann Rechte, offene Einladungen stehen als „eingeladen“ im Stab. Herausnehmen beendet den Eintrag, er bleibt unter „Früher im Trainerstab“ sichtbar. Der Saisonwechsel übernimmt Ende und geplanten Beginn.
- M14 Teilgruppen: Im **Kader** legt der Trainerstab Teilgruppen an (z. B. Torhüter, Gruppe A). Termine und Mitteilungen gehen an eine Teilgruppe, der Trainingsplan übernimmt sie als Spielerliste. Spieler und Eltern sehen nur die eigene Teilgruppe, ohne fremde Namen. Neue Mitglieder bekommen eine Nachricht mit der Zahl der kommenden Termine der Teilgruppe.
- M14 Stammteam, Zweitteam, Gast: Jede Teamzugehörigkeit hat unter **Stammdaten** eine Art, eine Position im Team und die Wahl „alle Termine“ oder „nur nominierte Termine“. Höchstens ein Stammteam gleichzeitig.
- M14 Nominieren: Am Termin holt der Trainerstab weitere Spieler aus dem Team dazu, sie bekommen eine Einladung. Zurücknehmen gibt Zusage und Mitfahrt frei.
- API: `GET|POST /exercises`, `GET|PUT /exercises/:id`, `POST /exercises/:id/archive`, `GET|PUT|DELETE /exercises/:id/image`, `GET /teams/:id/training-plans`, `GET /events/:id/training-plans`, `POST /training-plans`, `GET|PUT|DELETE /training-plans/:id`, `POST /training-plans/:id/copy`, `GET|PUT /events/:id/attendance`, `GET /events/:id/attendance/guests`, `GET /teams/:id/training-report`, `GET|POST /areas`, `PATCH /areas/:id`, `DELETE /teams/:id/staff-entries/:entryId`, `PATCH /teams/:id/members/:playerId`, `GET|PUT /events/:id/nominations`, `GET|POST /teams/:id/subgroups`, `PATCH|DELETE /subgroups/:id`. `/me` liefert je Team `canPlanTraining`, `canRecordAttendance`, `canViewAttendance` und den Namen der Abteilung.
- Neue Abhängigkeit: `sharp` 0.35.6 (Apache-2.0, enthält libvips unter LGPL-3.0-or-later) für die Skizzen an Übungen.

### Geändert
- Spieler und Eltern sehen nur noch Termine, zu denen ihr Kind (bzw. sie selbst) eingeladen ist: auf der Terminseite, unter „Termine“, im Kalender, im Kalender-Abo, in der Suche, in Teamlisten, Fahrten und Diensten. Trainerstab, Gruppen mit Rechten und Admins sehen weiter alle. Eine Regel „eingeladen“ gilt für Zusagen, Mitfahrten, Mails und Push, Erinnerungen, Anwesenheit, Kaderzahlen und Spielerprofil.
- Ändert der Trainerstab die Mitglieder einer Teilgruppe oder stellt eine Zugehörigkeit auf „nur nominierte Termine“, fallen Zusagen und Mitfahrten zu kommenden Terminen weg, zu denen der Spieler nicht mehr eingeladen ist.
- Bestehende Daten nach dem Update: Überlappende Teamzugehörigkeiten werden Zweitteam mit „alle Termine“, der vorhandene Trainerstab beginnt höchstens am Saisonstart. Für Nutzer ändert sich dadurch nichts.
- Die Terminseite fragt die Anwesenheit nur ab, wenn die Person sie sehen darf (vorher 403 in der Browser-Konsole bei Eltern und Spielern).

### Datenschutz
- Anwesenheit mit Namen bleibt 24 Monate, danach löscht der Löschlauf die Namen; die Zahlen am Termin bleiben. Nach Ablauf der Frist lässt sich die Anwesenheit nicht mehr ändern (409).
- Auskunft und Anonymisieren umfassen Anwesenheit, Zuordnung zu Trainingsplänen, Teilgruppen und Nominierungen. Löschkonzept, Verarbeitungsverzeichnis, Datenschutzhinweise-Vorlage und DSFA-Schwellwert sind ergänzt. Auf Skizzen sollen keine Personen zu erkennen sein.
- Anmelden und „Neues Passwort“ senden immer per POST. Vorher landeten E-Mail und Passwort in der Adresszeile, wenn jemand bei langsamem Netz vor dem Laden der Seite auf „Anmelden“ drückte.

### Behoben
- Anwesenheit am Handy: „Unentschuldigt“ war abgeschnitten und nur per seitlichem Wischen erreichbar.
- Ein Bericht mit einem Datum, das es nicht gibt (z. B. 30. Februar), ergab einen Serverfehler statt einer Meldung.
- Im Bericht stand ein Gast, der nur gefehlt hatte, als Zeile mit lauter Nullen.
- Eine doppelte Planpunkt-ID fasste zwei Punkte still zusammen; jetzt kommt eine Fehlermeldung.
- Der Überblick nennt „Termine mit Anwesenheit“ statt „Trainings“, weil Spiele mitzählen.
- Ein Co-Trainer konnte einen Plan mit einer privaten Übung des Cheftrainers nicht speichern.
- Neue Teilgruppenmitglieder bekamen je kommendem Termin eine eigene Mail und Push; jetzt eine Nachricht pro Konto mit der Zahl der Termine, Geschwister zusammengefasst.
- Eltern konnten über `GET /teams/:id/events` alle Termine des Teams sehen; Fahrten und Dienste prüfen über ihre ID dieselbe Sicht wie der Termin.

### Bekannte Einschränkungen
- Weiter wie bei 0.5.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- Der Saisonwechsel übernimmt Teilgruppen noch nicht; sie müssen in der neuen Saison neu angelegt werden.
- Listen (Termine, Kalender, Kader, Start) zeigen nicht, dass ein Termin nur für eine Teilgruppe ist; das steht nur auf der Terminseite.
- Wer von „nur nominierte“ auf „alle Termine“ wechselt, bekommt keine Nachricht über die nun sichtbaren Termine.
- Wird eine Nominierung zurückgenommen, bleiben eingetragene Helferdienste des Spielers bestehen.
- Im Trainingsbericht zählen Spiele bei der Quote mit, und Gäste zählen nur, wenn sie anwesend waren.
- Vier Migrationen (`0023` bis `0026`), sie laufen beim Update von selbst. Update von 0.5.0 mit `sudo scripts/update.sh v0.6.0`.

## [0.5.0] - 2026-12-16

Fünfte Alpha-Version: Mitteilungen und Abstimmungen (M12) und alles, was vor dem ersten echten Verein noch offen war. Trainerstab und Verein schreiben ihren Teams, Gruppen oder dem ganzen Verein direkt in OpenHockey, hängen eine Abstimmung an (auch wirklich anonym) und sehen, wer die Nachricht geöffnet hat. Dienste wie das Kampfgericht gehören einer Gruppe und werden über Teamgrenzen besetzt, die Suche findet Teams, Termine, Spieler, Personen und Mitteilungen. Dazu kommen kürzeste Löschfristen mit einem automatischen Löschlauf, ein Archiv für Konten nach dem Vereinsaustritt und die Vorbereitung auf die Veröffentlichung des Quellcodes.

### Neu
- M12 Mitteilungen: Neue Seite **Mitteilungen**. Der Trainerstab (Cheftrainer, Co-Trainer, Teammanager) schreibt an seine Teams, Admins an Teams, Gruppen oder den ganzen Verein; andere bekommen das Recht „Mitteilungen und Abstimmungen senden“ über eine Gruppe. Vor dem Senden steht die Zahl der Empfänger. Empfänger bekommen eine E-Mail mit dem Text und, wenn eingeschaltet, eine Push-Meldung ohne Inhalt. Links im Text sind klickbar (nur `http`, `https`, `mailto`). Absender und Admins sehen „x von y geöffnet“ und auf Knopfdruck die Namen. Zurückziehen löscht die Mitteilung samt Abstimmung sofort. Ungelesene zeigt eine Zahl in der Navigation und ein Hinweis auf „Termine“. Neuer Bereich „Mitteilungen und Abstimmungen“ in den **Einstellungen** unter „Bereiche“ (Standard an).
- M12 Abstimmungen: An eine Mitteilung lässt sich eine Abstimmung hängen, mit einer oder mehreren Antworten und optional einer Frist. Bei Teams stimmen Eltern je Kind ab („Für Ben“), Spieler mit eigenem Konto selbst; bei Gruppen und Verein stimmt jedes Konto unter den Empfängern einmal. Offene Abstimmungen lassen sich bis zur Frist ändern, Absender und Admins sehen, wer was gewählt hat. **Anonyme** Abstimmungen speichern nur, wer teilgenommen hat, und je Antwort eine Zahl; die Stimme ist endgültig, das Ergebnis erscheint erst ab 3 Stimmen, auch für den Absender. 24 Stunden vor der Frist erinnert die App einmal alle, die noch nicht abgestimmt haben.
- M12 Dienste für Gruppen: Ein Helferdienst kann einer Vereins- oder Teamgruppe gehören (z. B. Kampfgericht oder Elternrat). Mitglieder sehen den Termin mit den Diensten ihrer Gruppe (ohne Zusagen und Fahrten) unter „Termine“, im Kalender und im Kalender-Abo, tragen sich ein, auch aus anderen Teams, und bekommen den Hinweis auf offene Dienste. Auf **Start** heißt der Link dann „Details und Dienste“.
- M12 Suche: Neue Seite **Suche** über Teams, Termine (ab 30 Tagen zurück), Spieler, Personen und Mitteilungen, höchstens 8 Treffer je Bereich. Sie zeigt nur, was die Person auch sonst sehen darf; E-Mail-Adressen sehen nur Admins.
- API: `GET|POST /announcements`, `POST /announcements/preview`, `GET /announcements/targets`, `GET /announcements/unread`, `GET|DELETE /announcements/:id`, `GET /announcements/:id/reads`, `POST /announcements/:id/vote`, `GET /events/:id/helper-groups`, `GET /search`; Helferdienste mit `groupId`, `/me` mit `unreadAnnouncements`, `/me/events` mit `access`. Neue Aktion `announcement:send` (über Gruppen vergebbar).
- Löschfristen: Ein stündlicher Löschlauf löscht das Audit-Log nach 12 Monaten, Nachweise (Löschung, Löschantrag, Auskunft, Einwilligung, Eltern-Zugriff, Konto gelöscht oder deaktiviert) und widerrufene Einwilligungen am Ende des dritten Folgejahres, beendete Ausfallmeldungen nach 30 Tagen und Mitteilungen 12 Monate nach dem Senden.
- Konto nach Vereinsaustritt: Ein Konto ohne Verein wird archiviert, die Startseite nennt das Datum. Nach 12 Monaten wird es deaktiviert, also anonymisiert wie bei „Konto löschen“. Wer vorher zurückkehrt, beendet das Archiv. Konten ohne Verein sehen keinen Kalender mehr.
- Erneutes Einladen einer Person, die ihr Passwort noch nicht gesetzt hat, erneuert die Einladung (Rollen sofort, neuer Link, höchstens eine wartende Mail) statt eine zweite anzulegen; das gilt auch für zwei Kinder derselben Person im CSV-Import.
- „Trainerstab ergänzen“ sucht Personen per Name oder E-Mail (50 Treffer, Hinweis bei mehr) statt in einer festen Liste mit 200.
- Unten auf jeder Seite steht „Quellcode (AGPL-3.0)“ mit Link (`SOURCE_URL`, Standard: dieses Repository). Die Docker-Images enthalten `LICENSE` und `THIRD_PARTY_LICENSES.txt`.
- Neue Abhängigkeit: `linkify-it` (MIT) für Links im Mitteilungstext.

### Geändert
- Saisonnamen sind je Verein eindeutig (ohne Groß- und Kleinschreibung); vorhandene Doppelte heißen nach dem Update „Name (2)“ (bzw. die nächste freie Zahl).
- Einladung: Die Rolle heißt kurz „Trainerstab“, die Erklärung steht als Hinweis darunter. Funktionen tragen die Gruppe im Text („Kasse (Vorstand)“).
- Ein nicht vergebbares Gruppenrecht nennt jetzt das Recht statt nur „Ungültige Auswahl“.
- „Konto löschen“ führt direkt zur Anmeldung mit Bestätigung (keine Fehlermeldung mit der beendeten Sitzung mehr).
- Spielerprofil: Eltern und Spieler kommen per „Zu Mein Konto“ zurück.
- `scripts/restore.sh` nimmt die Bestätigung auch per Pipe an, nennt bei Abbruch den Grund und wartet am Ende, bis alle Dienste bereit sind.
- Alle `package.json` tragen die Version aus `VERSION`, ein Test hält sie gleich.

### Datenschutz
- Konto löschen, Spieler anonymisieren und „Aus dem Verein entfernen“ räumen Lesebestätigungen und Stimmen ab (anonyme Zahlen bleiben ohne Bezug im Ergebnis). Die Auskunft nennt gesendete und geöffnete Mitteilungen und Abstimmungen, bei anonymen nur „teilgenommen“.
- Vorlagen ergänzt: Datenschutzhinweise (Rechtsgrundlagen, Pflichtangaben, Widerspruch, Push und Drittland, Kalender-Abo, Gruppen, Mitteilungen und Abstimmungen, Teil für Jugendliche), Verarbeitungsverzeichnis (Gruppen, Mitteilungen), Löschkonzept mit den neuen Fristen, neu `DSFA-Schwellwert.md`. Kalender-Abo und Push ab 14 stützen sich auf die Mitgliedschaft bzw. das berechtigte Interesse.
- Der Geheimnis-Scan prüft wieder alle Regeln, in der CI über die ganze Historie.
- README mit Haftungs- und Alpha-Hinweis, CONTRIBUTING mit Sign-off.

### Behoben
- Die Migration für eindeutige Saisonnamen brach ab, wenn „Name (2)“ schon existierte.
- Eine abgelaufene, nie angenommene Einladung hielt ein Konto für immer aus dem Archiv.
- Am Handy war die Zahl ungelesener Mitteilungen am Tab abgeschnitten.
- Wer eine Mitteilung an eine Gruppe schickte, ohne Mitglied zu sein, konnte in deren Abstimmung mitstimmen.
- Der Kalender zeigte Termine mit Gruppendiensten nicht; ein mehrzeiliger Titel konnte in den Mail-Betreff gelangen.
- „Amtszeit beenden“ prüft den Beginn jetzt innerhalb der Speicherung, damit eine gleichzeitige Änderung nicht übersehen wird.
- Gruppe bearbeiten am Handy: Funktion und „Löschen“ stehen wieder in einer Zeile; am Rechner keine Trennlinie mehr über dem ersten Recht.
- Das Spiel im Dummy-Verein liegt immer eine Woche in der Zukunft; ein Test schlug um Mitternacht fehl.

### Bekannte Einschränkungen
- Weiter wie bei 0.4.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- „Jetzt lesen“ auf „Termine“ führt zur Liste der Mitteilungen, nicht zur ungelesenen Mitteilung. Die Zahl in der Navigation ist nach dem Öffnen kurz noch die alte.
- Anonyme Abstimmungen: Wer das Ergebnis sieht und weiß, wer gerade abgestimmt hat, kann aus dem Zählerstand davor und danach auf dessen Stimme schließen. Die Grenze von 3 Stimmen schützt nur den Anfang.
- Beim Update einer bestehenden Instanz löscht der erste Löschlauf sofort Audit-Einträge, die älter als 12 Monate sind, und archiviert Konten ohne Verein.
- Vier Migrationen (`0019` bis `0022`), sie laufen beim Update von selbst. Update von 0.4.0 mit `sudo scripts/update.sh v0.5.0`.

## [0.4.0] - 2026-12-15

Vierte Alpha-Version: Kader und Profile (M10) und Gruppen mit Ämtern (M11). Spielerprofile haben jetzt Position, Rückennummer und Historie, der Trainerstab Funktionen und Lizenzen, Familien geben ihre Kontaktdaten selbst frei. Vereine pflegen Hallen und Eiszeiten, schalten Bereiche ein und aus und tragen Vorstand, Jugendleitung oder Elternrat mit Funktionen, Amtszeiten und Rechten ein.

### Neu
- M10 Teil A, Spielerprofil: Position (Torhüter, Verteidigung, Sturm), Schusshand bzw. Fanghand und Rückennummer je Team (0 bis 99, eindeutig im Team) im Profil und im Kader. Größe und Gewicht nur, wenn der Admin den Vereinsschalter einschaltet (Standard aus, Ausschalten löscht alle Werte nach Rückfrage). Unter **Einstellungen** → „Spielerprofile“ legt der Verein fest, welche Angaben Eltern und Spieler mit eigenem Konto selbst pflegen dürfen.
- M10 Teil B, Trainerstab und Kontakte: Funktion im Team (z. B. Torwarttrainer) und Lizenzen mit Ablaufdatum (sehen nur die Person und Admins). Unter **Mein Konto** → „Kontaktdaten“ trägt jede Person ihre Telefonnummer ein und gibt Telefon und E-Mail einzeln frei (Standard: nichts). Neue Seite **Kontakte** je Team: Trainerstab immer mit Name und Aufgabe, Familien nur mit eigener Freigabe.
- M10 Teil C, Ehemalige und Leihe: Profile zeigen „ehemalig seit“ und die Historie (Team, Saison, Zeitraum). Optional legt der Verein eine Frist fest, nach der Ehemalige unter **Stammdaten** als „Löschung fällig“ erscheinen; Admins anonymisieren sie gesammelt (nichts passiert automatisch). Leihen an andere Vereine und von dort (Zeitraum, Notiz, keine Überschneidung) stehen im Profil und als Pille im Kader.
- M10 Teil D, Hallen: Admins pflegen Hallen und Eisflächen unter **Einstellungen**. Termine wählen eine Halle (Ort = Hallenname, wenn kein eigener Ort). Ist die Halle zu der Zeit schon belegt, kommt eine Warnung mit den Terminen; „Trotzdem anlegen“ geht (geteiltes Eis), das Protokoll vermerkt es. Serien werden in einem Schritt geprüft. Der Kalender filtert nach Halle; Trainerstab, Admins und Kaderverantwortliche sehen dabei die Belegung aller Teams.
- M10 Teil E, Eiszeit-Kontingente: Admins teilen je Halle feste wöchentliche Blöcke den Teams zu (Wochentag, Uhrzeit, gültig ab/bis). Liegt ein Termin außerhalb der eigenen Blöcke, warnt die App (anlegen geht trotzdem). Der Kader zeigt die Eiszeiten des Teams.
- API: `PATCH /players/:id/sport`, `PUT /teams/:id/numbers/:playerId`, `GET|PUT /club/profile-settings`, `GET|PUT /me/contact`, `PUT /me/licenses`, `GET|PUT /users/:id/licenses`, `PATCH /teams/:id/staff/:userId`, `GET /teams/:id/contacts`, `POST|DELETE /players/:id/loans`, `GET|PUT /club/former-review`, `POST /players/anonymize-bulk`, `GET|POST|PATCH /venues`, `GET /venues/:id/occupancy`, `GET|POST|PUT|DELETE /venues/:id/slots`; `GET /events` mit `venue`, Termine mit `venueId`/`allowConflict` (409 `VENUE_WARNING` bei Überschneidung oder außerhalb der Eiszeiten).
- M11 Bereiche: In den **Einstellungen** unter „Bereiche“ schaltet der Admin Kontaktliste, Hallen und Eiszeiten, Kalender-Abo sowie Gruppen und „Wer ist wer“ je Verein ein oder aus. Ausgeschaltete Bereiche verschwinden aus der App, die Daten bleiben erhalten. Der bisherige Kalender-Abo-Schalter ist jetzt ein Bereich (sein Wert wird übernommen).
- M11 Gruppen: Neue Seite **Gruppen** (nur Admins) für Ämter und Gruppen des Vereins oder eines Teams, mit Vorlagen (Vorstand, Jugendleitung, Sportliche Leitung, Kampfgericht, Elternrat), Funktionen (z. B. Kasse), Amtszeiten mit Beginn und Ende und Rechten aus einer festen Liste. Rollen vergeben, Daten löschen und Einstellungen bleiben immer bei den Admins. Mitglieder haben die Rechte nur während ihrer Amtszeit. Vorlagen erscheinen in fester Reihenfolge (Vorstand zuerst), eigene Gruppen danach.
- Einladen mit Gruppe oder Amt: In der **Verwaltung** lässt sich gleich eine Gruppe mit Funktion wählen, auch für Personen ohne Kind und ohne Team (z. B. Kasse im Vorstand). Beim Saisonwechsel wandern Teamgruppen mit, wenn der Trainerstab übernommen wird.
- Neue Seite **Wer ist wer**: Gruppen, Ämter und der Trainerstab eurer Teams auf einen Blick, am Rechner in zwei Spalten. Jede Gruppe legt fest, wer sie sieht (nur die Gruppe, das Team oder der ganze Verein). Telefon und E-Mail erscheinen nur, wenn die Person sie dafür selbst freigibt.
- Trainerstab: neue Funktion **Betreuer** (sieht Termine, Zusagen, Ausfälle und Kontakte des Teams und übernimmt Dienste und Fahrten, plant aber nichts und bekommt keine Hinweise zu offenen Diensten); „Teamverantwortlich“ heißt jetzt **Teammanager**. Eltern können zugleich in einem oder mehreren Teams Betreuer, Teammanager oder Trainer sein. In den **Stammdaten** steht der Trainerstab je Team als Liste mit Name, Aufgabe und Knöpfen.
- API: `GET /club/modules`, `PUT /club/modules/:id`, `GET|POST /groups`, `PATCH|DELETE /groups/:id`, `POST /groups/:id/functions`, `PATCH|DELETE /groups/:id/functions/:fid`, `POST /groups/:id/members`, `POST /groups/:id/members/:mid/end`, `DELETE /groups/:id/members/:mid`, `PUT /groups/:id/grants`, `GET /organigramm`. Ein ausgeschalteter Bereich antwortet mit 404.
- Neue Abhängigkeit: `libphonenumber-js` (MIT) zum Prüfen und Vereinheitlichen von Telefonnummern.

### Datenschutz
- Auskunft enthält Profilangaben, Rückennummern, Leihen, Kontaktdaten und Funktion; Anonymisieren löscht sie; Entfernen aus dem Verein löscht die Kontaktzeile dieses Vereins. Vorlagen (Verarbeitungsverzeichnis, Löschkonzept, Datenschutzhinweise) ergänzt.
- Gruppen und Amtszeiten stehen in der Auskunft; Entfernen aus dem Verein und Löschen beenden sie.

### Behoben
- Deutsche Telefonnummern, die die Prüfung nicht kannte, verloren die führende 0.
- Am Handy blieben Listenpfeile nicht neben dem Text, aufgeklappte Hallen-Einstellungen waren abgeschnitten; Eiszeiten zeigen das Datum als TT.MM.JJJJ.
- „Beenden“ bei einer Amtszeit, die erst später beginnt, scheiterte; dort gibt es jetzt nur „Löschen“. Ein Ende vor dem Beginn einer laufenden Amtszeit erklärt jetzt genau das.
- Die API nahm unmögliche Daten an (31.02. wurde still zum 03.03.); jetzt kommt „Kein gültiges Datum“.
- Der Hinweis „Wer sieht das?“ mit Link zerfiel in Spalten; Gruppenbeschreibungen stehen unter dem Titel statt am Handy unter dem Knopf; Felder im Raster haben gleiche Höhe; „1 Funktion“ statt „1 Funktionen“.
- Auf **Gruppen** stehen die bestehenden Gruppen oben und „Neue Gruppe“ darunter. Die Einladung zeigt Funktionen je Gruppe gebündelt (kein „Jugendleitung, Jugendleitung“ mehr).

### Bekannte Einschränkungen
- Weiter wie bei 0.3.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- Gruppenrechte lösen noch keine Benachrichtigungen aus; Gruppen als Ziel für Dienste kommen mit M12.
- Die API meldet bei einem nicht vergebbaren Recht nur „Ungültige Auswahl“; die Rückfrage „Rechte speichern?“ zählt nur die gerade gewählte Ansicht. Am Handy wird die Rollen-Option „Trainerstab (…)“ in der Einladung abgeschnitten.
- Sieben Migrationen (`0012` bis `0018`), sie laufen beim Update von selbst. Update von 0.3.0 mit `sudo scripts/update.sh v0.4.0`.

## [0.3.0] - 2026-12-15

Dritte Alpha-Version: eine neue, einfachere Oberfläche (M9) und eine Verwaltung, die auch für große Vereine taugt. Alle Seiten sind im neuen Design, dazu kommen Start, Kalender, Kader und Spielerprofil. Admins können Rollen geben und entziehen, Personen aus dem Verein entfernen und viele Personen auf einmal bearbeiten.

### Neu
- M9 Teil A, neues Fundament der Oberfläche nach `DESIGN.md`: eigene Schrift Atkinson Hyperlegible Next vom eigenen Server, Farben und Abstände als CSS-Variablen (hell und dunkel nach Systemeinstellung), Seitenleiste am Rechner mit Bereichen (Training, Tests, Gesundheit und Scouting als „bald“), am Handy Werkzeugleiste mit Menü und Tab-Leiste.
- Vereinsfarbe: Admins wählen unter **Einstellungen** die Farbe ihres Vereins. Sie färbt Knöpfe, Links und die Auswahl in der Navigation. Schrift auf der Farbe und Text in der Farbe werden automatisch so angepasst, dass sie in hellem und dunklem Modus gut lesbar bleiben (mindestens 4,5:1). Speichern lässt sich rückgängig machen.
- Meldung mit „Rückgängig“ als Baustein für alle Seiten.
- M9 Teil B und C, alle Seiten im neuen Design: Termine mit Datumsblock und großen Zusage-Knöpfen (Ja, Vielleicht, Nein), jede Antwort lässt sich in der Meldung rückgängig machen. Die Terminseite zeigt eure eigene Antwort oben, die Zusagen als Liste mit Status; Trainer klappen eine Zeile auf, um für ein Kind zu antworten. Eintragen in Dienste, Mitfahren und Ausfallmeldungen lassen sich ebenfalls rückgängig machen.
- Alle Formulare haben sichtbare Beschriftungen statt Platzhaltern, Schalter statt kleiner Kästchen, Fehler stehen am Formular.
- Rückfragen (Termin absagen, Fahrt oder Dienst löschen, Wechsel genehmigen, Saisonwechsel, Anonymisieren) kommen in einem eigenen Dialog statt im Browser-Fenster.
- Stammdaten aufgeteilt in Spieler, Teams und Saisons; Spieler als kurze Liste, Aktionen beim Aufklappen.
- Neue Seite **Einstellungen** (Admins): Erinnerungen, Altersgrenze, Vereinsfarbe, Kalender-Abo und Einwilligungstext. Die **Verwaltung** enthält nur noch Personen und Einladungen.
- Neue Seite **Mein Konto** für alle: Benachrichtigungen, Kalender-Abo, Eltern-Zugriff und Meine Daten. „Termine“ zeigt nur noch Termine (unten ein Verweis auf Mein Konto).
- Ohne Verbindung (Funkloch in der Halle) zeigt jede Seite „Keine Verbindung. Bitte prüfe das Internet und versuche es erneut.“ statt einer englischen Browsermeldung. Meldungen beim Einladen und bei „Neuer Spieler“ stehen am Formular; nach dem Anlegen bleibt das Formular zum Weitererfassen offen.
- M9 Teil D, neue Ansichten: **Start** für Trainerstab und Verein (was heute ansteht, offene Antworten, freie Dienste, Ausfälle und Termine der nächsten 14 Tage, die eigenen Teams), **Kalender** für alle (Monat als Liste oder Raster, Teamfilter, abgesagte Termine durchgestrichen), **Kader** je Team (Spieler mit Beteiligung und Ausfall, nächste 14 Tage mit offenen Antworten und freien Diensten) und **Spielerprofil** (Teams, Beteiligung, Ausfall melden, nächste und letzte Termine mit Antwort). Geburtsdatum, Eltern und Spielerkonto sehen im Profil nur Admins und Kaderverantwortliche. Eltern bleiben auf „Termine“ und bekommen den Kalender als Tab dazu.
- API (nur lesen): `GET /events?from&to&team` (höchstens 45 Tage, 500 Termine), `GET /teams/:id/overview` (Trainerstab, Admin, Kader), `GET /players/:id/profile` (wer den Spieler sehen darf; Familiendaten nur mit `player:manage`). `GET /me` liefert je Team zusätzlich `canViewNames` und `archived`.
- API: `DELETE /events/:id/rsvp?player=` setzt eine Antwort auf „Offen“ zurück (für Rückgängig, gleiche Rechte wie Antworten).
- Rollen ändern in der Verwaltung: Admins geben Personen des Vereins die Rolle Admin oder Kaderverantwortlich direkt und entziehen sie wieder. Die letzte Admin-Person eines Vereins bleibt immer (auch wenn sie sich die Rolle selbst nehmen will oder zwei Admins sich gleichzeitig gegenseitig entfernen).
- Eltern-Verknüpfung beenden („Von … trennen“) und Person aus dem Verein entfernen: Rollen, Trainerstab, Kinder und Spielerkonto dieses Vereins enden, künftige Dienste und Fahrten werden frei (mit Mail an Trainerstab bzw. Eltern der Mitfahrer). Das Konto bleibt für andere Vereine bestehen. Alles steht im Audit-Log (`role:manage`).
- Rollenkatalog: Was jede Rolle darf, steht an einer Stelle (`ROLE_PERMISSIONS`); `can()` prüft darüber. Eine Rechte-Matrix im Test hält alle Rechte fest. Neue Rollen sind damit eine Zeile plus Tests.
- Verwaltung für große Vereine: Personen suchen (Name, E-Mail), nach Team, Rolle und Kontostatus filtern und seitenweise laden; Zähler je Rolle und Status; Massenaktionen für bis zu 200 Personen (Einladung erneut senden, Rolle geben, Rolle entziehen, entfernen) in einer Transaktion; Rechte-Übersicht „Wer darf was“ aus dem Katalog. In der **Verwaltung** mit Suchfeld, Filtern, „Mehr laden“, Auswahl je Person und Sammelaktion (Rückfrage, wenn Mails rausgehen oder es sich nicht zurücknehmen lässt, sonst Rückgängig).
- Trainerstab je Team lässt sich in den Stammdaten ergänzen und herausnehmen. War das der letzte Bezug einer Person zum Verein, endet alles Übrige wie beim Entfernen (künftige Dienste und Fahrten werden frei, Kalender-Abo und offene Einladung enden).

### Behoben
- Ein Elternteil, dessen Verknüpfung beendet war, bekam nach erneuter Einladung keinen Zugriff zurück.
- Die API nahm anonymisierte Spieler als Kinder einer Einladung an.
- Beendete Eltern-Verknüpfungen zählten weiter als Zugehörigkeit zum Verein (Vereinsumschalter, Trainerstab zuweisen).
- Kaderverantwortliche, die zugleich Elternteil sind, konnten sich nicht für Dienste im Team ihres Kindes eintragen (Fahrten gingen schon).
- Die Sammelaktion „Einladung erneut senden“ geht nur noch an Personen mit offener Einladung; die Sammelleiste steht nach der Liste und bleibt am Handy über der Tab-Leiste sichtbar; ein alter Fehler verschwindet bei der nächsten Aktion.
- Die Rechte-Übersicht nennt Cheftrainer und Teamverantwortliche wie der Rest der App.
- Saisonwechsel ohne angelegte Zielsaison erklärt, wo man sie anlegt, statt leer zu bleiben.
- Am Handy mit 320 px Breite rutscht die Statuspille unter den Text, statt ihn zu überdecken; Ausfälle stehen im Kader als „nicht verfügbar bis …“; ein Kalender-Link mit fremdem Team zeigt alle eigenen Teams.

### Bekannte Einschränkungen
- Weiter wie bei 0.2.x: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- `scripts/restore.sh` gibt keine Meldung aus, wenn die Sicherung per Pipe übergeben wird, und meldet „fertig“, bevor die Web-App wieder bereit ist.
- Wer ein Konto ohne Passwort erneut einlädt, kann eine zweite offene Einladung erzeugen; die Trainerstab-Auswahl zeigt höchstens 200 Personen.
- Eine Migration (`0011`, Vereinsfarbe), sie läuft beim Update von selbst. Neue Abhängigkeiten: react-aria-components (Apache-2.0), lucide-react (ISC), culori (MIT), Schrift Atkinson Hyperlegible Next über Fontsource (OFL-1.1). Update von 0.2.1 mit `sudo scripts/update.sh v0.3.0`.

## [0.2.1] - 2026-12-14

Kleine Wartungsversion nach dem Test der Betriebs-Checkliste. Sie behebt drei Fehler im Betrieb, und jede Seite zeigt jetzt, welche Version läuft.

### Neu
- Die Fußzeile jeder Seite zeigt die laufende Version und, wenn bekannt, den Commit-Kurzhash (z. B. `OpenHockey v0.2.1 (1a9dd92)`), auch ohne Anmeldung. Quelle ist die Datei `VERSION`, der Commit kommt aus `GIT_COMMIT` (beim Docker-Build, `scripts/update.sh` setzt ihn selbst) oder aus `git`. Das OpenAPI-Dokument nutzt jetzt dieselbe Version statt `0.0.0`.
- Bei `pnpm dev` hängt am Commit `-dirty`, wenn es ungesicherte Änderungen gibt. Die Rollback-Befehle in `scripts/update.sh` und `docs/Betrieb.md` geben den Commit mit, damit die Fußzeile auch nach dem Zurückgehen den richtigen Stand zeigt.

### Behoben
- Web-Port: Die Web-App lässt sich über `WEB_PORT` (z. B. `WEB_PORT=127.0.0.1:3000` hinter Caddy) an eine Adresse binden. Der frühere Tipp in `docs/Betrieb.md` mit `ports` in einer `docker-compose.override.yml` band Port 3000 doppelt, die Web-App startete dann nicht.
- Passwort setzen macht ältere Links ungültig: Nach dem Setzen eines Passworts gelten frühere Links zum Passwort-Setzen (Einladung für ein neues Konto, „Passwort vergessen“) nicht mehr, und alle Sitzungen des Kontos werden abgemeldet. Vorher ließ sich mit einem älteren Link das Passwort still wieder ändern.
- `club:create --resend` mit unbekannter E-Mail bricht ab, statt still einen neuen Admin „Admin“ anzulegen (etwa bei einem Tippfehler). Einen neuen Admin lädt `--resend` nur mit zusätzlich `--admin-name` ein.

### Bekannte Einschränkungen
- Weiter wie bei 0.2.0: Push-Benachrichtigungen und das Kalender-Abo sind noch nicht auf echten Geräten geprüft; vor dem ersten echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- `scripts/restore.sh` gibt keine Meldung aus, wenn die Sicherung per Pipe übergeben wird, und meldet „fertig“, bevor die Web-App wieder bereit ist.
- Keine neue Abhängigkeit, keine Migration. Update von 0.2.0 mit `sudo scripts/update.sh v0.2.1`.
- Beim Update von 0.2.0 läuft noch das alte `update.sh`, das den Commit nicht mitgibt: Die Fußzeile zeigt danach nur die Version. Einmal `GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose up -d --build --wait` ausführen, ab dem nächsten Update geht es von selbst.

## [0.2.0] - 2026-12-13

Zweite Alpha-Version: alles, was ein erster echter Verein für den Pilotbetrieb braucht (M4 bis M8). Vereine können ihre Stammdaten selbst pflegen, bekommen Erinnerungen und ein Kalender-Abo, Jugendliche ab 14 eigene Konten, und die Instanz lässt sich sichern, aktualisieren und überwachen.

### Bekannte Einschränkungen
- Push-Benachrichtigungen und das Kalender-Abo (Outlook, Apple, Google) sind noch nicht auf echten Geräten geprüft.
- Vor dem Einsatz bei einem echten Verein sind die rechtliche Prüfung und die Checkliste in `docs/Betrieb.md` auf dem echten Server nötig.
- Update von v0.1.0 einmalig von Hand, siehe `docs/Betrieb.md`.

### Neu (M8 „Pilotbetrieb“)
- Ersten echten Verein samt Admin per Befehl anlegen: `docker compose run --rm api pnpm club:create --name … --admin-email … --admin-name …` (lokal `pnpm --filter @openhockey/api club:create …`; auch in Produktion, Schutz gegen doppeltes Ausführen, `--force`, `--resend` für eine neue Einladung)
- Nächtliche Sicherung als Compose-Dienst `backup` (Image prodrigestivill/postgres-backup-local, MIT, per Digest gepinnt), Rotation 7 Tage, 4 Wochen, 3 Monate (je Instanz änderbar); `scripts/backup-now.sh`, `scripts/restore.sh` (prüft die Datei vor dem Löschen, leere Datenbank, Abbruch beim ersten Fehler, Migrationen danach) und `scripts/update.sh <tag>` mit Sicherung davor und Hinweis zum Zurückgehen
- `/api/health` prüft Datenbank (2 s Zeitlimit) und Takt des Mail-Workers, 503 ohne Fehlertexte; neu `/api/instance` mit Impressum, Datenschutz und Version
- Fußzeile mit Impressum und Datenschutz auf jeder Seite, auch ohne Anmeldung (`IMPRINT_URL`, `PRIVACY_URL`, nur https; Warnung beim Start in Produktion, wenn sie fehlen)
- Betriebsanleitung `docs/Betrieb.md` (TLS-Proxy mit Caddy, Sicherung, Kopie außer Haus mit restic, Update, Überwachung, Checkliste) und Datenschutzunterlagen als Vorlagen in `docs/datenschutz/` (Verarbeitungsverzeichnis, TOM, Löschkonzept, Dienstleister, Datenschutzhinweise); ein Test hält die Fristen im Löschkonzept mit dem Code gleich
- Keine neue npm-Abhängigkeit, keine Migration

### Geändert (M8)
- Compose: `restart: unless-stopped`, `init: true` und Health-Checks für `api` und `web`, `web` startet erst mit gesunder API, Log-Rotation (5 × 10 MB je Dienst), neue `.dockerignore` (Sicherungen, `.env`, `node_modules` nicht im Build-Kontext)
- API fährt bei `docker compose stop` geordnet herunter (`enableShutdownHooks`), statt nach 10 s hart beendet zu werden
- Web-Image setzt `HOSTNAME=0.0.0.0`, damit der Health-Check im Container den Server erreicht
- Hinweis in der Verwaltung zählt nur noch nicht zugestellte E-Mails der letzten 7 Tage (statt aller Benachrichtigungen ohne Zeitgrenze) und nennt `SMTP_URL`
- Compose-Smoke-Test in der CI prüft zusätzlich Health, `club:create`, Sicherung mit Schema `drizzle`, Wiederherstellung und das geordnete Herunterfahren

### Neu (M7 „Spielerkonten ab 14“)
- Jugendliche ab 14 bekommen ein eigenes Konto per Einladung und sagen selbst zu oder ab; eine E-Mail-Adresse der Eltern kann nicht als Spielerkonto dienen
- Bis zur Altersgrenze dürfen Eltern und Spieler beide antworten; danach behalten Eltern den Zugriff nur, wenn der Spieler es selbst erlaubt. „Konto trennen“ setzt diese Freigaben zurück
- Altersgrenze für die Eltern-Stellvertretung je Verein einstellbar (14 bis 18, Standard 16) in den Vereinseinstellungen
- 30 Tage vor Erreichen der Altersgrenze bekommen die Eltern von Spielern ohne eigenes Konto eine Vorab-Mail; die Stammdaten zeigen Spieler über der Altersgrenze ohne eigenes Konto
- Ein Konto ohne Verein (etwa nach „Konto trennen“) sieht eine Erklärung statt eines Fehlers

### Neu (M6 „Kalender-Abo“)
- Persönliches Kalender-Abo (iCal) mit geheimem Link, den man jederzeit widerrufen kann; Abruf ohne Anmeldung, Rechte werden bei jedem Abruf geprüft (Bibliothek ical-generator, MIT)
- Vereinsschalter in der Verwaltung, Standard aus; Termine von 30 Tagen zurück bis 12 Monate voraus, ohne Kindernamen, Zugriff je Link begrenzt, Abos ohne Abruf werden nach 180 Tagen gelöscht
- Das Terminformular warnt, dass der Hinweis im Abo sichtbar ist

### Neu (M5 „Erinnerungen und Dienste“)
- Erinnerungen vor Terminen: „Zusage fehlt“ (Eltern/Spieler, nur Kinder ohne Antwort und ohne Ausfallmeldung), „Dein Dienst“ (Eingetragene), „Offene Dienste“ (Trainerstab, sonst Admins). Vorlaufzeiten je Verein, Versand nur 08 bis 21 Uhr Vereinszeit, genau einmal je Termin und Art (auch mit mehreren API-Instanzen), erneut nur nach wesentlicher Verschiebung (anderer Tag oder ab 2 Stunden)
- Persönlicher Schalter „Erinnerungen“ neben E-Mail und Push
- Nachrichten bei Änderungen, die bisher still passierten: Trainerstab trägt jemanden aus einem Dienst aus, Dienst gestrichen, Fahrgemeinschaft mit Mitfahrern gestrichen, Kind aus einer Fahrt ausgetragen, Dienst kurz vor dem Termin wieder frei
- Diensttausch: Dienst abgeben („sucht Ersatz“), andere übernehmen ihn in einem Schritt; beide Seiten bekommen Bescheid
- Keine neue Bibliothek (Planer im vorhandenen Versand-Worker, `@nestjs/schedule` bräuchte Nest 11)

### Geändert (M5)
- Mailtexte stehen als Tabelle je Art in `apps/api/src/mail-texts.ts`
- Empfängerlisten führen die Spieler-IDs mit; zwei Geschwister mit gleichem Vornamen werden nicht mehr zu einem zusammengefasst
- Mails zu einem Termin (Erinnerungen, Dienst- und Fahrthinweise, Terminmails) verlinken direkt die Terminseite im richtigen Verein statt der Startseite; die Fußzeile nennt den Bereich „Benachrichtigungen“; ohne Anmeldung bleibt der Verein über die Anmeldung hinweg erhalten (/qa M5, /review)
- „Offene Dienste“ wird erst entschieden, wenn der Termin Dienste hat: auch kurzfristig angelegte Termine (weniger als 72 h vorher) bekommen die Erinnerung, sobald der Termin Dienste mit offenen Plätzen (oder Tauschangeboten) hat. Frisch angelegte Dienste haben 6 h Schonfrist; ein voller Termin verbraucht die Erinnerung nicht mehr, und nach der Mail „Platz wieder frei“ kommt keine zweite (/qa M5, /review)

### Neu (M4 „Vereinsbetrieb“)
- Stammdaten in der Oberfläche: Saisons, Teams (archivieren, Trainerstab), Spieler anlegen, Teams zuordnen und austragen
- CSV-Import von Spielern mit Vorschau, Fehlern je Zeile und Eltern-Einladungen (Bibliothek papaparse, MIT)
- Saisonwechsel-Assistent: Kader übernehmen, Aufrücken und Austritte, offene Teamwechsel-Anträge werden erledigt
- Datenschutz: Auskunft als JSON (Spieler und Konto), Anonymisieren von Spielern, Löschantrag der Eltern, Konto selbst löschen, Einwilligung mit versioniertem Text
- Einladungsmails laufen über die Outbox (Link wird erst beim Versand erzeugt), versendete Benachrichtigungen werden nach 30 Tagen gelöscht

### Geändert (Sicherheit und Oberfläche)
- Sicherheit: Schreibende API-Aufrufe mit fremdem Origin-Header werden abgelehnt (zusätzlich zu SameSite=Lax), Content-Security-Policy im Web-Server (mit `unsafe-inline` für Skripte wegen Next.js, schützt also vor Fremd-Quellen, nicht vor eingeschleusten Inline-Skripten). `WEB_URL` muss genau die öffentliche Adresse sein
- Sicherheit: Die Passwortabfrage beim Konto löschen erlaubt höchstens 5 Versuche je Konto in 15 Minuten (Bibliothek @nestjs/throttler, MIT), danach 429 mit Wartezeit. Better Auths ungenutzter Endpunkt „Passwort ändern“ ist abgeschaltet (war ein zweiter Weg zum Raten, nur per IP begrenzt)
- Löschantrag: Ein erneuter Antrag für dasselbe Kind innerhalb von 7 Tagen schickt keine weitere Mail an die Admins, die Oberfläche meldet „liegt schon vor“
- Oberfläche: Verwaltung und Teamwechsel rufen die API nur noch auf, wenn die Rolle es erlaubt (keine 403 in der Konsole), `/login` leitet auf die Startseite

## [0.1.0] - 2026-12-11

Erste Alpha-Version von OpenHockey (V1, Teamorganisation), getestet mit einem Dummy-Verein.

### Enthalten
- Rechtekern mit Rollen (Admin, Kaderverantwortlicher, Trainer, Spieler, Eltern) und Mandantentrennung zwischen Vereinen (M0)
- Login per E-Mail und Passwort, Kontobestätigung, Passwort zurücksetzen, Einladungslinks (M1)
- Termine inklusive Serien, Zusagen und Absagen, Ausfallmeldungen, Helferdienste, Fahrgemeinschaften (M2)
- Eltern-Stellvertretung für Minderjährige, Teamwechsel mit Antrag und Genehmigung
- Web-Push-Benachrichtigungen und installierbare PWA (M3)
- Docker Compose, Playwright-E2E-Tests und Compose-Smoke-Test in der CI
- Lizenz AGPL-3.0

### Bekannte Einschränkungen
- Push-Benachrichtigungen sind noch nicht auf echten Geräten getestet.
- Vor dem Einsatz bei einem echten Verein ist eine Datenschutzprüfung nötig.
- Anbindung an hockey.web, Leistungsdaten und Fitness-Sync folgen später.
