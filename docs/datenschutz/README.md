# Datenschutzunterlagen (Vorlagen)

> **Vorlagen, keine Rechtsberatung.** Diese Dateien beschreiben, was OpenHockey technisch tut, damit ein Verein und seine Beratung die Datenschutzprüfung vor dem Start vorbereiten können. Sie ersetzen keine rechtliche Prüfung. Vor dem Einsatz mit einem echten Verein prüfen lassen und an den Verein anpassen (Namen, Ansprechpartner, Hoster, Mailserver, Zwecke).

Verantwortlich im Sinne der DSGVO ist der Verein (oder wer OpenHockey für ihn betreibt), nicht das Projekt OpenHockey. OpenHockey ist Software, die der Verein selbst betreibt.

| Datei | Inhalt |
|---|---|
| [Verarbeitungsverzeichnis.md](Verarbeitungsverzeichnis.md) | Verzeichnis der Verarbeitungstätigkeiten (Art. 30 DSGVO): Zwecke, Betroffene, Daten, Empfänger, Fristen |
| [TOM.md](TOM.md) | Technische und organisatorische Maßnahmen (Art. 32 DSGVO), mit Verweis auf den Code |
| [Loeschkonzept.md](Loeschkonzept.md) | Alle Lösch- und Aufbewahrungsfristen; ein Test hält sie mit dem Code gleich |
| [Dienstleister.md](Dienstleister.md) | Wer außer dem Verein Daten sieht oder transportiert (Hoster, Mailserver, Push-Dienste) |
| [Datenschutzhinweise-Vorlage.md](Datenschutzhinweise-Vorlage.md) | Text für Eltern und Athleten in einfacher Sprache, zum Anpassen und Veröffentlichen |
| [Pruefliste-Gesundheit.md](Pruefliste-Gesundheit.md) | Was der Bereich „Gesundheit“ (v0.9.0, Standard aus) technisch tut und welche Rechtsfragen vor dem Einschalten zu klären sind (#33) |
| [Pruefliste-Vitalwerte.md](Pruefliste-Vitalwerte.md) | Was der Bereich „Körper- und Vitalwerte“ (M21, Standard aus) technisch tut und welche Rechtsfragen vor dem Einschalten zu klären sind |
| [Pruefliste-Video.md](Pruefliste-Video.md) | Was der Bereich „Video“ (v0.9.0, Standard aus) technisch tut und welche Rechtsfragen vor dem Einschalten zu klären sind (#49) |
| [DSFA-Vorlage.md](DSFA-Vorlage.md) | Ausfüllbare Datenschutz-Folgenabschätzung (Art. 35 DSGVO) für Wellness, Belastung, Fitnessdaten, Vitalwerte, Gesundheit und Video, mit vorbewerteten Risiken und Maßnahmen |
| [Muster-Absprache-Physiopraxis.md](Muster-Absprache-Physiopraxis.md) | Kurze Absprache mit einer externen Praxis, die im Bereich „Gesundheit“ einträgt: Verantwortung, Umfang, Schweigepflicht, Zugang |
| [DSFA-Schwellwert.md](DSFA-Schwellwert.md) | Schwellwertprüfung zur Datenschutz-Folgenabschätzung: Für die Teamorganisation (ohne Gesundheitsdaten) voraussichtlich keine volle DSFA nötig; für „Spiele und Statistik“ (Grenzfall „Bewerten oder Einstufen“) Empfehlung einer schlanken DSFA vor dem ersten Einsatz mit echten Athleten, sonst den Bereich ausschalten; für Wellness, Belastung, Fitnessdaten, Gesundheit und Video (v0.9.0) sowie Körper- und Vitalwerte (v0.9.1), alle Standard aus, eine volle DSFA vor dem Einschalten; und wann neu zu prüfen ist |

Die Links zu Impressum und Datenschutzerklärung zeigt die App in der Fußzeile jeder Seite, wenn `IMPRINT_URL` und `PRIVACY_URL` gesetzt sind (siehe [Betrieb](../Betrieb.md)).

Grundsätze, die im Code umgesetzt sind:

- **Datensparsam:** Ausfallmeldungen nur als „nicht verfügbar bis ca. Datum“, ohne Grund und ohne Freitext (keine Gesundheitsdaten). Mails und Push-Texte nennen nur Vornamen, Sperrbildschirme gar keine Kindernamen.
- **Keine Analyse- oder Tracking-Dienste**, keine Werbung, keine Daten an das Projekt OpenHockey.
- **Rollen und Rechte** werden bei jeder Anfrage auf dem Server geprüft. Eltern sehen nur ihre Kinder, Trainer nur ihre Teams, Vereine sind voneinander getrennt.
- **Sensible Bereiche** (Wellness, Belastung, Fitnessdaten, Gesundheit, Video seit v0.9.0, Körper- und Vitalwerte seit M21): im Verein Standard aus, Daten zu einer Person nur mit Einwilligung je Zweck (für Minderjährige ein Elternteil, Jugendliche mit eigenem Konto zusätzlich selbst; auch für die Spielfähigkeit; bei Video für Markieren und persönliches Teilen und, wenn Athleten unter 14 im Team sind, für neue Videos des Teams), Widerruf löscht die Daten des Zwecks; bei Wellness, Belastung und Fitnessdaten für Minderjährige zusätzlich nur mit Vereinsschalter.
- **Kinder und Jugendliche:** Eltern handeln bis zur Altersgrenze (Standard 16, je Verein 14 bis 18) für ihr Kind. Eigene Athletenkonten gibt es ab 14. Ab der Altersgrenze sehen Eltern nur mit Zustimmung des Athleten; ihre eigene Einwilligung können sie bis zum 18. Geburtstag weiter widerrufen.

## Vor dem Start im Verein (organisatorisch)

OpenHockey kann vieles technisch absichern, aber einige Schritte liegen beim Verein. Vorlagen, keine Rechtsberatung:

- **Beschluss:** Die Einführung per Vorstandsbeschluss festhalten (wer betreibt, wer ist Admin, welche Teams).
- **Satzung und Datenschutzordnung:** prüfen, ob sie die Verarbeitung für die Teamorganisation abdecken; sonst ergänzen.
- **Informieren:** Mitglieder und Eltern vor dem Start informieren und die Datenschutzhinweise (Vorlage oben) unter `PRIVACY_URL` veröffentlichen.
- **Vertraulichkeit:** Admins und Trainerstab schriftlich auf die Vertraulichkeit verpflichten.
- **Datenschutzbeauftragte Person:** prüfen, ob der Verein eine benennen muss (§ 38 BDSG): in der Regel ab 20 Personen, die ständig mit personenbezogenen Daten am Computer umgehen, **und unabhängig von der Zahl, sobald eine Datenschutz-Folgenabschätzung Pflicht ist**. Das betrifft jeden Verein, der Wellness, Belastung, Fitnessdaten, Vitalwerte, Gesundheit oder Video einschaltet. Stand 26.12.2026; eine Abschaffung der Vorschrift ist angekündigt, aber nicht beschlossen.
- **Hosting durch Dritte:** Betreibt jemand anderes OpenHockey für den Verein, vorher einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO) schließen. Das Projekt selbst betreibt keine Instanz für Vereine: Die Instanz des Maintainers enthält nur Testdaten. Jeder Verein betreibt OpenHockey selbst oder über einen eigenen Dienstleister.
