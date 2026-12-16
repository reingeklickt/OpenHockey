# Schwellwertanalyse zur Datenschutz-Folgenabschätzung (Vorlage)

> Vorlage, keine Rechtsberatung. Vom Verein zu prüfen, anzupassen und aufzubewahren (Nachweis nach Art. 5 Abs. 2 DSGVO).

Eine Datenschutz-Folgenabschätzung (DSFA, Art. 35 DSGVO) ist nötig, wenn eine Verarbeitung voraussichtlich ein hohes Risiko für die Betroffenen hat. Die Aufsichtsbehörden prüfen das in der Regel an den neun Kriterien der Leitlinien WP 248; ab zwei erfüllten Kriterien ist eine DSFA meist erforderlich. Dazu kommen die Muss-Listen der deutschen Aufsichtsbehörden.

## Geltungsbereich

OpenHockey für die Teamorganisation: Konten, Teams, Termine, Zusagen, Ausfallmeldungen („nicht verfügbar bis ca. Datum“, ohne Grund), Helferdienste, Fahrgemeinschaften, Benachrichtigungen, Kalender-Abo, Kontaktliste mit Freigabe, sportliche Angaben (Position, Schusshand, Rückennummer, optional Größe und Gewicht), Gruppen und Ämter, Mitteilungen und Abstimmungen (auch anonym, ohne Zuordnung der Stimme), Training (Übungen, Pläne, Anwesenheit ohne Grund für das Fehlen).

**Nicht enthalten:** Gesundheitsdaten, Leistungstests, Belastungswerte, Wellness-Abfragen, Videoanalyse. Für diese späteren Bereiche ist vor dem Bau eine eigene Prüfung und wahrscheinlich eine volle DSFA nötig (Art. 9 DSGVO, Kinder).

## Kriterien

| Kriterium (WP 248) | Erfüllt? | Begründung |
|---|---|---|
| Bewerten oder Einstufen (Scoring, Profiling) | nein | Keine Bewertung von Personen; sportliche Angaben sind Stammdaten, keine Leistungsbewertung |
| Automatisierte Entscheidung mit Rechtswirkung | nein | Nichts wird automatisch entschieden; Erinnerungen sind reine Hinweise |
| Systematische Überwachung | nein | Keine Ortung, kein Tracking, keine Analyse von Nutzungsverhalten |
| Besondere Kategorien (Art. 9) oder höchst persönliche Daten | nein | Ausfall ohne Grund, keine Gesundheitsdaten; Größe und Gewicht nur auf Vereinsschalter, Standard aus |
| Verarbeitung in großem Umfang | nein | Ein Verein, typischerweise einige hundert Personen |
| Abgleichen oder Zusammenführen von Datensätzen | nein | Kein Abgleich mit fremden Quellen; CSV-Import nur aus eigenen Vereinsdaten |
| Schutzbedürftige Betroffene | **ja** | Kinder und Jugendliche |
| Neue Technologien | nein | Übliche Web-Anwendung; Push über Standard-Webdienste |
| Verhinderung der Rechteausübung oder eines Vertrags | nein | Teilnahme am Sport hängt nicht von OpenHockey ab |

## Ergebnis

Ein Kriterium ist erfüllt (schutzbedürftige Betroffene). Die Verarbeitung steht nicht auf der Muss-Liste der Aufsichtsbehörden für Vereinsverwaltung ohne besondere Kategorien. **Eine volle DSFA ist für den beschriebenen Umfang voraussichtlich nicht erforderlich.**

Ausgleichende Maßnahmen für Kinder und Jugendliche: Eltern handeln bis zur Altersgrenze, Kindernamen nicht auf Sperrbildschirmen und nicht im Kalender-Abo, Eltern sehen von anderen Kindern nur Zahlen, Kontaktdaten nur mit Freigabe, Rechte werden auf dem Server geprüft, Vereine sind getrennt (siehe [TOM.md](TOM.md)).

## Neu prüfen, wenn

- Gesundheits-, Leistungs- oder Belastungsdaten, Wellness-Abfragen oder Videos dazukommen,
- Daten mit anderen Stellen (Verband, Fitness-Tracker) ausgetauscht werden,
- mehrere Vereine auf einer gemeinsamen Instanz betrieben werden,
- sich Zweck oder Umfang wesentlich ändern.

Geprüft am [Datum] von [Name, Funktion im Verein].
