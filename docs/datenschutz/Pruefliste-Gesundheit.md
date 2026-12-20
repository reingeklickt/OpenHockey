# Prüfliste Gesundheit (v0.9.0, zu #33)

> **Vorlage, keine Rechtsberatung.** Der Bereich „Gesundheit“ ist im Verein Standard **aus**. Vor dem Einschalten bei einem echten Verein müssen die Fragen unten rechtlich geklärt und eine volle Datenschutz-Folgenabschätzung erstellt sein (siehe [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

## Was OpenHockey technisch tut

- **Daten:** Verletzungen und Erkrankungen (Art, Kurzbeschreibung, optional Körperregion, seit wann, Notiz, Abschluss), Behandlungen bzw. Verlauf (Datum, Notiz), Spielfähigkeit (spielfähig, eingeschränkt, nicht spielfähig, optional „bis“), Protokoll der Lesezugriffe (wer, wann, Übersicht/Eintrag/Auskunft).
- **Rechte:** Details nur mit `health:record`. Keine Standardrolle hat dieses Recht, auch der Admin nicht; der Admin vergibt es über eine Gruppe (z. B. „Physio“ mit „Team sehen“ und „Verletzungen und Behandlungen erfassen und lesen“). Cheftrainer, Co-Trainer und Teammanager sehen nur die Spielfähigkeit (`health:status`). Der Admin ohne Teambezug sieht nichts.
- **Einwilligung:** Einträge nur mit Einwilligung (`consents.purpose = 'health'`): Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst. Die Spielfähigkeit lässt sich auch ohne Einwilligung setzen (ohne Diagnose, für den Spielbetrieb).
- **Protokoll:** Jeder Lesezugriff anderer (Teamübersicht, Spieler öffnen, Auskunft) schreibt in derselben Transaktion eine Zeile; ohne Zeile keine Antwort. Kein Ändern oder Löschen über die API. Spieler und Eltern sehen das Protokoll unter „Mein Konto → Gesundheit“.
- **Löschen:** Widerruf löscht alle Einträge und Behandlungen sofort (Spielfähigkeit und Protokoll bleiben). Abgeschlossene Einträge 12 Monate nach dem Abschluss, offene nie automatisch. Protokollzeilen 12 Monate nach dem Zugriff, sobald der gelesene Eintrag nicht mehr existiert. Anonymisieren des Spielers löscht alles.

## Offene Rechtsfragen

1. **Rechtsgrundlage:** Reicht die ausdrückliche Einwilligung (Art. 9 Abs. 2 lit. a DSGVO), oder kommt für die Physiotherapie Art. 9 Abs. 2 lit. h in Verbindung mit Abs. 3 in Betracht (Berufsgeheimnis)?
2. **Rolle der Physiotherapie:** Handelt eine externe Physiopraxis als eigene Verantwortliche, als Auftragsverarbeiterin des Vereins oder gemeinsam verantwortlich? Braucht es einen Vertrag nach Art. 26 oder 28 DSGVO?
3. **Minderjährige:** Ab welchem Alter ist ein Jugendlicher selbst einwilligungsfähig? Reicht ein Elternteil, oder braucht es beide Sorgeberechtigten? Reicht die zusätzliche Zustimmung des Jugendlichen mit eigenem Konto?
4. **Aufbewahrung:** Gibt es Gründe für längere Aufbewahrung (Sportunfall, Versicherung der Sportversicherung über den Landessportbund, Haftung)? Wenn ja, für welche Daten und wie lange?
5. **Protokoll:** Ist die Aufbewahrung des Protokolls (12 Monate nach Zugriff, solange der Eintrag besteht) angemessen?
6. **Spielfähigkeit ohne Einwilligung:** Ist „eingeschränkt“ oder „nicht spielfähig“ bereits ein Gesundheitsdatum? Reicht dafür das berechtigte Interesse am Spielbetrieb, oder braucht auch das eine Einwilligung?
7. **Freitext:** Notizfelder können beliebige Diagnosen enthalten. Reichen Hinweise in der Oberfläche, oder sollte der Verein eine Regel für Inhalte festlegen?
