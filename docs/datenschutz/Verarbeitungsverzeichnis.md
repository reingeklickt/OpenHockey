# Verzeichnis der Verarbeitungstätigkeiten (Vorlage, Art. 30 DSGVO)

> Vorlage, keine Rechtsberatung. Vor dem Einsatz prüfen lassen und ergänzen (Angaben in eckigen Klammern).

**Verantwortlicher:** [Name des Vereins, Anschrift, vertretungsberechtigte Person]
**Datenschutzbeauftragte Person (falls benannt):** [Name, Kontakt]
**Betrieb der Software:** [selbst / Dienstleister, siehe Dienstleister.md]
**Software:** OpenHockey [Version], selbst betrieben (Docker Compose), Quellcode unter AGPL-3.0.

Rechtsgrundlagen sind Vorschläge und gehören in die Prüfung. Fristen: siehe [Loeschkonzept.md](Loeschkonzept.md).

## 1. Benutzerkonten und Anmeldung

- **Zweck:** Zugang zur Teamorganisation; nur eingeladene Personen, keine offene Registrierung.
- **Betroffene:** Eltern, Spieler ab 14, Trainerstab, Admins, Kaderverantwortliche.
- **Daten:** Name, E-Mail, Passwort (nur als Hash), Sitzungen (IP-Adresse, Browserkennung), Rollen im Verein, Benachrichtigungseinstellungen.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO (Mitgliedschaft), für Eltern lit. f bzw. b.
- **Empfänger:** Admins des Vereins; Mailserver für Einladung und „Passwort vergessen“.
- **Frist:** Sitzung 14 Tage, Einladungslink 7 Tage, Passwort-Link 1 Stunde; Rollen im Verein, bis der Admin sie entzieht oder die Person aus dem Verein entfernt; Konto bis zur Löschung durch die Person (Anonymisierung).

## 2. Stammdaten von Spielern und Teams

- **Zweck:** Kader, Saisons und Teams führen; Altersklassen und Altersgrenzen.
- **Betroffene:** Spieler (Kinder und Jugendliche), Eltern.
- **Daten:** Vor- und Nachname, Geburtsdatum, Teamzugehörigkeit je Saison, Verknüpfung zu Eltern-Konten, eigenes Spielerkonto ab 14, Zustimmung zum Eltern-Zugriff ab der Altersgrenze.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO.
- **Empfänger:** Admins, Kaderverantwortliche; Trainerstab nur für eigene Teams; Eltern nur für eigene Kinder.
- **Frist:** Bis zur Anonymisierung (auf Antrag oder durch den Admin). Keine automatische Löschung nach Austritt (offener Punkt im Löschkonzept).

## 3. Termine, Zusagen und Ausfallmeldungen

- **Zweck:** Training und Spiele planen, Zu- und Absagen sammeln.
- **Betroffene:** Spieler, Eltern, Trainerstab.
- **Daten:** Termine (Zeit, Ort, Notiz), Zu- und Absagen je Spieler, wer geantwortet hat; Ausfallmeldung nur „nicht verfügbar bis ca. Datum“ (kein Grund, kein Freitext, keine Gesundheitsdaten).
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b DSGVO.
- **Empfänger:** Trainerstab des Teams sieht Namen; Eltern sehen nur Zahlen und das eigene Kind.
- **Frist:** Vergangene Zusagen bleiben als Teamstatistik, beim Anonymisieren ohne Personenbezug.

## 4. Helferdienste und Fahrgemeinschaften

- **Zweck:** Dienste (z. B. Kiosk, Zeitnehmer) und Fahrten zu Auswärtsspielen organisieren.
- **Betroffene:** Eltern, Spieler.
- **Daten:** Eintragungen in Dienste, angebotene Fahrten (Abfahrtsort und -zeit, Plätze), Mitfahrer.
- **Rechtsgrundlage (Vorschlag):** Art. 6 Abs. 1 lit. b oder f DSGVO.
- **Empfänger:** Trainerstab und Eltern des Teams (Namen der Mitfahrer nur für Fahrer und deren Eltern).
- **Frist:** wie Termine; künftige Einträge entfallen beim Löschen.

## 5. Benachrichtigungen per E-Mail und Push

- **Zweck:** Über neue, geänderte und abgesagte Termine informieren, an fehlende Zusagen und Dienste erinnern.
- **Betroffene:** alle Konten (abbestellbar, außer Einladungen und Sicherheitsmails).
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

## 7. Auskunft, Löschung und Einwilligung

- **Zweck:** Betroffenenrechte (Art. 15, 17 DSGVO) und Einwilligungen des Vereins (z. B. Fotos) verwalten.
- **Betroffene:** Eltern, Spieler.
- **Daten:** Auskunftsexport, Löschanträge, Einwilligungen mit Textversion und Zeitpunkt.
- **Empfänger:** Admins.
- **Frist:** Einwilligungen als Nachweis bis zur Anonymisierung; siehe Löschkonzept.

## 8. Audit-Log und Sicherungen

- **Zweck:** Nachvollziehbarkeit von Änderungen (wer hat wann was geändert); Wiederherstellung nach Fehlern.
- **Daten:** Konto-ID, Aktion, betroffene IDs (bei Einladungen die E-Mail, beim Konto löschen geschwärzt); Sicherungen enthalten die ganze Datenbank.
- **Empfänger:** Betreiber des Servers.
- **Frist:** Audit-Log unbegrenzt (offener Punkt); Sicherungen 7 Tage, 4 Wochen, 3 Monate.
