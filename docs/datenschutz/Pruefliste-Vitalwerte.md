# Prüfliste Körper- und Vitalwerte (M21)

> **Vorlage, keine Rechtsberatung.** Der Bereich „Körper- und Vitalwerte“ ist im Verein Standard **aus**. Vor dem Einschalten bei einem echten Verein müssen die Fragen unten rechtlich geklärt und eine volle Datenschutz-Folgenabschätzung erstellt sein (siehe [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

## Was OpenHockey technisch tut

- **Daten:** je Messtag Körperfettanteil, Muskelmasse, Ruhepuls, Blutdruck (oberer und unterer Wert, nur zusammen), höchster Puls im Ausdauertest. Katalog-Kategorie `vital`, Schlüssel mit Präfix `vital_` (für eigene Werte gesperrt). Größe, Sitzhöhe und Gewicht bleiben Körpermaße (Leistungstests, ohne Einwilligung, nur mit Vereinsschalter); der BMI wird nur angezeigt, erst ab 18 und nie gespeichert.
- **Alter:** Vitalwerte erst ab 14 Jahren am Messtag (Entscheidung 21.12.2026). Darunter gibt es keine Einwilligung und der Server lehnt jeden Wert ab.
- **Einwilligung:** nur mit Einwilligung (`consents.purpose = 'vital'`): Volljährige selbst, für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst. Ohne Einwilligung lehnt der Server das Speichern ab.
- **Rechte:** sehen und eintragen: der Spieler, seine Eltern und der Trainerstab mit `test:manage` und Teambezug im aktuellen Team. Andere Spieler und Eltern nie (auch nicht mit dem Teamschalter „ganzes Team“ der Leistungstests), Admin ohne Teambezug nicht.
- **Protokoll:** jeder Lesezugriff des Trainerstabs sowie jedes Eintragen und Löschen schreibt eine Zeile (wer, wann, was, ohne Werte; Tabelle `vital_access_log`). Das Audit-Log nennt nur Maße und Tag, keine Werte. Die Auskunft enthält das Protokoll.
- **Löschen:** Widerruf löscht alle Vitalwerte sofort. Der stündliche Lauf löscht Werte zwei Jahre nach der Messung und Werte ohne laufende Einwilligung, Protokollzeilen nach 12 Monaten. Anonymisieren löscht alles.

## Rechtsfragen

1. **Altersgrenze 14:** Ist 14 als Untergrenze angemessen, oder sollen Vitalwerte erst ab 16 (Einwilligungsfähigkeit nach Art. 8 DSGVO als Anhalt) erhoben werden?
2. **Einwilligung bei Minderjährigen:** Reicht ein Elternteil plus Zustimmung des Jugendlichen mit Konto, wie bei Gesundheit gebaut?
3. **Frist zwei Jahre:** Ist die Aufbewahrung über zwei Saisons für den Zweck (Entwicklung über die Zeit) erforderlich, oder genügen 12 Monate wie bei Wellness?
4. **Messung durch Dritte:** Misst eine externe Stelle (z. B. Körperfettwaage beim Sportmediziner), wer ist verantwortlich für die Messung, wer für die Werte in OpenHockey?
5. **Blutdruck und Puls bei Auffälligkeiten:** Braucht es einen Hinweis an Eltern oder einen Arzt, wenn ein Wert auffällig ist? OpenHockey bewertet Vitalwerte bewusst nicht (keine Richtwerte, keine Ampel).
