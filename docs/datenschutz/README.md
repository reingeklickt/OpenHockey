# Datenschutzunterlagen (Vorlagen)

> **Vorlagen, keine Rechtsberatung.** Diese Dateien beschreiben, was OpenHockey technisch tut, damit ein Verein und seine Beratung die Datenschutzprüfung vor dem Start vorbereiten können. Sie ersetzen keine rechtliche Prüfung. Vor dem Einsatz mit einem echten Verein prüfen lassen und an den Verein anpassen (Namen, Ansprechpartner, Hoster, Mailserver, Zwecke).

Verantwortlich im Sinne der DSGVO ist der Verein (oder wer OpenHockey für ihn betreibt), nicht das Projekt OpenHockey. OpenHockey ist Software, die der Verein selbst betreibt.

| Datei | Inhalt |
|---|---|
| [Verarbeitungsverzeichnis.md](Verarbeitungsverzeichnis.md) | Verzeichnis der Verarbeitungstätigkeiten (Art. 30 DSGVO): Zwecke, Betroffene, Daten, Empfänger, Fristen |
| [TOM.md](TOM.md) | Technische und organisatorische Maßnahmen (Art. 32 DSGVO), mit Verweis auf den Code |
| [Loeschkonzept.md](Loeschkonzept.md) | Alle Lösch- und Aufbewahrungsfristen; ein Test hält sie mit dem Code gleich |
| [Dienstleister.md](Dienstleister.md) | Wer außer dem Verein Daten sieht oder transportiert (Hoster, Mailserver, Push-Dienste) |
| [Datenschutzhinweise-Vorlage.md](Datenschutzhinweise-Vorlage.md) | Text für Eltern und Spieler in einfacher Sprache, zum Anpassen und Veröffentlichen |

Die Links zu Impressum und Datenschutzerklärung zeigt die App in der Fußzeile jeder Seite, wenn `IMPRINT_URL` und `PRIVACY_URL` gesetzt sind (siehe [Betrieb](../Betrieb.md)).

Grundsätze, die im Code umgesetzt sind:

- **Datensparsam:** Ausfallmeldungen nur als „nicht verfügbar bis ca. Datum“, ohne Grund und ohne Freitext (keine Gesundheitsdaten). Mails und Push-Texte nennen nur Vornamen, Sperrbildschirme gar keine Kindernamen.
- **Keine Analyse- oder Tracking-Dienste**, keine Werbung, keine Daten an das Projekt OpenHockey.
- **Rollen und Rechte** werden bei jeder Anfrage auf dem Server geprüft. Eltern sehen nur ihre Kinder, Trainer nur ihre Teams, Vereine sind voneinander getrennt.
- **Kinder und Jugendliche:** Eltern handeln bis zur Altersgrenze (Standard 16, je Verein 14 bis 18) für ihr Kind. Eigene Spielerkonten gibt es ab 14. Ab der Altersgrenze sehen Eltern nur mit Zustimmung des Spielers.
