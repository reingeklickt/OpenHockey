---
name: OpenHockey V1 Design-Dokument
status: Freigegeben von Nico (2026-12-08)
date: 2026-12-08
---

# OpenHockey: V1 schärfen

## Ziel
Open-Source-Plattform für Eishockey-Vereine (vor allem Nachwuchs). Eine Plattform statt Insellösungen: Verein, Trainer, Athleten und Eltern sparen Zeit und konzentrieren sich aufs Wesentliche. Sie soll Leistungsdaten, Teamorganisation und Trainerwerkzeuge zusammenführen, die heute meist in getrennten Programmen liegen.

## Marktlücke (Kurzrecherche, unvollständig)
- Profi-Software für Leistungsdaten richtet sich an Profivereine, meist ohne Funktionen für Eltern.
- Trainer-Apps für den Nachwuchs decken Training ab, aber selten die Vereinsorganisation.
- Apps für Teamorganisation decken Termine, Zusagen, Fahrgemeinschaften und Elternkonten ab; Helferdienste und Belastungssteuerung fehlen meist.
- Lücke: frei, selbst hostbar, deutscher Nachwuchs, Eltern im Mittelpunkt, ein gemeinsames Datenmodell von Organisation bis Leistung.

## Prämissen (zu bestätigen)
1. Vision ist der Vollumfang (Tests, ACWR, Wellness, Ernährung, Verwaltung, Verletzungskommunikation), alles integriert, Athleten und Berechtigte sehen ihre Daten selbst.
2. V1 ist nicht der Vollumfang. Gesundheits- und Leistungsdaten Minderjähriger sind DSGVO-heikel und kommen erst auf einem bewährten Rechtekern.
3. Das gemeinsame Datenmodell (ein Spieler, ein Profil, eine Rechtelogik) ist die eigentliche Vereinfachung.

## Gewählter Ansatz: A, Organisation zuerst
**V1 (Umfang):**
- Teams, Spieler, Elternkonten (Eltern-Kind n:m, Team-Wechsel für Eltern mit mehreren Kindern)
- Saisons und Kader-Zugehörigkeit mit Zeitraum (Mitgliedschaft Spieler-Team mit von/bis): Wechsel zwischen Mannschaften, z. B. U11 nach U13 beim Aufrücken, U11 A nach U11 B, Doppelspielrecht/Mehrfachzugehörigkeit. Historie (Berichte, Zusagen) bleibt am Spieler, nicht am Team. Saisonwechsel als Assistent: Kader in neue Saison übernehmen, Aufrücken in Bulk
- Termine (Training, Spiel, Turnier) mit Ein-Klick-Zu-/Absage durch Spieler oder Eltern
- Helfer- und Spieltagsdienste (Zeitnahme, Strafbank, Kabine, Trikotwäsche, Catering) und Fahrgemeinschaften, mit Erinnerung und Tausch
- Benachrichtigungen per Push/E-Mail bei Ausfall, Änderung, offenen Schichten
- Einfache Verletzungs-/Ausfallmeldung ans Team ohne medizinische Details
- Rollen: Admin, Trainer, Team Manager, Spieler, Elternteil, plus eigene Rolle für Kader- und Teamwechsel (Name offen, z. B. Kaderverantwortlicher/Spielerkoordinator): darf Spieler zwischen Teams verschieben, Aufrücken und Saisonwechsel durchführen, ohne volle Admin-Rechte
- Self-Hosting per Docker Compose, DSGVO: Einwilligung bei Minderjährigen, Export/Löschung

**Bewusst nach V1:**
- V2: Smartphone-App (Push, Zugriff auf Apple Health/Health Connect) und Fitnessdaten-Sync für Wellness/ACWR (Details: Architektur-Konzept 5c, Einwilligung pro Spieler, Art. 9 DSGVO)
- V2: Trainingspläne, Drill-Bibliothek, Wellness-Check-in, Spielberichte aus hockey.web pro Spieler (über die hockey.web-API)
- V3: Tests/Leistungsdiagnostik, ACWR, medizinische Daten mit strikter Trennung
- V4: Ernährungspläne, Tracking, Volljährigkeits-Opt-in für Elternzugriff, Vereinsverwaltung

**Pflicht für V1, damit V2 bis V4 andocken:** Datenmodell und Berechtigungslogik (`ParentPlayerLinks` mit Freigabe-Flags, altersabhängige Sichtbarkeit) werden gleich vollständig entworfen, auch wenn die Module noch fehlen.

## Verworfene Alternativen
- B: Alles dünn in einer App. Viele halbfertige Teile, hohes Datenschutzrisiko.
- C: Athletenprofil als Kern. Setzt Leistungsdaten voraus, die ohne Rechtekern riskant sind.

## Entscheidungen und offene Punkte
- ENTSCHIEDEN: Start mit Dummy-Verein (Testdaten, fiktive Personen), echter Pilot erst danach.
- ENTSCHIEDEN: Stack Next.js (PWA), NestJS, PostgreSQL, Drizzle, Docker Compose, REST mit OpenAPI.
- ENTSCHIEDEN: Eltern-Stellvertretung bis 16 (pro Verein konfigurierbar), Opt-in-Oberfläche ab 16 später.
- ENTSCHIEDEN: Eigene Rolle "Kaderverantwortlicher" für Kader-/Teamwechsel. Trainer dürfen Wechsel beantragen, die Rolle genehmigt.
- ENTSCHIEDEN: hockey.web läuft über die hockeydata-API (hockeydata GmbH, Österreich; api.hockeydata.net). Laut Doku: API-Schlüssel kostenlos auf Anfrage, bisher als Widget-Schnittstelle dokumentiert (z. B. Tabellen); laut JavaScript-API gibt es Widgets Game.FullReport, Game.PlayByPlay, Game.PlayerStats und Player.FullPage. Unklar: ob es eine reine Daten-Schnittstelle (JSON) gibt oder nur einbettbare Widgets, und was die Nutzungsbedingungen erlauben. Nur Widgets einbetten würde Zuordnung zu eigenen Spielerprofilen erschweren. Spielberichte werden über diese API importiert, Einordnung V2. Zu klären: Zugang/Bedingungen, Zuordnung zu Spielern (Name/Pass-Nr.).
- ENTSCHIEDEN (Nico): hockeydata-API-Schlüssel beantragt jeder Verein selbst und trägt ihn in der Vereins-Konfiguration ein. Optional, kein zentraler Schlüssel. Anfrage an hockeydata erst, wenn V2 ansteht.
- ENTSCHIEDEN: Datenschutzprüfung (Einwilligungstexte, EU-Hosting, Löschkonzept, ggf. Datenschutzfolgenabschätzung) ist Pflicht vor dem ersten echten Verein.
- ENTSCHIEDEN: Beim Teamwechsel mitten in der Saison werden offene Zusagen und Helferdienste neu verteilt (Dienste werden frei und neu vergeben, Zusagen für das neue Team neu abgefragt). Details der Umsetzung im Architektur-Konzept.
- ENTSCHIEDEN (Nico): Ausfallmeldung ans Team nur als 'nicht verfügbar bis ca. Datum', ohne Wort 'verletzt', Art oder Diagnose; sichtbar für Trainerstab und Teamverantwortliche, für Eltern nur beim eigenen Kind. Details nur freiwillig und mit Einwilligung. Gesundheitsdaten sind besondere Kategorien nach Art. 9 DSGVO; vor echtem Verein rechtlich prüfen lassen.

## Erfolgs- und Abbruchlinie (Vorschlag)
- SUCCESS: Bis Datum X nutzt ein echtes Team einen Spieltag lang ausschließlich OpenHockey für Zusagen und Helferplan, und die Orga-Person bestätigt, dass die WhatsApp-Gruppe dafür nicht mehr nötig war.
- KILL/CONTINUE: Wird die Zusage nach zwei Spieltagen weniger genutzt als vorher, prüfen wir, ob der Ansatz stimmt.

## Nächster Schritt
1. Dummy-Verein mit Seed-Daten definieren (z. B. 2 Teams, ca. 20 Spieler, Eltern mit mehreren Kindern, Helferdienste, ein Spieltag).
2. Erfolgslinie für den Dummy festlegen: kompletter Spieltag durchspielbar. Echter Pilot danach.
3. Danach: Architektur-Konzept (Schema, API, Rechte) nur für V1 plus Rechtekern.
