# Prüfliste Video (v0.9.0, zu #49)

> **Vorlage, keine Rechtsberatung.** Der Bereich „Video“ ist im Verein Standard **aus**. Vor dem Einschalten bei einem echten Verein müssen die Fragen unten rechtlich geklärt und eine volle Datenschutz-Folgenabschätzung erstellt sein (siehe [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

## Was OpenHockey technisch tut

- **Daten:** Spielvideos (Datei, Länge, Größe, Titel, optional verknüpftes Spiel), Markierungen mit Zeitpunkt, Knopf, Notiz und markierten Spielern, seit v0.9.1 Zeichnungen auf dem Standbild (Titel, Zeitpunkt, Formen, kurzer Text), Ausschnitte (Anfang, Ende, Titel), Wiedergabelisten, Kommentare an Ausschnitten, Freigaben (an einen Spieler, an das Team oder an eine Gruppe dieses Teams, mit Zeitpunkt der Rücknahme).
- **Speicher:** Standardmäßig liegen die Dateien auf dem Server des Vereins im Video-Speicher (`VIDEO_DIR`, Docker-Volume `videodata`), nicht bei einem fremden Dienst. Seit v0.9.1 kann der Betreiber die umgewandelten Videos stattdessen in einem S3-kompatiblen Speicher ablegen (`VIDEO_STORAGE=s3`); liegt er bei einem Anbieter, ist dieser Auftragsverarbeiter (siehe [Dienstleister.md](Dienstleister.md)). Der Upload läuft fortsetzbar (tus) immer zuerst in den Video-Speicher auf dem Server; die Umwandlung in Streaming-Stücke (HLS, 720p und 360p) macht der Dienst `video-worker` mit FFmpeg auf demselben Server. Die Originaldatei wird nach der Umwandlung gelöscht.
- **Wiedergabe:** Nur über signierte Links, die 4 Stunden gelten und an das Konto gebunden sind. Ein Ausschnitt liefert nur die Stücke seines Zeitraums; der Rest des Videos ist über den Link nicht erreichbar.
- **Rechte:** Hochladen und Löschen mit `video:manage` (Cheftrainer, Co-Trainer), Markieren, Ausschnitte und Freigeben mit `video:annotate` (ebenso), Ansehen der Team-Videos mit `video:view` (zusätzlich Teammanager). Spieler und Eltern sehen nur, was ihnen oder dem Team freigegeben wurde, unter „Video“; Mitglieder einer Gruppe sehen, was der Gruppe freigegeben wurde.
- **Einwilligung:** Ein Spieler kann nur mit Einwilligung (`consents.purpose = 'video'`) markiert oder persönlich mit einem Ausschnitt bedacht werden: Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst (unter „Mein Konto → Video“). Ist im Team ein Spieler unter 14 Jahren, lässt sich ein Video nur anlegen, wenn für jeden dieser Spieler die Einwilligung gilt; die Meldung nennt, bei wem sie fehlt. Ab 14 braucht das Video selbst keine Einwilligung je Spieler (berechtigtes Interesse, Frage 1).
- **Speicherplatz:** Je Verein eine Obergrenze (Standard 50 GB), darüber kein neuer Upload.
- **Löschen:** Videos nach der Aufbewahrungsfrist des Vereins (Standard 6 Monate, höchstens 12, gerechnet ab dem Hochladen) samt Dateien, Markierungen, Zeichnungen, Ausschnitten und Freigaben; abgebrochene Uploads nach 2 Tagen. Widerruf der Einwilligung entfernt den Spieler sofort aus allen Markierungen und nimmt persönliche Freigaben zurück. Anonymisieren des Spielers ebenso. Die Auskunft enthält Markierungen und Freigaben, nicht das Video selbst.

## Rechtsfragen

Stand 21.12.2026: KI-gestützt vorgeprüft (Rechtsprüfung außerhalb des Repos, nach anwaltlichem Prüfraster). Die Antworten unten sind eine Einschätzung, keine Rechtsberatung. Vor dem Einschalten bei einem echten Verein soll eine Anwältin oder ein Anwalt für Datenschutzrecht vor allem die Altersgrenze 14 bestätigen.

1. **Rechtsgrundlage der Aufnahme:** Reicht für die Aufnahme eines Spiels das berechtigte Interesse des Vereins (Art. 6 Abs. 1 lit. f DSGVO, Trainingszweck), oder braucht schon die Aufnahme eine Einwilligung aller Gefilmten? Was gilt für Gegner, Schiedsrichter und Zuschauer im Bild?
   *Einschätzung:* Unter 14 trägt das berechtigte Interesse die Aufnahme regelmäßig nicht (Erwägungsgrund 38, EDSA-Leitlinien 1/2024 Version 2.0, Rn. 91–97), deshalb Einwilligung der Eltern aller Spieler des eigenen Teams (so gebaut). Von 14 bis 16 Art. 6 Abs. 1 lit. f mit Information vorab und Widerspruch, keine gezielte Gegnerbeobachtung ohne Einwilligung; ab 16 lit. f. Gegner, Schiedsrichter und Zuschauer sind Beifang: Aushang oder Ansage, nicht markieren, nicht auswerten. Stammt das Video aus einem Livestream der Halle, ist die Auswertung trotzdem eine eigene Verarbeitung des Vereins mit denselben Regeln; Nutzungsrechte am Stream klärt der Verein.
2. **Kunsturhebergesetz:** Gilt das KUG neben der DSGVO für die interne Nutzung im Verein? Ist das Teilen eines Ausschnitts an das Team eine „Verbreitung“?
   *Einschätzung:* Außerhalb des Journalismus gilt die DSGVO, das KUG dient nur als Wertung in der Abwägung. Teilen im Team ist keine Veröffentlichung.
3. **Minderjährige:** Reicht ein Elternteil? Ab welchem Alter willigen Jugendliche selbst ein? Braucht es für Spiele mit Kindern eine Regel des Verbands oder der Halle?
   *Einschätzung:* Ein Elternteil genügt im Alltag; ab 14 zusätzlich der Jugendliche mit eigenem Konto (so gebaut). Verbands- und Hallenregeln klärt der Verein.
4. **Halle und Veranstalter:** Erlauben Hallenordnung oder Ligaregeln das Filmen? Gibt es Rechte des Veranstalters am Spielbild?
   *Einschätzung:* Vereinspflicht (Hausrecht, Ligaordnung), keine Frage an OpenHockey.
5. **Aufbewahrung:** Sind 12 Monate angemessen, oder sollte die Voreinstellung kürzer sein (z. B. Saisonende)?
   *Umgesetzt:* Standard 6 Monate, höchstens 12 (kürzeste Frist).
6. **Kommentare:** Kommentare an Ausschnitten können Bewertungen von Kindern enthalten (Grenzfall „Bewerten oder Einstufen“). Reicht der Hinweis in der Oberfläche?
   *Einschätzung:* Ja, wenn Kommentare nur das Team sieht, sie mit dem Video gelöscht werden und in der Auskunft stehen (so gebaut).
7. **Sicherung:** Das Volume `videodata` ist nicht Teil der Datenbanksicherung. Muss es gesichert werden, und wenn ja, mit welcher Frist?
   *Einschätzung:* Nicht sichern ist zulässig (Verlust dann endgültig). Wird gesichert, gelten die Löschfristen auch für die Sicherung.
8. **Freigabe an Gruppen:** Ausschnitte und Listen lassen sich auch an eine Gruppe des Vereins freigeben (z. B. Vorstand, Elternrat), also an Personen außerhalb des Teams. Ist das vom Zweck gedeckt, oder sollte die Freigabe auf Gruppen mit Teambezug beschränkt werden?
   *Umgesetzt:* Freigabe nur an Gruppen dieses Teams; frühere Freigaben an andere Gruppen hat die Migration 0042 zurückgenommen.
9. **Widerruf unter 14:** Unter 14 ist die Einwilligung die Grundlage der Aufnahme. Widerrufen Eltern sie, löscht OpenHockey heute die Markierungen und persönlichen Freigaben und sperrt neue Videos des Teams, bis wieder alle eingewilligt haben. Bestehende Teamvideos bleiben bis zum Ende der Löschfrist (höchstens 12 Monate). Reicht das, oder müssen bestehende Videos, auf denen das Kind zu sehen sein kann, mit dem Widerruf gelöscht werden (Art. 7 Abs. 3, Art. 17 Abs. 1 lit. b DSGVO)? Das würde auch die Videos des übrigen Teams löschen.
   *Offen:* Frage an die Anwältin oder den Anwalt, zusammen mit der Altersgrenze 14.
