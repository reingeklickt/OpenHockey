# Schwellwertanalyse zur Datenschutz-Folgenabschätzung (Vorlage)

> Vorlage, keine Rechtsberatung. Vom Verein zu prüfen, anzupassen und aufzubewahren (Nachweis nach Art. 5 Abs. 2 DSGVO).

Eine Datenschutz-Folgenabschätzung (DSFA, Art. 35 DSGVO) ist nötig, wenn eine Verarbeitung voraussichtlich ein hohes Risiko für die Betroffenen hat. Die Aufsichtsbehörden prüfen das in der Regel an den neun Kriterien der Leitlinien WP 248; ab zwei erfüllten Kriterien ist eine DSFA meist erforderlich. Dazu kommen die Muss-Listen der deutschen Aufsichtsbehörden.

## Geltungsbereich

OpenHockey für die Teamorganisation: Konten, Teams, Termine, Zusagen, Ausfallmeldungen („nicht verfügbar bis ca. Datum“, ohne Grund), Helferdienste, Fahrgemeinschaften, Benachrichtigungen, Kalender-Abo, Kontaktliste mit Freigabe, sportliche Angaben (Position, Schusshand, Rückennummer, optional Größe, Sitzhöhe und Gewicht), Gruppen und Ämter, Mitteilungen und Abstimmungen (auch anonym, ohne Zuordnung der Stimme), Training (Übungen, Pläne, Anwesenheit ohne Grund für das Fehlen), Spiele und Statistik (Aufstellung, Spielereignisse wie Tore, Vorlagen und Strafen, daraus gerechnete Werte je Athlet und Saison; Gegner nur als Rückennummer), Leistungstests (M16: sportmotorische Tests wie Sprint, Sprung oder Ausdauerlauf an Testtagen, Verlauf je Athlet, Richtwerte je Altersspanne, die der Verein selbst einträgt; keine Gesundheitsdaten, keine Belastungs- oder Wellnesswerte), Spielerpässe (M23: Verband, Nummer, Gültigkeit) und Karriere (M24: Stationen und Erfolge, dazu Stationen, Statistik und Testergebnisse früherer Vereine, wenn die Familie eine Karrieredatei einliest oder den Verein darum bittet).

**Ab v0.9.0 abschaltbar dazu:** Wellness-Check-in (Modul „Wellness“), Belastung nach Training und Spiel (Modul „Belastung“), Fitnessdaten aus Dateien und vom Konto beim Anbieter (Modul „Fitnessdaten“), seit M21 Körper- und Vitalwerte (Modul „Körper- und Vitalwerte“), Verletzungen, Behandlungen und Spielfähigkeit (Modul „Gesundheit“, siehe [Pruefliste-Gesundheit.md](Pruefliste-Gesundheit.md)) und Spielvideos mit Markierungen und Freigaben (Modul „Video“, siehe [Pruefliste-Video.md](Pruefliste-Video.md)), alle Standard aus; Gesundheitsdaten nach Art. 9 nur mit ausdrücklicher Einwilligung; für Minderjährige willigt ein Elternteil ein, bei Wellness, Belastung und Fitnessdaten zusätzlich nur mit Vereinsschalter. Schaltet ein Verein eines dieser Module ein, ist die Schwelle überschritten (Art. 9, Kinder, bei Video systematische Aufnahme von Kindern): dann vor dem Einschalten eine volle DSFA erstellen ([Vorlage](DSFA-Vorlage.md)) und rechtlich prüfen lassen. Für Wellness und Fitnessdaten kommt die Muss-Liste dazu: Nr. 16 und 17 nennen Gesundheitsdaten, die über Apps, Fitnessarmbänder oder Smartphones laufend erhoben und zentral gespeichert werden (Fassung 17.10.2018). Wer eine DSFA machen muss, braucht nach § 38 Abs. 1 Satz 2 BDSG auch eine datenschutzbeauftragte Person, unabhängig von der Zahl der Beschäftigten (Stand 26.12.2026).

**Ab v0.14.0 abschaltbar dazu, in den Kriterien unten noch nicht bewertet:** Mitglieder und Adressen mit Mitgliederbereich, öffentlichem Aufnahmeantrag und Bestandsmeldung (M27), Finanzen mit Rechnungen und Zahlungen (M29) und das Vereinskonto bei Google Workspace oder Microsoft 365 (M26), alle Standard aus. Wer eines davon einschaltet, geht die Kriterien dafür vorher selbst durch. Anzusehen sind vor allem der Umfang (alle Mitglieder statt nur der Teams), das Verknüpfen von Kader, Adressbuch und Zahlungen und der Aufnahmeantrag für Personen unter 18. Was gespeichert wird, steht im [Verarbeitungsverzeichnis](Verarbeitungsverzeichnis.md), Abschnitte 1, 2t, 2u und 6b.

**Ohne diese Module nicht enthalten:** Gesundheitsdaten, Belastungswerte, Wellness-Abfragen, Körper- und Vitalwerte, Videoanalyse. Diese Bereiche gibt es seit v0.9.0 (Körper- und Vitalwerte seit v0.9.1) nur als Module (Standard aus); vor dem Einschalten ist eine volle DSFA nötig (Art. 9 DSGVO, Kinder, siehe oben).

## Kriterien

| Kriterium (WP 248) | Erfüllt? | Begründung |
|---|---|---|
| Bewerten oder Einstufen (Scoring, Profiling) | **Grenzfall** | Sportliche Angaben sind Stammdaten. Die Spielstatistik (z. B. Plus/Minus, Fangquote, Strafminuten je Athlet und Saison) beschreibt aber die sportliche Leistung einzelner Kinder und Jugendlicher und kann als Bewertung persönlicher Aspekte gelten. Dafür spricht zusätzlich: Die Tabelle der Statistik ist standardmäßig nach Punkten sortiert (Torhüter nach Fangquote) und wirkt mit Namen wie eine Rangliste. Dagegen spricht: nur Zählen von Spielereignissen, keine Note oder Gesamtwertung, keine automatische Folge, nur im eigenen Team sichtbar, Eltern und Athleten sehen standardmäßig nur das eigene Kind (dann ohne Vergleich mit anderen Namen). Leistungstests (M16) verstärken den Grenzfall: Werte je Kind über Jahre und ein Urteil „Richtwert erreicht / nicht erreicht“. Dagegen: Richtwerte trägt der Verein selbst ein, keine Gesamtnote, keine automatische Folge (z. B. keine Kaderentscheidung), Athleten und Eltern sehen standardmäßig nur eigene Werte (Schalter je Team), das Richtwert-Urteil nur bei eigenen Werten, Körpermaße anderer nie |
| Automatisierte Entscheidung mit Rechtswirkung | nein | Nichts wird automatisch entschieden; Erinnerungen sind reine Hinweise |
| Systematische Überwachung | nein | Keine Ortung, kein Tracking, keine Analyse von Nutzungsverhalten |
| Besondere Kategorien (Art. 9) oder höchst persönliche Daten | nein | Ausfall ohne Grund, keine Gesundheitsdaten; Größe, Sitzhöhe und Gewicht nur auf Vereinsschalter, Standard aus |
| Verarbeitung in großem Umfang | nein | Ein Verein, typischerweise einige hundert Personen |
| Abgleichen oder Zusammenführen von Datensätzen | nein | Kein Abgleich mit fremden Quellen; CSV-Import nur aus eigenen Vereinsdaten |
| Schutzbedürftige Betroffene | **ja** | Kinder und Jugendliche |
| Neue Technologien | nein | Übliche Web-Anwendung; Push über Standard-Webdienste |
| Verhinderung der Rechteausübung oder eines Vertrags | nein | Teilnahme am Sport hängt nicht von OpenHockey ab |

## Ergebnis

Ein Kriterium ist erfüllt (schutzbedürftige Betroffene). Die Verarbeitung steht nicht auf der Muss-Liste der Aufsichtsbehörden für den nicht-öffentlichen Bereich (abgeglichen mit der Liste der DSK, Fassung 17.10.2018: Nr. 7 setzt eine umfangreiche Veröffentlichung oder Weitergabe an Dritte für Entscheidungen voraus, Nr. 17 besondere Kategorien nach Art. 9; beides liegt nicht vor). Die Liste der eigenen Landesbehörde vor dem Einsatz mit Abrufdatum prüfen.

- **Ohne den Bereich „Spiele und Statistik“:** Eine volle DSFA ist voraussichtlich nicht erforderlich.
- **Mit dem Bereich „Spiele und Statistik“:** Wer die Spielstatistik als Bewertung einstuft, kommt auf zwei Kriterien; ab zwei ist eine DSFA meist erforderlich. **Empfehlung: Vor dem ersten Einsatz mit echten Athleten eine schlanke DSFA für diesen Bereich erstellen** (Zweck, Erforderlichkeit, Risiken wie Bloßstellen schwacher Athleten, Maßnahmen unten) oder den Bereich unter **Verwaltung → Module** bis dahin ausschalten. Wer die Statistik nicht als Bewertung einstuft, hält die Begründung hier schriftlich fest (Art. 5 Abs. 2 DSGVO).
- **Mit dem Bereich „Einschätzungen“ (Standard aus):** Punkte und Texte zu einzelnen Athleten sind eine Bewertung, damit sind in der Regel zwei Kriterien erfüllt. **Empfehlung: vor dem Einschalten eine schlanke DSFA erstellen.** Ausgleichend wirken: kein Gesamtwert und keine Rangliste, sichtbar nur für die Trainer der eigenen Teams, für die Familie nur nach Freigabe, Löschung nach 24 Monaten.

Ausgleichende Maßnahmen für Kinder und Jugendliche: Eltern handeln bis zur Altersgrenze, Kindernamen nicht auf Sperrbildschirmen und nicht im Kalender-Abo, Eltern sehen von anderen Kindern nur Zahlen (in Statistik und Spielbericht Namen nur, wenn der Trainerstab sie für das Team freigibt; in der Aufstellung nie), Kontaktdaten nur mit Freigabe, Rechte werden auf dem Server geprüft, Vereine sind getrennt (siehe [TOM.md](TOM.md)).

## Neu prüfen, wenn

- Gesundheits-, Leistungstest- oder Belastungsdaten, Wellness-Abfragen oder Videos dazukommen,
- die Spielstatistik erweitert wird (z. B. Ranglisten, Noten, Weitergabe an Verband oder Scouting),
- Daten mit anderen Stellen (Verband, Fitness-Tracker) ausgetauscht werden,
- mehrere Vereine auf einer gemeinsamen Instanz betrieben werden,
- die automatische Erkennung im Video eingeschaltet oder ihr Modell getauscht wird,
- eine Erweiterung eines anderen Anbieters Daten bekommt,
- sich Zweck oder Umfang wesentlich ändern.

Geprüft am [Datum] von [Name, Funktion im Verein].
