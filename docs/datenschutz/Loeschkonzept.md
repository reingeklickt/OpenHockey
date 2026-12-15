# Löschkonzept (Vorlage)

> Vorlage, keine Rechtsberatung. Vor dem Einsatz mit einem echten Verein rechtlich prüfen lassen und an den Verein anpassen.

Dieses Dokument beschreibt, wann OpenHockey personenbezogene Daten löscht oder anonymisiert. Es beschreibt nur, was der Code heute tut. Die Fristen in der Tabelle prüft ein Test (`apps/api/src/docs-sync.test.ts`) gegen die Werte im Code und in `docker-compose.yml`: Ändert jemand eine Frist nur an einer Stelle, schlägt die CI fehl.

## Automatische Fristen

Die erste Spalte ist ein fester Schlüssel für den Test. Bitte nicht umbenennen.

| Schlüssel | Daten | Frist | Was passiert | Wo im Code |
|---|---|---|---|---|
| sitzung | Anmeldesitzung (Cookie, Sitzungszeile mit IP-Adresse und Browser) | 14 Tage | Sitzung läuft ab, danach neue Anmeldung nötig | `apps/api/src/auth.ts` (`SESSION_EXPIRES_S`) |
| passwort_link | Link „Passwort vergessen“ | 1 Stunde | Link ungültig, früher sobald ein Passwort gesetzt wurde | `apps/api/src/auth.ts` (`RESET_TOKEN_EXPIRES_S`) |
| einladung | Einladungslink (neues Konto oder Bestätigung) | 7 Tage | Link ungültig, Admin kann neu einladen; Link für ein neues Konto auch, sobald ein Passwort gesetzt wurde | `apps/api/src/admin.controller.ts` (`INVITE_VALID_MS`) |
| outbox | Versendete und endgültig fehlgeschlagene Benachrichtigungen (Mail, Push) mit Vornamen der Kinder | 30 Tage | Zeilen werden gelöscht (stündlich) | `apps/api/src/notifications.ts` (`OUTBOX_RETENTION_MS`) |
| kalender_abo | Kalender-Abo-Link ohne Abruf | 180 Tage | Link wird gelöscht | `apps/api/src/calendar-feed.ts` (`FEED_IDLE_DAYS`) |
| loeschantrag_sperre | Sperre gegen wiederholte Löschantrags-Mails an die Admins | 7 Tage | danach ist ein neuer Antrag mit Mail möglich | `apps/api/src/privacy.controller.ts` (`ERASURE_REQUEST_DEDUP_MS`) |
| sicherung_taeglich | Tägliche Sicherung der ganzen Datenbank | 7 Tage | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_DAYS`) |
| sicherung_woechentlich | Wöchentliche Sicherung | 4 Wochen | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_WEEKS`) |
| sicherung_monatlich | Monatliche Sicherung | 3 Monate | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_MONTHS`) |

Protokolle der Container werden nach Größe rotiert (je Dienst höchstens 5 Dateien zu 10 MB, `docker-compose.yml`), nicht nach Zeit.

## Löschen auf Anfrage

- **Konto löschen (selbst):** Unter „Mein Konto“ → „Meine Daten“ mit Passwort. Das Konto wird anonymisiert, nicht gelöscht (Zusagen, Dienste und das Audit-Log verweisen darauf): Name und E-Mail weg, keine Anmeldung mehr möglich, Rollen, Eltern-Verknüpfungen, Geräte für Push und Kalender-Abos entfernt, künftige Dienste und Fahrten frei, E-Mail im Audit-Log geschwärzt. Der letzte Admin eines Vereins kann sein Konto nicht löschen. Code: `privacy.controller.ts`.
- **Person aus dem Verein entfernen (Admin):** Unter „Verwaltung“ bei der Person „Rollen ändern“ → „Aus dem Verein entfernen“. Nur der Bezug zu diesem Verein endet: Vereinsrollen und Trainerstab gelöscht, Eltern-Verknüpfungen beendet (sie bleiben mit Enddatum für die Datenauskunft), ein Spielerkonto getrennt (Zustimmungen für die Eltern zurückgesetzt), offene Einladung und Kalender-Abo dieses Vereins gelöscht, künftige Dienste und Fahrten frei (Trainerstab und Eltern der Mitfahrer bekommen eine Mail). Das Konto selbst bleibt, weil es in anderen Vereinen gelten kann; löschen kann es nur die Person selbst. Die letzte Admin-Person lässt sich nicht entfernen, die eigene Person auch nicht. Einzelne Eltern-Verknüpfungen beendet der Admin dort mit „Von … trennen“. Code: `removeFromClub` in `club-leave.ts`.
- **Spieler löschen (Löschantrag):** Eltern oder der Spieler stellen unter „Mein Konto“ → „Meine Daten“ einen Löschantrag, die Admins bekommen eine Mail und anonymisieren unter „Stammdaten“ (oder lehnen mit Begründung ab, z. B. weil die Mitgliedschaft noch läuft). Anonymisieren: Name wird „Gelöscht“, Geburtsdatum nur noch als Jahrgang, Verbindung zu Konten weg, künftige Zusagen, Dienste, Fahrten, Ausfallmeldungen und Einwilligungen gelöscht, ebenso Position, Schusshand, Größe, Gewicht, Rückennummern und Leihen (M10). Vergangene Zusagen und Mitgliedschaften bleiben als anonyme Teamstatistik. Code: `anonymizePlayer` in `privacy.controller.ts`.
- **Ehemalige (M10):** Spieler ohne laufendes Team bleiben mit Historie sichtbar. Legt der Verein unter „Einstellungen“ → „Ehemalige“ eine Frist fest (12 bis 120 Monate, Standard aus), erscheinen sie danach unter „Stammdaten“ als „Löschung fällig“. Nichts passiert automatisch: der Admin prüft und anonymisiert gesammelt („Fällige anonymisieren“, bis 200 auf einmal, Aktion `privacy:erase`). Code: `former.ts`, `POST /players/anonymize-bulk` in `privacy.controller.ts`.
- **Kontaktdaten (M10):** Telefon, Freigaben und Lizenzen löscht die Person selbst unter „Mein Konto“. Entfernt der Admin eine Person aus dem Verein, wird ihre Kontaktzeile dieses Vereins gelöscht; beim Konto löschen alle. Ausschalten von Größe/Gewicht löscht diese Werte bei allen Spielern des Vereins.
- **Gruppen und Ämter (M11):** Amtszeiten in Gruppen (z. B. Vorstand, Kasse) bleiben nach ihrem Ende als Vereinsgeschichte stehen, bis der Admin den Eintrag unter „Verwaltung“ → „Gruppen“ entfernt oder die Gruppe löscht. Entfernt der Admin eine Person aus dem Verein, enden ihre laufenden Amtszeiten sofort (noch nicht begonnene werden gelöscht). Löscht die Person ihr Konto, werden alle ihre Amtszeiten gelöscht. Die Auskunft zum eigenen Konto nennt Gruppe, Funktion und Zeitraum.
- **Ausfallmeldung:** Enthält nur „nicht verfügbar bis ca. Datum“, keine Art und keinen Freitext. Sie wird beim Anonymisieren gelöscht; sonst bleibt sie als beendete Meldung stehen.

## Daten je Modul (M11)

Fachbereiche lassen sich je Verein ein- und ausschalten (`packages/shared/src/modules.ts`). Ausschalten löscht nichts: die Daten bleiben, nur Seiten und Schnittstellen sind weg. Jede Tabelle eines Moduls steht hier; ein Test (`apps/api/src/docs-sync.test.ts`) prüft, dass keine fehlt.

| Modul | Tabellen | Auskunft | Aus Verein entfernen | Konto löschen |
|---|---|---|---|---|
| Kontaktliste | `person_profiles` | ja | Zeile des Vereins gelöscht | gelöscht |
| Hallen und Eiszeiten | `venues`, `ice_slots` | keine Personendaten | nicht betroffen | nicht betroffen |
| Kalender-Abo | `calendar_feeds` | ja (ohne Link) | gelöscht | gelöscht |
| Gruppen und Organigramm | `groups`, `group_functions`, `group_members`, `group_grants` | ja (Gruppe, Funktion, Zeitraum) | laufende Amtszeiten enden | Amtszeiten gelöscht |

## Sicherungen

Eine gelöschte oder anonymisierte Person steht bis zum Ablauf der Rotation noch in alten Sicherungen, also höchstens etwa 3 Monate (D1, Nico 13.12.: 7 Tage, 4 Wochen, 3 Monate als Voreinstellung). Sicherungen werden nicht nachträglich bearbeitet. Wird eine Sicherung eingespielt, müssen seitdem erledigte Löschungen erneut ausgeführt werden (das Audit-Log zeigt sie: Aktionen `privacy:erase`, Konto löschen).

## Offene Punkte für die rechtliche Prüfung

- **Audit-Log:** Wird nie gelöscht. Es enthält, wer wann was geändert hat (IDs, bei Einladungen die E-Mail, die beim Konto löschen geschwärzt wird). Wie lange es aufbewahrt werden darf oder muss, ist eine Rechtsfrage; eine Bereinigung baut OpenHockey erst nach der Prüfung.
- **Daten nach Austritt aus dem Verein:** Es gibt keine automatische Löschung nach dem Vereinsaustritt. Heute entfernt der Admin die Person aus dem Verein und anonymisiert Spieler auf Antrag oder von sich aus; seit M10 hilft ein Hinweis nach einer Vereinsfrist („Löschung fällig“). Welche Frist passt, legt die Prüfung fest.
- **Einwilligungen:** Erteilte und widerrufene Einwilligungen bleiben als Nachweis gespeichert, bis der Spieler anonymisiert wird.
- **Aufbewahrung der Sicherungen:** Die Voreinstellung (3 Monate) ist ein Vorschlag, die Prüfung legt die Frist fest.
