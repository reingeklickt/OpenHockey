# Dienstleister und Empfänger (Vorlage)

> Vorlage, keine Rechtsberatung. Angaben in eckigen Klammern ergänzen.

OpenHockey läuft auf einem Server, den der Verein selbst betreibt oder betreiben lässt. Das Projekt OpenHockey bekommt keine Daten. Es gibt keine Analyse-, Tracking- oder Werbedienste.

| Dienst | Wofür | Welche Daten | Vertrag / Hinweis |
|---|---|---|---|
| Hoster des Servers [Name] | Betrieb der App und der Datenbank, Sicherungen | alle Daten in OpenHockey | Auftragsverarbeitungsvertrag nötig; Standort EU empfohlen |
| Mailserver (SMTP) [Name] | Einladungen, Passwort vergessen, Benachrichtigungen, Erinnerungen | E-Mail-Adresse, Name, Vornamen der Kinder im Text | Auftragsverarbeitungsvertrag nötig (z. B. Mailanbieter des Vereins). Bei Microsoft 365 gilt der Auftragsverarbeitungsvertrag von Microsoft (Data Protection Addendum, Teil der Lizenzbedingungen); Microsoft verarbeitet in der EU-Datengrenze, Übermittlungen in die USA nach dem EU-US Data Privacy Framework |
| Push-Dienste der Browserhersteller: Google (FCM), Mozilla, Apple, Microsoft | Push-Meldungen aufs Handy (nur wenn eingeschaltet und VAPID gesetzt) | Geräte-Endpunkt, Zeitpunkt, IP des Servers; Inhalt Ende-zu-Ende verschlüsselt | Kein Vertrag möglich; in den Datenschutzhinweisen nennen. Ohne VAPID-Schlüssel ist Push aus |
| Kalenderanbieter der Person (Google, Apple, Microsoft u. a.) | Kalender-Abo (nur wenn der Verein es einschaltet und die Person es anlegt) | Termine mit Ort und Notiz, keine Kindernamen | Entscheidung der Person; im Verein standardmäßig aus |
| Fitness-Anbieter: Polar (Finnland, EU) | Fitnessdaten vom Konto des Spielers holen (nur wenn der Verein Zugangsdaten hinterlegt und die Person einwilligt und verbindet) | an den Anbieter: zufällige Kennung, Zugangsdaten des Vereins, IP des Servers; vom Anbieter: Trainingszeiten, Anstrengung, Schlaf | Der Verein schließt die Nutzungsbedingungen der Schnittstelle selbst ab; der Anbieter ist eigener Verantwortlicher; in den Datenschutzhinweisen nennen |
| Verbandssystem [Name, optional] | Spielplan und Ergebnisse abrufen (nur wenn der Verein unter „Anschlüsse“ Zugangsdaten hinterlegt) | an den Anbieter: Zugangsdaten des Vereins, Kennung von Wettbewerb und Team, IP des Servers; vom Anbieter: Termine, Teamnamen, Orte, Endstände. Keine Personendaten | Kein Auftragsverarbeitungsvertrag nötig, solange nur Spiele abgerufen werden; der Verein schließt die Nutzungsbedingungen selbst ab und braucht je nach Anbieter die schriftliche Zustimmung der Liga |
| Erweiterung [Name, optional] | [Zweck der Erweiterung], nur wenn der Betreiber sie installiert und der Verein sie einschaltet | nur bestätigte Daten: Teams, Termine, Namen mit Position und Rückennummer; von Personen, die sie öffnen, Rolle, Teams, Sprache und eine Kennung ohne Namen; die Seite sieht außerdem die IP-Adresse | Läuft sie auf dem Server des Vereins, entfällt der Vertrag; sonst Auftragsverarbeitungsvertrag nötig. Angaben zu Speicherung und Löschfrist stehen unter Einstellungen → Erweiterungen |
| S3-kompatibler Video-Speicher [Name, optional] | umgewandelte Videos, wenn `VIDEO_STORAGE=s3` gesetzt ist | Videos (Bild und Ton von Spielern), keine Namen | Auftragsverarbeitungsvertrag nötig, wenn der Speicher bei einem Anbieter liegt; selbst gehostet entfällt der Eintrag |
| Analyse-Dienst für Videos [Name, optional] | Personen im Bild erkennen, wenn `VIDEO_ANALYSIS_URL` auf einen fremden Rechner zeigt | einzelne Bilder aus Videos (Spieler erkennbar), ohne Namen, Verein und Zeit; keine Speicherung | Auftragsverarbeitungsvertrag nötig; auf dem Server des Vereins entfällt der Eintrag |
| Speicher für die Kopie außer Haus [Name, optional] | verschlüsselte Kopie der Sicherungen | ganze Datenbank, verschlüsselt (z. B. restic) | Auftragsverarbeitungsvertrag nötig, wenn nicht Ende-zu-Ende verschlüsselt |
| Überwachung [Name, optional] | prüft `/api/health` von außen | keine personenbezogenen Daten (nur Status und Version) | — |

Spätere Anbindungen (z. B. Spielberichte aus hockey.web) laufen nur über austauschbare Adapter mit Zugangsdaten des Vereins und sind heute aus.
