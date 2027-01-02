# Verzeichnis der Verarbeitungstätigkeiten (Vorlage, Art. 30 DSGVO)

> Vorlage, keine Rechtsberatung. Vor dem Einsatz prüfen lassen und ergänzen (Angaben in eckigen Klammern).

**Verantwortlicher:** [Name des Vereins, Anschrift, vertretungsberechtigte Person]
**Datenschutzbeauftragte Person (falls benannt):** [Name, Kontakt]
**Betrieb der Software:** [selbst / Dienstleister, siehe Dienstleister.md]
**Software:** OpenHockey [Version], selbst betrieben (Docker Compose), Quellcode unter AGPL-3.0.

Rechtsgrundlagen sind Vorschläge und gehören in die Prüfung. Fristen: siehe [Loeschkonzept.md](Loeschkonzept.md).

## 1. Benutzerkonten und Anmeldung

- **Zweck:** Zugang zur Teamorganisation; nur eingeladene Personen (den ersten Admin legt die Ersteinrichtung oder ein Befehl auf dem Server an), keine offene Registrierung.
- **Betroffene:** Eltern, Athleten ab 14, Trainerstab, Admins, Kaderverantwortliche.
- **Daten:** Name, E-Mail, Passwort (nur als Hash), zweiter Faktor (Geheimnis und Wiederherstellungscodes verschlüsselt), Sitzungen (IP-Adresse, Browserkennung), Rollen im Verein, Benachrichtigungseinstellungen. Nur wer es selbst verknüpft (M26, Modul Standard aus): Kennung und Adresse des Vereinskontos bei Google Workspace oder Microsoft 365, wann verknüpft und zuletzt benutzt.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Mitgliedschaft), für Eltern lit. f bzw. b. Vereinskonto: lit. f (einheitliche Anmeldung); freiwillig, das Passwort bleibt als gleichwertiger Weg.
- **Empfänger:** Admins des Vereins; Mailserver für Einladung und „Passwort vergessen“; bei Anmeldung mit dem Vereinskonto der Anbieter des Vereins (Zeitpunkt der Anmeldung).
- **Frist:** Sitzung 14 Tage, mit dem Vereinskonto 24 Stunden, Verknüpfung mit dem Vereinskonto bis zum Trennen, Austritt oder neuen Passwort, vertrautes Gerät beim zweiten Faktor 30 Tage, Einladungslink 7 Tage, Passwort-Link 1 Stunde; Rollen im Verein, bis der Admin sie entzieht oder die Person aus dem Verein entfernt; Konto bis zur Löschung durch die Person (Anonymisierung); ohne Bezug zu einem Verein archiviert und nach 12 Monaten automatisch anonymisiert.

## 2. Stammdaten von Athleten und Teams

- **Zweck:** Kader, Saisons und Teams führen; Altersklassen und Altersgrenzen.
- **Betroffene:** Athleten (Kinder und Jugendliche), Eltern.
- **Daten:** Vor- und Nachname, Geburtsdatum, Teamzugehörigkeit je Saison, Verknüpfung zu Eltern-Konten, eigenes Athletenkonto ab 14, Zustimmung zum Eltern-Zugriff ab der Altersgrenze. Seit M10: Position, Schusshand, Rückennummer je Team, Leihen (anderer Verein, Zeitraum, Notiz) und Vereinswechsel (Zugang oder Abgang, anderer Verein, Datum, Notiz); seit M23 Spielerpässe (Verband, Nummer, Gültigkeit); seit M24 Karriere (Stationen bei anderen Vereinen und Erfolge, von der Familie oder vom Verein eingetragen) und Angaben früherer Vereine aus der Karrieredatei (Stationen, Statistik, Leistungstests, Erfolge), wenn die Familie sie einliest oder den Verein darum bittet; Größe, Sitzhöhe (seit v0.9.1) und Gewicht nur, wenn der Verein den Schalter dafür einschaltet (Standard aus, Ausschalten löscht alle Werte).
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO.
- **Empfänger:** Admins, Kaderverantwortliche; Trainerstab nur für eigene Teams; Eltern nur für eigene Kinder. Die Karrieredatei (M24) laden Familie, Athleten oder Admin herunter; OpenHockey schickt sie an niemanden.
- **Frist:** Bis zur Anonymisierung (auf Antrag oder durch den Admin); dabei werden auch Profilangaben, Rückennummern, Leihen, Vereinswechsel, Spielerpässe und die Karriere samt eingelesener Dateien gelöscht. Abgelaufene Spielerpässe löscht OpenHockey 12 Monate nach dem letzten gültigen Tag. Sonst keine automatische Löschung nach Austritt. Der Verein legt eine Frist fest (Empfehlung 12 Monate), nach der Ehemalige unter „Stammdaten“ als „Löschung fällig“ erscheinen; der Admin prüft und anonymisiert gesammelt.

## 2a. Trainerstab-Profile und Kontaktliste (M10)

- **Zweck:** Erreichbarkeit im Team (Trainerstab, Eltern, Athleten), Funktion und Lizenzen des Trainerstabs.
- **Betroffene:** Trainerstab, Eltern, Athleten mit eigenem Konto.
- **Daten:** Funktion im Team (z. B. Torwarttrainer) mit Beginn und Ende (M14, beendete Einträge bleiben als Teamgeschichte), Telefonnummer, Freigabe von Telefon und E-Mail für die Kontaktliste (je Angabe, Standard aus), Lizenzen des Trainerstabs (Bezeichnung, gültig bis).
- **Rechtsgrundlage (Vorschlag):** Telefon und Freigaben Art. 6 Abs. 1 lit. a DSGVO (Einwilligung durch die Freigabe, jederzeit widerrufbar unter „Mein Konto“); Funktion und Lizenzen lit. b bzw. f.
- **Empfänger:** Kontaktliste nur im eigenen Team (Trainerstab, Eltern mit Kind im Team, Athleten im Team), dort nur freigegebene Angaben; Eltern erscheinen nur, wenn sie etwas freigegeben haben; Kinder nur mit Vorname und Initial. Lizenzen sehen nur die Person selbst und Admins.
- **Frist:** Bis die Person die Angaben löscht, den Verein verlässt (Entfernen löscht die Kontaktzeile dieses Vereins) oder ihr Konto löscht.

## 2b. Hallen und Belegung (M10)

- **Zweck:** Hallen und Eisflächen als Ressource planen, Überschneidungen erkennen.
- **Daten:** Name, Art und Adresse der Halle, Verweis am Termin, Eiszeit-Blöcke je Team (Wochentag, Uhrzeit, Gültigkeit). Keine personenbezogenen Daten.
- **Empfänger:** Hallennamen sehen alle im Verein; die Belegung über alle Teams (Team, Art, Zeit, ohne Teilnehmer) nur Trainerstab, Admins und Kaderverantwortliche.

## 2c. Gruppen, Ämter und „Wer ist wer“ (M11)

- **Zweck:** Vorstand, Jugendleitung, Elternrat und ähnliche Gruppen mit Funktionen und Amtszeiten abbilden; Rechte im Verein über Gruppen vergeben; Übersicht „Wer ist wer“.
- **Betroffene:** Personen mit Konto, die der Admin in eine Gruppe aufnimmt oder per Einladung mit Gruppe einlädt.
- **Daten:** Gruppe, Funktion, Amtszeit (von, bis), Name der Person; keine zusätzlichen Kontaktdaten (Telefon und E-Mail nur mit der Freigabe aus 2a).
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Mitgliedschaft, Amt im Verein), für Eltern in Ämtern lit. f.
- **Empfänger:** je nach Sichtbarkeit der Gruppe nur ihre Mitglieder und Admins (Standard), alle mit Bezug zum Team oder alle im Verein.
- **Frist:** beendete Amtszeiten bleiben als Verlauf, bis die Person aus dem Verein entfernt wird oder ihr Konto löscht.

## 2d. Mitteilungen und Abstimmungen (M12)

- **Zweck:** Informationen des Vereins, eines Teams oder einer Gruppe an die Betroffenen geben und einfache Entscheidungen abfragen (z. B. Termin für das Saisonfest).
- **Betroffene:** Absender (Trainerstab, Teammanager, Admins, Gruppen mit dem Recht „Mitteilungen und Abstimmungen senden“), Empfänger mit Konto (Eltern, Athletenkonten, Trainerstab, Gruppenmitglieder, alle im Verein), bei Team-Abstimmungen die Athleten, für die abgestimmt wird.
- **Daten:** Titel, Text, Ziele, Absender, Zeitpunkt; wer die Mitteilung geöffnet hat (sieht nur Absender und Admins); bei offenen Abstimmungen wer was gewählt hat, bei anonymen nur wer teilgenommen hat und die Zahl je Antwort.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Mitgliedschaft, Teilnahme am Spielbetrieb), für Eltern lit. f.
- **Empfänger:** nur die Personen der Ziele (Sicht beim Öffnen wie bei Terminen), Absender und Admins; Benachrichtigung per E-Mail und Push (Abschnitt 5, Push ohne Inhalt der Mitteilung).
- **Frist:** 12 Monate nach dem Senden (Löschkonzept `mitteilungen`).

## 2e. Training: Übungen, Trainingspläne und Anwesenheit (M13)

- **Zweck:** Training planen (Übungskatalog, Pläne für Team, Teilgruppe oder Einzelne) und festhalten, wer beim Termin war; Berichte je Team.
- **Betroffene:** Trainerstab und Admins (als Autor von Übungen und Plänen, als Person, die Anwesenheit bestätigt), Athleten (Anwesenheit, Zuordnung zu einem Plan).
- **Daten:** Übungen (Titel, Beschreibung, Dauer, Schlagworte, optional ein Bild als WebP ohne Metadaten), Pläne (Punkte, Dauer, Notiz, optional Athletenauswahl, Schalter „für Athleten sichtbar“), je Athlet und Termin anwesend/entschuldigt/unentschuldigt, Gast ja/nein, wer wann bestätigt hat; am Termin die Zahl „x von y anwesend“.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Teilnahme am Trainingsbetrieb), für Eltern lit. f. Keine Gesundheitsdaten: „entschuldigt“ ohne Grund.
- **Empfänger:** Trainerstab des Teams, Kaderverantwortliche, Admins und Gruppen mit dem Recht `attendance:view` (Anwesenheit und Berichte); Gruppen mit `attendance:record` bestätigen die Anwesenheit und sehen dafür die Liste des Termins und die Athleten des Vereins mit Team (Gäste ergänzen), ohne Berichte; Pläne für Athleten und Eltern nur, wenn freigegeben, und bei Teilgruppen nur für die Zugeordneten. Andere Eltern sehen keine Anwesenheit.
- **Frist:** Anwesenheit mit Namen 24 Monate nach dem Termin (Löschkonzept `anwesenheit`), danach nur die Zahl am Termin; Übungen und Pläne bleiben, solange der Verein sie nutzt.

## 2f. Teams und Kader: Teilgruppen und Nominierung (M14)

- **Zweck:** Termine und Mitteilungen gezielt an einen Teil des Teams richten (z. B. Torhüter) und einzelne Athleten zu einem Termin einladen (Nominierung), etwa Athleten aus einem Zweitteam, Gäste oder den Kader für ein Spiel oder Turnier.
- **Betroffene:** Athleten des Teams; deren Eltern sehen das Ergebnis (welche Termine ihr Kind betreffen).
- **Daten:** Name der Teilgruppe und ihre Mitglieder; je Termin die nominierten Athleten mit Zeitpunkt und nominierender Person; je Teamzugehörigkeit Art (Stammteam, Zweitteam, Gast), Termine (alle oder nur nominierte) und Position im Team.
- **Wer sieht was:** Trainerstab und wer das Team über Rechte sieht: alle Teilgruppen mit Mitgliedern und alle Nominierungen. Athleten und Eltern sehen nur die Teilgruppen ihres Kindes ohne die Namen der anderen und nur Termine, zu denen ihr Kind eingeladen ist.
- **Frist:** siehe Löschkonzept (Teilgruppen, Nominierungen, Art der Teamzugehörigkeit).
## 2g. Spiele und Aufstellung (M15)

- **Zweck:** Spiele eines Teams führen (Wettbewerb, Gegner, Ergebnis) und die Aufstellung mit Reihen und Torhütern festlegen.
- **Betroffene:** Athleten des Teams, Trainerstab (als Person, die Spiele anlegt).
- **Daten:** je Spiel Wettbewerb, Gegner (Name des gegnerischen Teams, keine Personen), Heim/Auswärts, Drittel, Endstand; je Athlet Reihe, Position, Torhüter-Reihenfolge und ob er im Spielbericht steht; Spielereignisse (Tor, Vorlage, Schuss, geblockter Schuss, Bully, Strafe, Torhüterwechsel, eigene Zählwerte des Vereins, wer auf dem Eis war) mit Drittel, Zeit und beteiligten eigenen Athleten, Gegner nur als Rückennummer; Messwerte je Athlet (z. B. Eiszeit); wer ein Ereignis erfasst hat; je Team die Einstellungen der Statistik (erfasste und angezeigte Werte, ob Athleten und Eltern alle Namen sehen) und der Wertekatalog des Vereins (ohne Personendaten). Ohne Netz bleiben Live-Einträge im Browser des erfassenden Geräts (IndexedDB, Athleten nur als ID, keine Namen), bis sie gesendet sind; vom Server abgelehnte Einträge bleiben, bis jemand sie verwirft (auch nach dem Abmelden).
- **Herkunft:** eigene Eingabe, CSV-Datei oder, wenn der Verein „Anschlüsse“ nutzt (M23), das System des Verbands. Von dort kommen nur Spiele mit Teamnamen, Ort und Endstand; hinaus gehen keine Personendaten.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Teilnahme am Spielbetrieb), für Eltern lit. f.
- **Empfänger:** Spiel und Ergebnis sieht, wer den Termin sieht. Die Aufstellung mit allen Namen sehen Trainerstab, Kaderverantwortliche, Admins und Gruppen mit `rsvp:view_names` oder `game:manage`; Athleten und Eltern nur die eigene Zeile. Spielereignisse mit allen Namen sehen Erfassende (`game:record`, auch Betreuer), `game:manage` und `stats:view`; Athleten und Eltern nur die eigene Beteiligung. Spielbericht, Ereignisse und Statistik sehen Athleten und Eltern nur für das eigene Kind, außer der Trainerstab (`game:manage`) gibt die Namen für das ganze Team frei; dann sehen alle Athleten und Eltern des Teams sie mit Namen. Die Werte eines Athleten im Athletenprofil sieht, wer das Profil sehen darf (`player:view`, auch über Gruppen).
- **Frist:** solange der Athlet im Verein ist; nach Austritt Anonymisierung mit dem Archiv (Löschkonzept, Spiele und Aufstellung).

## 2h. Leistungstests (M16)

- **Zweck:** sportmotorische Tests (z. B. Sprint auf dem Eis, Sprung, Ausdauerlauf) an Testtagen erfassen, den Verlauf je Athlet zeigen und im Team vergleichen; Größe, Sitzhöhe und Gewicht als Verlauf (nur mit Vereinsschalter; BMI nur als Anzeige ab 18, nicht gespeichert); Testsets je Altersklasse (ohne Personendaten).
- **Betroffene:** Athleten der Teams, Trainerstab und Betreuer (als Erfassende).
- **Daten:** Testtage (Team, Datum, Name, gewählte Tests); je Athlet, Test und Versuch der Wert mit Datum, wer ihn erfasst oder geändert hat; daraus der gezählte Wert. Richtwerte je Test und Altersspanne trägt der Verein selbst ein oder liest sie aus einem Testpaket ein (ohne Personendaten); die Einstufung „Ziel erreicht / Mindestwert erreicht / darunter“ wird aus Geburtsdatum (Alter nach Jahrgang oder am Testtag, Vereinseinstellung), Position, Bereich des Teams und Richtwert gerechnet, nicht gespeichert. Gespeichert wird beim Abschließen eines Testtags je Athlet und Test der Maßstab dafür (Alter in Jahren und Altersregel, Position, Bereich, Richtwert), damit spätere Änderungen die Bewertung nicht rückwirkend verschieben; eine Berichtigung kommt als weitere Version mit Grund und handelnder Person dazu, den Grund sieht der Trainerstab am Testtag, und er steht in der Auskunft der Person (auch wenn Eltern oder Admins sie abrufen; Namen anderer sind dort entfernt). Wird ein Wert geleert, entfällt sein Maßstab beim nächsten Abschließen oder Verschieben des Testtags. Je Team ein Schalter, ob Athleten und Eltern die Werte des ganzen Teams sehen. Ohne Netz bleiben Eingaben im Browser des erfassenden Geräts (IndexedDB, Athleten nur als ID), bis sie gesendet sind. Keine Gesundheitsdaten.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Training und Förderung im Verein), für Eltern lit. f.
- **Empfänger:** Alle Werte eines Teams sehen Trainerstab und Admins (`test:view`, `test:record`, `test:manage`, auch über Gruppen, z. B. Athletiktrainer). Im Profil sehen diese Personen in jedem heutigen Team des Athleten den ganzen Verlauf, nach einem Teamwechsel also auch Werte aus früheren Teams; ein früheres Team sieht nichts Neues. Athleten und Eltern sehen eigene Werte bzw. die ihres Kindes mit Richtwert-Urteil; steht der Schalter des Teams auf „ganzes Team“, zusätzlich die Testergebnisse der anderen im Team, ohne Richtwert-Urteil und nie deren Körpermaße. Soll-Ist mit Export als CSV nur für den Trainerstab des Teams, jeder Export im Audit-Log (`tests:export`). Die Verteilung je Altersklasse im Verein (für `metric:manage`) zeigt nur Kennzahlen ohne Namen und erst ab fünf Athleten je Altersklasse.
- **Frist:** solange der Athlet im Verein ist; beim Anonymisieren nach Austritt und Archiv werden Testergebnisse, Maßstäbe der Bewertung und Körpermaße gelöscht (Löschkonzept).

## 2i. Fragebögen (v0.9.0)

- **Zweck:** Rückmeldungen aus dem Team einholen (z. B. Saisonfeedback, Zufriedenheit nach dem Training), einmalig, regelmäßig oder nach Training und Spiel.
- **Betroffene:** Athleten der Teams (gefragt), Eltern (antworten stellvertretend), Trainerstab (legt an, wertet aus).
- **Daten:** Fragebogen (Team, Teilgruppe, Titel, Fragen, Zeitplan), je Durchgang wer für welchen Athleten geantwortet hat und wann, die Antworten; Antworten auf Fragen mit Messwert als Messwert des Athleten. Bei anonymen Fragebögen stehen die Antworten ohne Bezug zur Person und ohne Zeit (nur „hat teilgenommen“ ist gespeichert). Keine Gesundheitsdaten in Teil D; Wellness und Belastung (Teile E und G) haben eigene Einträge.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. f DSGVO (Verbesserung von Training und Vereinsleben); Antworten sind freiwillig.
- **Empfänger:** Trainerstab und Admins des Teams (`survey:manage`, `survey:view`, auch über Gruppen): Zusammenfassung, bei nicht anonymen Fragebögen auch Einzelantworten mit Namen. Gibt der Trainerstab das Ergebnis für das Team frei, sehen Athleten und Eltern des Teams nach ihrer Antwort nur die Zusammenfassung ohne Freitexte. Anonyme Ergebnisse erst ab 3 Antworten.
- **Frist:** 12 Monate nach Schluss des Durchgangs (Löschkonzept `frageboegen`); beim Anonymisieren eines Athleten werden seine Antworten mit Namen und Messwerte aus Fragebögen gelöscht.

## 2j. Wellness (v0.9.0, Modul Standard aus)

- **Zweck:** Erholung und Verfassung der Athleten im Blick behalten, um Training und Belastung anzupassen (täglicher Check-in).
- **Betroffene:** Athleten der Teams mit Einwilligung, bei Minderjährigen die Eltern (willigen ein und antworten stellvertretend), Cheftrainer und Co-Trainer (lesen).
- **Daten:** je Tag Schlafqualität, Schlafdauer, Frische, Muskelkater, Stress und Stimmung als Messwerte (Skala 1–5 bzw. Stunden), wer geantwortet hat und wann; die Einwilligung (wer, wann, Widerruf). **Gesundheitsdaten nach Art. 9 DSGVO.** Dazu ein Protokoll, wer aus dem Verein die Werte wann gelesen hat (ohne Werte).
- **Rechtsgrundlage (Vorschlag):** ausdrückliche Einwilligung nach Art. 9 Abs. 2 lit. a in Verbindung mit Art. 6 Abs. 1 lit. a DSGVO; Volljährige willigen selbst ein, für Minderjährige ein Elternteil, und nur wenn der Verein den Schalter „Wellness und Belastung auch für Minderjährige“ eingeschaltet hat; Jugendliche mit eigenem Konto stimmen zusätzlich selbst zu. Ohne gültige Einwilligung fragt OpenHockey nicht und speichert nichts (Prüfung im Server). Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#1).
- **Empfänger:** die betroffene Person und ihre Eltern (eigene Werte); im Team nur, wer `wellness:view` hat (Standard Cheftrainer und Co-Trainer, sonst nur ausdrücklich vom Admin vergeben). Admins ohne eigenen Teambezug sehen keine Werte. Keine Weitergabe an Dritte.
- **Frist:** 12 Monate nach der Messung (Löschkonzept `wellness`); Widerruf löscht alle Wellness-Werte des Athleten sofort; Ausschalten des Schalters für Minderjährige löscht ihre Werte und beendet ihre Einwilligungen; Anonymisieren löscht alle Wellness-Werte. Die Einwilligung selbst bleibt als Nachweis (Frist wie andere Einwilligungen). Protokoll der Lesezugriffe 12 Monate (`leseprotokoll`).

## 2k. Belastung (v0.9.0, Modul Standard aus)

- **Zweck:** Trainings- und Spielbelastung steuern und Veränderungen gegenüber den eigenen letzten Wochen sehen (Verhältnis der letzten 7 zu den letzten 28 Tagen, keine Vorhersage von Verletzungen, siehe [Belastung](../Belastung.md)).
- **Betroffene:** Athleten der Teams mit Einwilligung, bei Minderjährigen die Eltern (willigen ein und antworten stellvertretend), Cheftrainer und Co-Trainer (lesen und einstellen).
- **Daten:** je Training oder Spiel die empfundene Anstrengung (0–10) und die Minuten, daraus gerechnet die Belastung der Einheit (Anstrengung × Minuten), von Athleten oder Eltern bestätigte Ruhetage (Belastung 0 an einem Tag), wer geantwortet hat und wann; die Einwilligung (wer, wann, Widerruf); je Team die Berechnungsmethode und die Bereichsgrenzen. Das Verhältnis wird beim Lesen gerechnet und nicht gespeichert. **Gesundheitsdaten nach Art. 9 DSGVO.** Dazu ein Protokoll, wer aus dem Verein die Werte wann gelesen hat (ohne Werte).
- **Rechtsgrundlage (Vorschlag):** wie Wellness (2j): ausdrückliche Einwilligung nach Art. 9 Abs. 2 lit. a DSGVO, eigene Einwilligung (Zweck `load`) getrennt von Wellness; Minderjährige nur mit dem gemeinsamen Vereinsschalter „Wellness und Belastung auch für Minderjährige“. Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#1).
- **Empfänger:** die betroffene Person und ihre Eltern (eigene Werte); im Team nur, wer `load:view` hat (Standard Cheftrainer und Co-Trainer). Admins ohne eigenen Teambezug sehen keine Werte. Keine Weitergabe an Dritte.
- **Frist:** 12 Monate nach der Messung (Löschkonzept `belastung`); Widerruf löscht alle Belastungswerte des Athleten sofort, auch die gerechneten; Ausschalten des Schalters für Minderjährige löscht ihre Werte; Anonymisieren löscht alle Belastungswerte. Protokoll der Lesezugriffe 12 Monate (`leseprotokoll`).

## 2l. Fitnessdaten aus Dateien und vom Anbieterkonto (v0.9.0, Modul Standard aus)

- **Zweck:** Werte aus Uhr, Brustgurt oder App für Belastung und Wellness nutzen, ohne sie von Hand abzutippen.
- **Betroffene:** Athleten mit Einwilligung, bei Minderjährigen die Eltern (willigen ein und übernehmen), Cheftrainer und Co-Trainer (übernehmen mit `fitness:import`, lesen wie Wellness und Belastung).
- **Daten:** je Tag Trainingsminuten, Anstrengung, Belastung, Ruhepuls, Schlafdauer als Messwerte mit Quelle (`adapter:csv`) und Kennung aus der Datei, wer übernommen hat und wann (Protokoll); die Einwilligung. Die Datei selbst wird nicht gespeichert. Beim Anbieterkonto (nur wenn der Verein Zugangsdaten hinterlegt hat) dazu Kontokennung beim Anbieter, Zugangsschlüssel (verschlüsselt), wer wann verbunden hat und der letzte Abruf; geholt werden nur Trainingsminuten, Anstrengung und Schlafdauer. **Gesundheitsdaten nach Art. 9 DSGVO.** Dazu ein Protokoll, wer aus dem Verein die Werte wann gelesen hat (ohne Werte).
- **Rechtsgrundlage (Vorschlag):** ausdrückliche Einwilligung je Quelle (Zweck `fitness:csv` bzw. `fitness:<anbieter>`), Minderjährige nur mit dem gemeinsamen Vereinsschalter. Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#1).
- **Empfänger:** wie Wellness (2j) und Belastung (2k). Beim Anbieterkonto ist der Anbieter Quelle der Daten (eigener Verantwortlicher). Er erfährt, dass das Konto mit der Anwendung des Vereins verbunden ist, und bekommt eine zufällige Kennung, aber keine Daten aus OpenHockey.
- **Frist:** wie die Kategorie (12 Monate nach der Messung); Widerruf löscht sofort alle Werte dieser Quelle (andere Quellen bleiben) und beendet eine Verbindung zum Anbieter; Anonymisieren löscht alle Wellness- und Belastungswerte. Protokoll der Lesezugriffe 12 Monate (`leseprotokoll`).

## 2m. Gesundheit (v0.9.0, Modul Standard aus)

- **Zweck:** Verletzungen und Erkrankungen begleiten, Behandlungen festhalten, die Spielfähigkeit für den Spielbetrieb kennen.
- **Betroffene:** Athleten, bei Minderjährigen die Eltern (willigen ein, lesen), Personen mit `health:record` (z. B. Physio, erfassen und lesen), Trainerstab und Teammanager (nur Spielfähigkeit).
- **Daten:** Art, Kurzbeschreibung, Körperregion, Datum, Notiz, Abschluss; Behandlungen (Datum, Notiz); Spielfähigkeit mit „bis“; Protokoll der Lesezugriffe (wer, wann, was); die Einwilligung. **Gesundheitsdaten nach Art. 9 DSGVO.**
- **Rechtsgrundlage (Vorschlag):** ausdrückliche Einwilligung nach Art. 9 Abs. 2 lit. a DSGVO (Zweck `health`), für Minderjährige ein Elternteil; auch für die Spielfähigkeit (alle Stufen sind Gesundheitsdaten); die Einwilligung enthält die Schweigepflichtentbindung gegenüber der Physio (siehe [Pruefliste-Gesundheit.md](Pruefliste-Gesundheit.md)). Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#33).
- **Empfänger:** die betroffene Person und ihre Eltern; Personen mit `health:record` im Team des Athleten (keine Standardrolle, auch nicht der Admin); Spielfähigkeit: Cheftrainer, Co-Trainer, Teammanager. Keine Weitergabe an Dritte.
- **Frist:** Löschkonzept `gesundheit`: abgeschlossene Einträge 12 Monate nach Abschluss; ohne gültige Einwilligung auch offene Einträge, 12 Monate nachdem der stündliche Lauf das Fehlen bemerkt hat, sonst offene nie automatisch; Widerruf löscht Einträge und Spielfähigkeit sofort, Spielfähigkeit ohne laufende Einwilligung löscht der stündliche Lauf; Protokoll 12 Monate nach dem Zugriff, sobald der Eintrag gelöscht ist; Anonymisieren löscht alles.

## 2n. Video (v0.9.0, Modul Standard aus)

- **Zweck:** Spiele im Video nachbereiten: Szenen markieren, Ausschnitte schneiden, an Athleten oder das Team freigeben, kommentieren.
- **Betroffene:** Athleten (im Bild, markiert, mit Freigaben), bei Minderjährigen die Eltern (willigen ein, sehen Freigaben), Trainerstab und Teammanager; im Bild auch Gegner, Schiedsrichter, Zuschauer.
- **Daten:** Videodatei (umgewandelt in Streaming-Stücke, Original wird gelöscht), Titel, Länge, Größe, verknüpftes Spiel; Markierungen (Zeit, Knopf, Notiz, Athleten); Zeichnungen auf dem Standbild (Titel, Zeit, Formen, kurzer Text); Ausschnitte, Wiedergabelisten, Kommentare, Freigaben; wer hochgeladen, markiert, kommentiert hat; die Einwilligung. Nur wenn Betreiber und Verein sie einschalten: automatische Erkennung mit Rahmen um Personen je Sekunde und ihrer Zahl, ohne Zuordnung zu Athleten, dazu Modell und wer sie gestartet hat.
- **Rechtsgrundlage (Vorschlag):** Aufnahme und Ansehen im Trainerstab ab 14 Jahren berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO, mit schriftlicher Abwägung nach [DSFA-Vorlage](DSFA-Vorlage.md), Abschnitt 5), unter 14 Einwilligung eines Elternteils; Markieren und persönliches Teilen immer nur mit Einwilligung (Zweck `video`, Art. 6 Abs. 1 lit. a), für Minderjährige ein Elternteil. Die automatische Erkennung folgt der Grundlage des Videos. Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#49, siehe [Pruefliste-Video.md](Pruefliste-Video.md)).
- **Empfänger:** Cheftrainer, Co-Trainer, Teammanager des Teams; Athleten und Eltern nur Freigegebenes. Dateien bleiben auf dem Server des Vereins oder, wenn der Betreiber es so einstellt, in einem S3-kompatiblen Speicher (bei einem Anbieter als Auftragsverarbeiter, siehe [Dienstleister.md](Dienstleister.md)); Wiedergabe nur über kurzlebige signierte Links. Sonst keine Weitergabe an Dritte.
- **Frist:** Aufbewahrungsfrist des Vereins (Standard 6 Monate ab Hochladen, höchstens 12), danach Video mit allem, was daran hängt, gelöscht; abgebrochene Uploads nach 2 Tagen; Widerruf entfernt Markierungen und persönliche Freigaben sofort; Videos mit einem Kind, das beim Dreh unter 14 war, prüft der Trainerstab binnen 14 Tagen, sonst sind sie gesperrt.

## 2o. Maßnahmen über mehrere Teams (#93)

- **Zweck:** Lehrgänge, Turniere und Fahrten über mehrere Teams planen: Zeitraum, Teilnehmer, eigene Termine und eine Aufgabenliste.
- **Betroffene:** Athleten der gewählten Teams und Personen aus dem Verein (Trainerstab, Begleitung), die teilnehmen oder eine Aufgabe übernehmen.
- **Daten:** Titel, Art, Zeitraum, Ort, Notiz; je Teilnehmer Antwort (eingeladen, zugesagt, abgesagt) mit Zeitpunkt und antwortender Person, bei Personen eine Aufgabe als Freitext; Termine der Maßnahme; Aufgaben mit verantwortlicher Person, Fälligkeit und Status.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Teilnahme am Sportbetrieb), für Eltern lit. f.
- **Empfänger:** Personen mit dem Recht `measure:manage` (Admin, über Gruppen vergebbar) sehen und pflegen alles; Trainerstab und wer Zusagen eines beteiligten Teams mit Namen sieht, und teilnehmende Personen lesen Teilnehmer und Aufgaben; Athleten und Eltern sehen nur Rahmen, Termine, die Zahl der Antworten und die eigene Antwort.
- **Frist:** ganze Maßnahme 24 Monate nach ihrem Ende (Löschfrist wie Anwesenheit).

## 2p. Körper- und Vitalwerte (M21, Modul Standard aus)

- **Zweck:** körperliche Entwicklung und Belastbarkeit der Athleten am Testtag einordnen (Leistungsdiagnostik).
- **Betroffene:** Athleten ab 14 Jahren mit Einwilligung, bei Minderjährigen die Eltern (willigen ein, können Werte eintragen), Trainerstab des Teams mit `test:manage` (trägt ein und liest).
- **Daten:** je Messtag Körperfettanteil, Muskelmasse, Ruhepuls, Blutdruck (oberer und unterer Wert), höchster Puls im Ausdauertest; wer eingetragen hat; Protokoll, wer Werte gelesen, eingetragen oder gelöscht hat (ohne Werte); die Einwilligung (Zweck `vital`). Unter 14 Jahren nichts davon, nur die Körpermaße Größe, Sitzhöhe und Gewicht (2h). **Gesundheitsdaten nach Art. 9 DSGVO.**
- **Rechtsgrundlage (Vorschlag):** ausdrückliche Einwilligung nach Art. 9 Abs. 2 lit. a in Verbindung mit Art. 6 Abs. 1 lit. a DSGVO; Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst. Ohne gültige Einwilligung speichert der Server nichts. Vor dem Einsatz bei einem echten Verein rechtlich prüfen lassen (#1, Prüfliste Vitalwerte).
- **Empfänger:** die betroffene Person und ihre Eltern; im Team nur der Trainerstab mit `test:manage` und Teambezug, jeder Lesezugriff steht im Protokoll. Andere Athleten und Eltern nie, auch nicht mit dem Teamschalter der Leistungstests; Admins ohne Teambezug sehen nichts. Keine Weitergabe an Dritte.
- **Frist:** zwei Jahre nach der Messung (Löschkonzept `vitalwerte`), ohne laufende Einwilligung sofort; Widerruf und Anonymisieren löschen alle Vitalwerte; Protokoll 12 Monate (`vitalwerte_protokoll`).

## 2q. Einschätzungen (Modul Standard aus)

- **Zweck:** Entwicklung eines Athleten festhalten und mit ihm besprechen.
- **Betroffene:** Athleten, bei Minderjährigen ihre Eltern (sehen Freigegebenes); Cheftrainer und Co-Trainer als Verfasser.
- **Daten:** Datum, Team, Punkte zu Kriterien, die der Verein selbst festlegt, Stärken, nächste Ziele, Notiz für den Trainerstab, Freigabe, Verfasser. Kein Gesamtwert, kein Vergleich mit anderen Athleten, keine Gesundheitsdaten (die Seite weist darauf hin).
- **Rechtsgrundlage (Vorschlag):** berechtigtes Interesse an der sportlichen Förderung (Art. 6 Abs. 1 lit. f DSGVO); bei Kindern die Abwägung schriftlich festhalten. Es ist eine Bewertung von Personen, deshalb vor dem Einschalten den [DSFA-Schwellwert](DSFA-Schwellwert.md) neu prüfen.
- **Empfänger:** Cheftrainer und Co-Trainer der Teams, in denen der Athlet gerade ist (`assessment:manage`, über Gruppen vergebbar; Admins nicht automatisch); Athleten und Eltern nur Freigegebenes ohne die Notiz. In der Auskunft nach Art. 15 DSGVO steht alles, auch die Notiz; Namen anderer Athleten sind geschwärzt.
- **Frist:** 24 Monate nach dem Datum der Einschätzung (Löschkonzept `einschaetzungen`).

## 2r. Spielvorbereitung (Teil von „Spiele und Statistik“)

- **Zweck:** ein Spiel vorbereiten und das Team informieren.
- **Daten:** Notizen zum gegnerischen Team, eigener Plan, Hinweise fürs Team, zuletzt speichernde Person. Personenbezogene Angaben sind nicht vorgesehen; bei den Notizen zum Gegner bittet die Seite, nichts über einzelne Personen zu schreiben.
- **Empfänger:** Notizen und Plan nur Personen, die Spiele des Teams pflegen (`game:manage`); die Hinweise nach der Freigabe alle, die den Termin sehen.
- **Frist:** mit dem Spiel.

## 2s. Partner des Vereins (Modul Standard aus)

- **Zweck:** Zusammenarbeit mit externen Stellen organisieren (z. B. Physiopraxis, Hallenbetreiber, Kooperationsverein, Sponsor).
- **Betroffene:** Ansprechpersonen externer Partner, meist ohne Konto.
- **Daten:** Partner mit Name, Art, Beschreibung, Webseite, Adresse und Zeitraum; Ansprechpersonen mit Name, Funktion, Telefon, E-Mail, Notiz und auf Wunsch dem verknüpften Konto; Absprachen als kurzer Text mit Gültigkeit und Ablageort des Originals. Keine Beträge, keine Dateien, keine Gesundheitsdaten.
- **Rechtsgrundlage (Vorschlag):** berechtigtes Interesse an der Zusammenarbeit (Art. 6 Abs. 1 lit. f DSGVO); ist die Ansprechperson selbst Vertragspartner, Art. 6 Abs. 1 lit. b DSGVO. Hat sie ihre Angaben nicht selbst gemacht, informiert der Verein sie (Art. 14 DSGVO).
- **Empfänger:** Admins und Personen mit `partner:view` oder `partner:manage` (über Gruppen vergebbar). Stellt der Verein einen Partner auf „Alle im Verein“, stehen Name, Art, Webseite und laufende Ansprechpersonen mit Telefon und E-Mail in „Wer ist wer“; Absprachen und Notizen nie.
- **Frist:** 12 Monate nach dem Ende der Zusammenarbeit oder der Zuständigkeit einer Ansprechperson (Löschkonzept `partner`). Aufbewahrungspflichtige Originale (z. B. Sponsoringvertrag) liegen in der Ablage des Vereins, nicht in OpenHockey.

## 2t. Mitglieder und Adressen (Modul Standard aus, M27)

- **Zweck:** Mitgliederverwaltung des Vereins (Beginn, Art und Ende der Mitgliedschaft, Abteilungen, Vereinspost, Bestandsmeldung an den Landessportbund) und Kontakt zu Spendern, Sponsoren und Lieferanten.
- **Betroffene:** Mitglieder, frühere Mitglieder, Sorgeberechtigte, Ansprechpersonen und andere Kontakte; auch Personen ohne Konto.
- **Daten:** Name, Geburtsdatum, Geschlecht (freiwillig), Anschrift, E-Mail, Telefon, Mitgliedsnummer, Zeiträume mit Mitgliedsart und Abteilung, Kennzeichen, Familie, Sorgeberechtigte, Hinweis „Anschrift verbergen“, eigene Felder des Vereins. Keine Bankdaten, keine Gesundheitsdaten; die Einstellungen weisen darauf hin, dass besondere Kategorien (Art. 9 DSGVO) nicht in eigene Felder gehören.
- **Rechtsgrundlage (Vorschlag):** Mitgliedschaft als Vertragsverhältnis (Art. 6 Abs. 1 lit. b DSGVO); Sorgeberechtigte, Spender, Sponsoren und Lieferanten: Vertrag oder berechtigtes Interesse (Art. 6 Abs. 1 lit. b oder f DSGVO). Hat die Person ihre Angaben nicht selbst gemacht, informiert der Verein sie (Art. 14 DSGVO). Eigene Felder nur, wenn der Verein den Zweck benennen kann (Datenminimierung, Art. 5 Abs. 1 lit. c DSGVO).
- **Empfänger:** nur Admins und Personen mit `member:view` oder `member:manage` (über Gruppen vergebbar), jeweils mit zweitem Faktor. Trainer, Eltern und andere Mitglieder sehen das Adressbuch nicht. Ein Eintrag allein gibt niemandem Zugang zu OpenHockey. Als CSV herunterladen darf nur, wer zusätzlich `member:export` hat; das Protokoll nennt Person, Spalten, Filter und Zahl der Zeilen, nie Inhalte. Für die heruntergeladene Datei ist der Verein verantwortlich. Gespeicherte Listen enthalten nur Filter und Spalten.
- **Frist:** 12 Monate nach dem Ende des letzten Zwecks (Löschkonzept `adressbuch`); Verknüpfung zu Sorgeberechtigten bis zum 18. Geburtstag.
- **Mitgliederbereich (Untermodul, Standard aus):** Admins laden Mitglieder und Sorgeberechtigte von Mitgliedern unter 18 zu einem Konto ein. Die Person sieht ihre Mitgliedschaft und die ihrer Kinder, ändert Anschrift, Kontakt und freigegebene Felder selbst und beantragt Änderungen von Name, Geburtsdatum, Mitgliedsart und Abteilung sowie den Austritt. Zusätzliche Daten: Antrag mit Inhalt, Zeitpunkt, Entscheidung und Nachricht des Vereins (90 Tage nach der Entscheidung, Löschkonzept `mitgliederantrag`), E-Mails über Eingang und Entscheidung. Rechtsgrundlage (Vorschlag): Art. 6 Abs. 1 lit. b DSGVO. Haben Sorgeberechtigte verschiedene Anschriften, sieht keine Person beim Kind Anschrift und Kontakt.
- **Aufnahmeantrag (Untermodul, Standard aus):** Öffentliches Formular für den Beitritt, auch für mehrere Personen und für Personen unter 18. Betroffene: künftige Mitglieder und ihre Sorgeberechtigten, auch wenn sie jemand anderes eingetragen hat; sie erfahren davon durch die E-Mail mit dem Link (Art. 14 DSGVO). Daten: Name, Geburtsdatum, Anschrift, E-Mail, freiwillig Telefon und Geschlecht, gewünschte Mitgliedsart, Abteilungen und Beginn, Erklärung zur alleinigen Sorge, Zeitpunkt jeder Zustimmung. Empfänger: Personen mit `member:manage`. Rechtsgrundlage (Vorschlag): Art. 6 Abs. 1 lit. b DSGVO (vorvertragliche Maßnahmen), nach einer Ablehnung lit. f (Abwehr von Ansprüchen). Fristen: Löschkonzept `aufnahmeantrag_unbestaetigt`, `aufnahmeantrag_abgelehnt`, `aufnahmeantrag_offen`.
- **Zahlen und Bestandsmeldung (Untermodul, Standard aus):** OpenHockey zählt Mitglieder zu einem Stichtag nach Alter, Geschlecht, Mitgliedsart und Abteilung und nennt Personen mit `member:view` runde Geburtstage ab 18 und Jubiläen. Empfänger der Meldung ist der Landessportbund des Vereins: Der Verein lädt eine Datei mit Zahlen je Geburtsjahrgang, Geschlecht und Fachverband herunter und reicht sie selbst ein. Sie enthält keine Namen von Mitgliedern, aber eine Ansprechperson des Vereins; bei kleinen Jahrgängen kann eine Zahl trotzdem auf eine einzelne Person hinweisen. Rechtsgrundlage (Vorschlag): Art. 6 Abs. 1 lit. f DSGVO (Pflichten des Vereins aus seiner Mitgliedschaft im Landessportbund). Summen zum 1. Januar bleiben ohne Personenbezug erhalten.
- **Einwilligungen von Mitgliedern** (z. B. Fotos auf der Website): Zweck und Wortlaut legt der Verein fest. Gespeichert werden Wortlaut, Fassung, wer zugestimmt hat, Zeitpunkt und Widerruf. Rechtsgrundlage: Art. 6 Abs. 1 lit. a DSGVO, der Nachweis danach Art. 7 Abs. 1 DSGVO. Widerruf jederzeit unter „Mein Konto“, „Mitgliedschaft“.

## 2u. Finanzen: Rechnungen und Zahlungen (Modul Standard aus, M29)

- **Zweck:** Rechnungen des Vereins schreiben und aufbewahren, Zahlungen und offene Beträge nachhalten.
- **Betroffene:** Empfänger und Zahler von Rechnungen (Mitglieder, Sorgeberechtigte, Teilnehmende, Ansprechpersonen von Firmen), auch ohne Konto; Personen, die Belege bearbeiten.
- **Daten:** Name, Anschrift, E-Mail und laufende Nummer des Zahlers; Rechnung mit Positionen, Zeitraum, Beträgen und Text; Zahlungen mit Tag, Betrag, Konto und Verwendungszweck; hochgeladene Belege; Erlass und Ausbuchung mit Grund; Protokoll der Vorgänge mit Person und Zeit. In Positionen und Verwendungszweck gehören keine Gesundheitsdaten.
- **Rechtsgrundlage (Vorschlag):** Vertrag oder Mitgliedschaft (Art. 6 Abs. 1 lit. b DSGVO), Aufbewahrung als gesetzliche Pflicht (Art. 6 Abs. 1 lit. c DSGVO mit § 14b UStG und § 147 AO).
- **Empfänger:** Admins und Personen mit `finance:view`, `finance:manage` oder `finance:bank` (über Gruppen vergebbar), jeweils mit zweitem Faktor; der Empfänger der Rechnung; auf Verlangen Finanzamt und Steuerberatung. OpenHockey verschickt Rechnungen nicht selbst.
- **Frist:** Rechnungen und Zahlungen 8 Jahre, Protokoll 10 Jahre, jeweils ab Jahresende und länger, solange ein Betrag offen ist oder der Verein das Geschäftsjahr noch braucht; Entwürfe 90 Tage; Zahler ohne Beleg 365 Tage (Löschkonzept `rechnungen`, `finanz_protokoll`, `rechnungsentwurf`, `zahler`). Wird der Eintrag im Adressbuch früher gelöscht, bleiben Name und Anschrift nur am Beleg, für neue Rechnungen gesperrt.

## 3. Termine, Zusagen und Ausfallmeldungen

- **Zweck:** Training und Spiele planen, Zu- und Absagen sammeln.
- **Betroffene:** Athleten, Eltern, Trainerstab.
- **Daten:** Termine (Zeit, Ort, Notiz), Zu- und Absagen je Athlet, wer geantwortet hat. Ohne Netz bleibt eine Antwort im Browser des Geräts (IndexedDB, Antwort mit Zeitpunkt, Termin, Athleten und Konto nur als ID, keine Namen), auch nach dem Abmelden, bis sie gesendet oder durch eine neuere ersetzt ist; eine vom Server abgelehnte entfernt die Seite „Termine“ oder die Seite dieses Termins beim nächsten Öffnen (seit v0.9.1, Terminseite seit v0.9.2). Ausfallmeldung nur „nicht verfügbar bis ca. Datum“ (kein Grund, kein Freitext, keine Gesundheitsdaten).
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO.
- **Empfänger:** Trainerstab des Teams sieht Namen; Eltern sehen nur Zahlen und das eigene Kind.
- **Frist:** Vergangene Zusagen bleiben als Teamstatistik, beim Anonymisieren ohne Personenbezug. Ausfallmeldungen 30 Tage nach ihrem Ende gelöscht.

## 4. Helferdienste und Fahrgemeinschaften

- **Zweck:** Dienste (z. B. Kiosk, Zeitnehmer) und Fahrten zu Auswärtsspielen organisieren.
- **Betroffene:** Eltern, Athleten.
- **Daten:** Eintragungen in Dienste, angebotene Fahrten (Abfahrtsort und -zeit, Plätze), Mitfahrer.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b oder f DSGVO.
- **Empfänger:** Trainerstab und Eltern des Teams (Namen der Mitfahrer nur für Fahrer und deren Eltern). Dienste für eine Gruppe (M12, z. B. Elternrat beim Turnier) sehen zusätzlich die Mitglieder dieser Gruppe: Datum, Ort, Team und Hinweis des Termins und die Dienste ihrer Gruppe, keine Zusagen und Fahrten.
- **Frist:** wie Termine; künftige Einträge entfallen beim Löschen.

## 5. Benachrichtigungen per E-Mail und Push

- **Zweck:** Über neue, geänderte und abgesagte Termine informieren, an fehlende Zusagen und Dienste erinnern; Familien Ehemaliger an die Karrieredatei erinnern (M24).
- **Betroffene:** alle Konten (abbestellbar, außer Einladungen, Sicherheitsmails und der Erinnerung an die Karrieredatei).
- **Daten:** E-Mail-Adresse, Vornamen der Kinder im Text; für Push ein Geräte-Endpunkt mit Schlüsseln (verschlüsselt gespeichert).
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO; Push zusätzlich durch Einschalten am Gerät.
- **Empfänger:** Mailserver des Vereins; Push-Dienste der Browserhersteller (siehe Dienstleister.md), Inhalt Ende-zu-Ende verschlüsselt (RFC 8291).
- **Frist:** Warteschlange 30 Tage nach Versand oder endgültigem Fehlschlag.

## 6. Kalender-Abo (iCal)

- **Zweck:** Termine im eigenen Kalender (Google, Apple, Outlook).
- **Betroffene:** Personen, die ein Abo anlegen.
- **Daten:** geheimer Link je Person; der Kalender enthält Termine, Ort, Notiz, keine Kindernamen und keine Zusagen.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. a oder f DSGVO (freiwillig, standardmäßig im Verein ausgeschaltet).
- **Empfänger:** Kalenderanbieter der Person (z. B. Google ruft von eigenen Servern ab).
- **Frist:** Link ohne Abruf nach 180 Tagen gelöscht; sofort beim Widerruf oder Konto löschen.

## 6a. Erweiterungen (Standard aus, je Erweiterung ein eigener Eintrag)

- **Zweck:** [Zweck der Erweiterung].
- **Betroffene:** je nach Zugriff niemand (nur Teams und Termine) oder Athleten; dazu Personen, die ihre Seite öffnen.
- **Daten:** nur, was der Admin bestätigt: Teams, Termine ohne Notizen und Zusagen, Athleten mit Name, Position und Rückennummer. Von öffnenden Personen Rolle, Teams als Trainerstab, Sprache und eine Kennung ohne Namen. Keine Gesundheitsdaten.
- **Rechtsgrundlage (Vorschlag):** je nach Zweck Art. 6 Abs. 1 lit. b oder f DSGVO; vor dem Einschalten prüfen.
- **Empfänger:** Betreiber der Erweiterung (siehe Dienstleister.md).
- **Frist:** in OpenHockey Meldungen höchstens 30 Tage; in der Erweiterung nach deren Angabe [Tage].

## 6b. Vereinskalender beim Anbieter (M26, Modul Standard aus)

- **Zweck:** Termine aller Teams im Google- oder Microsoft-Kalender des Vereins.
- **Betroffene:** die Person, mit deren Konto der Admin verbindet; empfohlen ist ein Funktionskonto.
- **Daten:** Kennung und Adresse dieses Kontos, wer wann verbunden hat, dauerhafter Zugang (verschlüsselt). Übertragen werden nur Art, Team, Zeit, Ort und Link der Termine. Ort ist Freitext: Dort keine Namen eintragen.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. f DSGVO (einheitlicher Kalender des Vereins).
- **Empfänger:** der Anbieter als Auftragsverarbeiter des Vereins; dort alle, denen der Verein den Kalender freigibt.
- **Frist:** bis zum Trennen oder Entfernen des Zugangs.

## 7. Auskunft, Löschung und Einwilligung

- **Zweck:** Betroffenenrechte (Art. 15, 17 DSGVO) und Einwilligungen des Vereins (z. B. Fotos) verwalten.
- **Betroffene:** Eltern, Athleten.
- **Daten:** Auskunftsexport, Löschanträge, Einwilligungen mit Textversion und Zeitpunkt.
- **Widerruf durch Eltern:** bis zum 18. Geburtstag des Kindes, auch wenn das Kind ab der Altersgrenze selbst entscheidet; dann endet nur die eigene Einwilligung des Elternteils (Folgen für die Daten siehe [Löschkonzept](Loeschkonzept.md#löschen-auf-anfrage)).
- **Empfänger:** Admins; die Auskunft für Admins enthält keine sensiblen Daten (Gesundheit, Spielfähigkeit, Vitalwerte, Wellness, Belastung, Fitnessdaten), vollständig bekommt sie die betroffene Person selbst oder auf ihre Bitte der Betreiber für sie.
- **Frist:** Erteilte Einwilligungen bis zur Anonymisierung; widerrufene als Nachweis bis zum Ende des dritten Jahres nach dem Widerruf (§§ 195, 199 BGB, § 31 OWiG); siehe Löschkonzept.

## 8. Audit-Log und Sicherungen

- **Zweck:** Nachvollziehbarkeit von Änderungen (wer hat wann was geändert); Wiederherstellung nach Fehlern.
- **Daten:** Konto-ID, Aktion, betroffene IDs (bei Einladungen die E-Mail, beim Konto löschen geschwärzt); Sicherungen enthalten die ganze Datenbank.
- **Empfänger:** Betreiber des Servers.
- **Frist:** Audit-Log 365 Tage; Nachweise (Löschung, Auskunft, Einwilligung, Konto gelöscht oder deaktiviert) bis zum Ende des dritten Jahres nach dem Ereignis; Sicherungen 7 Tage, 4 Wochen, 3 Monate.
