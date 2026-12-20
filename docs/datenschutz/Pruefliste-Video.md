# Prüfliste Video (v0.9.0, zu #49)

> **Vorlage, keine Rechtsberatung.** Der Bereich „Video“ ist im Verein Standard **aus**. Vor dem Einschalten bei einem echten Verein müssen die Fragen unten rechtlich geklärt und eine volle Datenschutz-Folgenabschätzung erstellt sein (siehe [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

## Was OpenHockey technisch tut

- **Daten:** Spielvideos (Datei, Länge, Größe, Titel, optional verknüpftes Spiel), Markierungen mit Zeitpunkt, Knopf, Notiz und markierten Spielern, Ausschnitte (Anfang, Ende, Titel), Wiedergabelisten, Kommentare an Ausschnitten, Freigaben (an einen Spieler, an das Team oder an eine Gruppe des Vereins, mit Zeitpunkt der Rücknahme).
- **Speicher:** Die Dateien liegen auf dem Server des Vereins im Video-Speicher (`VIDEO_DIR`, Docker-Volume `videodata`), nicht bei einem fremden Dienst. Der Upload läuft fortsetzbar (tus) direkt dorthin; die Umwandlung in Streaming-Stücke (HLS, 720p und 360p) macht der Dienst `video-worker` mit FFmpeg auf demselben Server. Die Originaldatei wird nach der Umwandlung gelöscht.
- **Wiedergabe:** Nur über signierte Links, die 4 Stunden gelten und an das Konto gebunden sind. Ein Ausschnitt liefert nur die Stücke seines Zeitraums; der Rest des Videos ist über den Link nicht erreichbar.
- **Rechte:** Hochladen und Löschen mit `video:manage` (Cheftrainer, Co-Trainer), Markieren, Ausschnitte und Freigeben mit `video:annotate` (ebenso), Ansehen der Team-Videos mit `video:view` (zusätzlich Teammanager). Spieler und Eltern sehen nur, was ihnen oder dem Team freigegeben wurde, unter „Video“; Mitglieder einer Gruppe sehen, was der Gruppe freigegeben wurde.
- **Einwilligung:** Ein Spieler kann nur mit Einwilligung (`consents.purpose = 'video'`) markiert oder persönlich mit einem Ausschnitt bedacht werden: Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst (unter „Mein Konto → Video“). Das Video selbst braucht keine Einwilligung je Spieler (Aufnahme des Spielbetriebs, offene Frage 1).
- **Speicherplatz:** Je Verein eine Obergrenze (Standard 50 GB), darüber kein neuer Upload.
- **Löschen:** Videos nach der Aufbewahrungsfrist des Vereins (Standard 12 Monate, höchstens 36, gerechnet ab dem Hochladen) samt Dateien, Markierungen, Ausschnitten und Freigaben; abgebrochene Uploads nach 2 Tagen. Widerruf der Einwilligung entfernt den Spieler sofort aus allen Markierungen und nimmt persönliche Freigaben zurück. Anonymisieren des Spielers ebenso. Die Auskunft enthält Markierungen und Freigaben, nicht das Video selbst.

## Offene Rechtsfragen

1. **Rechtsgrundlage der Aufnahme:** Reicht für die Aufnahme eines Spiels das berechtigte Interesse des Vereins (Art. 6 Abs. 1 lit. f DSGVO, Trainingszweck), oder braucht schon die Aufnahme eine Einwilligung aller Gefilmten? Was gilt für Gegner, Schiedsrichter und Zuschauer im Bild?
2. **Kunsturhebergesetz:** Gilt das KUG neben der DSGVO für die interne Nutzung im Verein? Ist das Teilen eines Ausschnitts an das Team eine „Verbreitung“?
3. **Minderjährige:** Reicht ein Elternteil? Ab welchem Alter willigen Jugendliche selbst ein? Braucht es für Spiele mit Kindern eine Regel des Verbands oder der Halle?
4. **Halle und Veranstalter:** Erlauben Hallenordnung oder Ligaregeln das Filmen? Gibt es Rechte des Veranstalters am Spielbild?
5. **Aufbewahrung:** Sind 12 Monate angemessen, oder sollte die Voreinstellung kürzer sein (z. B. Saisonende)?
6. **Kommentare:** Kommentare an Ausschnitten können Bewertungen von Kindern enthalten (Grenzfall „Bewerten oder Einstufen“). Reicht der Hinweis in der Oberfläche?
7. **Sicherung:** Das Volume `videodata` ist nicht Teil der Datenbanksicherung. Muss es gesichert werden, und wenn ja, mit welcher Frist?
8. **Freigabe an Gruppen:** Ausschnitte und Listen lassen sich auch an eine Gruppe des Vereins freigeben (z. B. Vorstand, Elternrat), also an Personen außerhalb des Teams. Ist das vom Zweck gedeckt, oder sollte die Freigabe auf Gruppen mit Teambezug beschränkt werden?
