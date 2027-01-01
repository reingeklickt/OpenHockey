# Prüfliste Gesundheit (v0.9.0, zu #33)

> **Vorlage, keine Rechtsberatung.** Der Bereich „Gesundheit“ ist im Verein Standard **aus**. Vor dem Einschalten bei einem echten Verein müssen die Fragen unten rechtlich geklärt und eine volle Datenschutz-Folgenabschätzung erstellt sein ([Vorlage](DSFA-Vorlage.md), Begründung in [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

## Was OpenHockey technisch tut

- **Daten:** Verletzungen und Erkrankungen (Art, Kurzbeschreibung, optional Körperregion, seit wann, Notiz, Abschluss), Behandlungen bzw. Verlauf (Datum, Notiz), Spielfähigkeit (spielfähig, eingeschränkt, nicht spielfähig, optional „bis“), Protokoll der Lesezugriffe (wer, wann, Übersicht/Eintrag/Auskunft).
- **Rechte:** Details nur mit `health:record`. Keine Standardrolle hat dieses Recht, auch der Admin nicht; der Admin vergibt es über eine Gruppe (z. B. „Physio“ mit „Team sehen“ und „Verletzungen und Behandlungen erfassen und lesen“). Cheftrainer, Co-Trainer und Teammanager sehen nur die Spielfähigkeit (`health:status`). Der Admin ohne Teambezug sieht nichts.
- **Einwilligung:** Einträge nur mit Einwilligung (`consents.purpose = 'health'`): Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst. Auch die Spielfähigkeit lässt sich nur mit Einwilligung setzen und sehen (alle Stufen sind Gesundheitsdaten). Ohne Einwilligung bleibt die Ausfallmeldung „nicht verfügbar bis“ ohne Grund. Der Einwilligungstext enthält die Entbindung von der Schweigepflicht gegenüber der Physio.
- **Protokoll:** Jeder Lesezugriff anderer (Teamübersicht, Athleten öffnen, Auskunft) schreibt in derselben Transaktion eine Zeile; ohne Zeile keine Antwort. Kein Ändern oder Löschen über die API. Athleten und Eltern sehen das Protokoll unter „Mein Konto → Gesundheit“.
- **Löschen:** Widerruf löscht alle Einträge, Behandlungen und die Spielfähigkeit sofort (das Protokoll bleibt). Eine Spielfähigkeit ohne laufende Einwilligung löscht der stündliche Lauf. Einträge und Behandlungen ohne laufende Einwilligung (z. B. neues eigenes Athletenkonto ohne eigene Zustimmung) sind für Personen mit `health:record` ausgeblendet, aber nicht gelöscht; Athleten und Eltern sehen sie weiter, solange sie auf das Profil zugreifen dürfen (Eltern bis zur Altersgrenze des Vereins, Standard 16, danach nur mit Zustimmung des Athleten). Fehlt die gültige Einwilligung 12 Monate lang, löscht der stündliche Lauf auch diese Einträge. Abgeschlossene Einträge 12 Monate nach dem Abschluss, offene mit gültiger Einwilligung nie automatisch. Protokollzeilen 12 Monate nach dem Zugriff, sobald der gelesene Eintrag nicht mehr existiert. Anonymisieren des Athleten löscht alles.

## Rechtsfragen

Stand 26.12.2026: zweimal KI-gestützt vorgeprüft (Rechtsprüfung außerhalb des Repos, nach anwaltlichem Prüfraster). Die Antworten unten sind eine Einschätzung, keine Rechtsberatung. Vor dem Einschalten bei einem echten Verein soll eine Anwältin oder ein Anwalt für Datenschutzrecht vor allem Frage 2 bestätigen.

1. **Rechtsgrundlage:** Reicht die ausdrückliche Einwilligung (Art. 9 Abs. 2 lit. a DSGVO), oder kommt für die Physiotherapie Art. 9 Abs. 2 lit. h in Verbindung mit Abs. 3 in Betracht (Berufsgeheimnis)?
   *Einschätzung:* Für den Verein die ausdrückliche Einwilligung (lit. a). Lit. h trägt nur die Behandlung durch die Physio selbst; lit. b und h („Arbeitsfähigkeit“) passen nur bei Beschäftigten. Melden Athleten oder Eltern selbst, bleibt es Gesundheitsdatum mit Einwilligung.
2. **Rolle der Physiotherapie:** Handelt eine externe Physiopraxis als eigene Verantwortliche, als Auftragsverarbeiterin des Vereins oder gemeinsam verantwortlich? Braucht es einen Vertrag nach Art. 26 oder 28 DSGVO?
   *Einschätzung:* Getrennte Verantwortliche: die Praxis für ihre Behandlung und ihre eigene Akte (§ 630f BGB, 10 Jahre), der Verein für die Einträge in OpenHockey. OpenHockey ist nicht die Patientenakte der Praxis. Keine Auftragsverarbeitung; Art. 26 nur, wenn die Praxis die Einträge für eigene Behandlungszwecke mitbestimmt. Nötig: Schweigepflichtentbindung (im Einwilligungstext) und eine kurze schriftliche Absprache Verein–Praxis ([Muster](Muster-Absprache-Physiopraxis.md)).
3. **Minderjährige:** Ab welchem Alter ist ein Jugendlicher selbst einwilligungsfähig? Reicht ein Elternteil, oder braucht es beide Sorgeberechtigten? Reicht die zusätzliche Zustimmung des Jugendlichen mit eigenem Konto?
   *Einschätzung:* Es kommt auf die Einsichtsfähigkeit an; ab 14 doppelte Zustimmung ist der sichere Weg (so gebaut, wenn der Jugendliche ein eigenes Konto hat; ohne Konto fragt der Verein ihn und hält das Ja fest). Ein Elternteil genügt im Alltag. Sind sich die Eltern erkennbar uneinig, wartet der Verein.
4. **Aufbewahrung:** Gibt es Gründe für längere Aufbewahrung (Sportunfall, Versicherung der Sportversicherung über den Landessportbund, Haftung)? Wenn ja, für welche Daten und wie lange?
   *Einschätzung:* Für den Verein keine Pflicht; die Unfallmeldung an die Sportversicherung ist ein eigener Vorgang außerhalb von OpenHockey.
5. **Protokoll:** Ist die Aufbewahrung des Protokolls (12 Monate nach Zugriff, solange der Eintrag besteht) angemessen?
   *Einschätzung:* Ja (Nachweis nach Art. 5 Abs. 2).
6. **Spielfähigkeit ohne Einwilligung:** Ist „eingeschränkt“ oder „nicht spielfähig“ bereits ein Gesundheitsdatum? Reicht dafür das berechtigte Interesse am Spielbetrieb, oder braucht auch das eine Einwilligung?
   *Umgesetzt:* Alle drei Stufen sind Gesundheitsdaten (weite Auslegung, EuGH C-21/23), weil sie im Bereich Gesundheit von der Physio kommen. Deshalb nur mit Einwilligung; ohne bleibt die Ausfallmeldung ohne Grund.
7. **Freitext:** Notizfelder können beliebige Diagnosen enthalten. Reichen Hinweise in der Oberfläche, oder sollte der Verein eine Regel für Inhalte festlegen?
   *Einschätzung:* Hinweise plus eine Vereinsregel („keine Diagnosen Dritter, nur was das Training braucht“).
