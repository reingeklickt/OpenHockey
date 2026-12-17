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
| audit_log | Protokoll wichtiger Änderungen (wer, wann, welche Aktion, IDs) | 365 Tage | Einträge werden gelöscht (stündlich); Ausnahme Nachweise, nächste Zeile | `apps/api/src/retention.ts` (`AUDIT_RETENTION_DAYS`) |
| nachweise | Audit-Einträge als Nachweis: Spieler anonymisiert oder Löschantrag abgelehnt, Löschantrag, Auskunft, Einwilligung, Eltern-Zugriff, Konto gelöscht oder deaktiviert | 3 Jahre | gelöscht nach Ende des dritten Kalenderjahres nach dem Ereignis (Ereignis 2026 → gelöscht ab 1.1.2030) | `apps/api/src/retention.ts` (`PROOF_RETENTION_YEARS`, `PROOF_ACTIONS`) |
| einwilligung_widerrufen | Widerrufene Einwilligung (Zweck, Textversion, Zeitpunkte) | 3 Jahre | wie Nachweise, gerechnet ab dem Widerruf | `apps/api/src/retention.ts` (`PROOF_RETENTION_YEARS`) |
| ausfallmeldung | Ausfallmeldung („nicht verfügbar bis ca.“), nach ihrem Ende | 30 Tage | Zeile wird gelöscht | `apps/api/src/retention.ts` (`AVAILABILITY_RETENTION_DAYS`) |
| konto_archiv | Konto ohne Bezug zu einem Verein (Austritt): archiviert | 365 Tage | Konto wird deaktiviert, also anonymisiert wie „Konto löschen“; Nachweis `account:deactivate` in den Vereinen, in denen es Spuren hat | `apps/api/src/retention.ts` (`ACCOUNT_ARCHIVE_DAYS`) |
| mitteilungen | Mitteilungen und Abstimmungen mit Zielen, Lesebestätigungen, Antworten und Stimmen (M12) | 365 Tage | Mitteilung wird mit allem, was daran hängt, gelöscht (stündlich), gerechnet ab dem Senden | `apps/api/src/retention.ts` (`ANNOUNCEMENT_RETENTION_DAYS`) |
| anwesenheit | Bestätigte Anwesenheit je Spieler und Termin (M13) | 730 Tage | Zeilen mit Namen werden gelöscht (stündlich), gerechnet ab dem Termin; am Termin bleibt nur „x von y anwesend“ | `apps/api/src/retention.ts` (`ATTENDANCE_RETENTION_DAYS`) |
| sicherung_taeglich | Tägliche Sicherung der ganzen Datenbank | 7 Tage | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_DAYS`) |
| sicherung_woechentlich | Wöchentliche Sicherung | 4 Wochen | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_WEEKS`) |
| sicherung_monatlich | Monatliche Sicherung | 3 Monate | ältere Dateien werden gelöscht | `docker-compose.yml` (`BACKUP_KEEP_MONTHS`) |

Protokolle der Container werden nach Größe rotiert (je Dienst höchstens 5 Dateien zu 10 MB, `docker-compose.yml`), nicht nach Zeit.

## Löschen auf Anfrage

- **Konto löschen (selbst):** Unter „Mein Konto“ → „Meine Daten“ mit Passwort. Das Konto wird anonymisiert, nicht gelöscht (Zusagen, Dienste und das Audit-Log verweisen darauf): Name und E-Mail weg, keine Anmeldung mehr möglich, Rollen, Eltern-Verknüpfungen, Geräte für Push und Kalender-Abos entfernt, künftige Dienste und Fahrten frei, E-Mail im Audit-Log geschwärzt. Der letzte Admin eines Vereins kann sein Konto nicht löschen. Code: `privacy.controller.ts`.
- **Person aus dem Verein entfernen (Admin):** Unter „Verwaltung“ bei der Person „Rollen ändern“ → „Aus dem Verein entfernen“. Nur der Bezug zu diesem Verein endet: Vereinsrollen gelöscht, laufender Trainerstab beendet (künftiger gelöscht), Eltern-Verknüpfungen beendet (sie bleiben mit Enddatum für die Datenauskunft), ein Spielerkonto getrennt (Zustimmungen für die Eltern zurückgesetzt), offene Einladung und Kalender-Abo dieses Vereins gelöscht, künftige Dienste und Fahrten frei (Trainerstab und Eltern der Mitfahrer bekommen eine Mail). Das Konto selbst bleibt, weil es in anderen Vereinen gelten kann; löschen kann es nur die Person selbst. Die letzte Admin-Person lässt sich nicht entfernen, die eigene Person auch nicht. Einzelne Eltern-Verknüpfungen beendet der Admin dort mit „Von … trennen“. Code: `removeFromClub` in `club-leave.ts`. Gehört das Konto danach zu keinem Verein mehr, wird es archiviert und nach 365 Tagen deaktiviert (Tabelle oben, `konto_archiv`).
- **Spieler löschen (Löschantrag):** Eltern oder der Spieler stellen unter „Mein Konto“ → „Meine Daten“ einen Löschantrag, die Admins bekommen eine Mail und anonymisieren unter „Stammdaten“ (oder lehnen mit Begründung ab, z. B. weil die Mitgliedschaft noch läuft). Anonymisieren: Name wird „Gelöscht“, Geburtsdatum nur noch als Jahrgang, Verbindung zu Konten weg, künftige Zusagen, Dienste, Fahrten, Ausfallmeldungen und Einwilligungen gelöscht, ebenso Position, Schusshand, Größe, Gewicht, Rückennummern und Leihen (M10). Vergangene Zusagen und Mitgliedschaften bleiben als anonyme Teamstatistik. Code: `anonymizePlayer` in `privacy.controller.ts`.
- **Ehemalige (M10):** Spieler ohne laufendes Team bleiben mit Historie sichtbar. Legt der Verein unter „Einstellungen“ → „Ehemalige“ eine Frist fest (12 bis 120 Monate, Standard aus), erscheinen sie danach unter „Stammdaten“ als „Löschung fällig“. Nichts passiert automatisch: der Admin prüft und anonymisiert gesammelt („Fällige anonymisieren“, bis 200 auf einmal, Aktion `privacy:erase`). Code: `former.ts`, `POST /players/anonymize-bulk` in `privacy.controller.ts`.
- **Kontaktdaten (M10):** Telefon, Freigaben und Lizenzen löscht die Person selbst unter „Mein Konto“. Entfernt der Admin eine Person aus dem Verein, wird ihre Kontaktzeile dieses Vereins gelöscht; beim Konto löschen alle. Ausschalten von Größe/Gewicht löscht diese Werte bei allen Spielern des Vereins.
- **Trainerstab mit Zeitraum (M14):** Herausnehmen beendet den Eintrag (Beginn und Ende bleiben als Teamgeschichte), noch nicht begonnene Einträge werden gelöscht. Der Admin kann beendete oder geplante Einträge unter „Stammdaten“ → Teams einzeln löschen. Löscht die Person ihr Konto, werden alle ihre Einträge gelöscht. Die Auskunft zum eigenen Konto nennt Team, Aufgabe und Zeitraum.
- **Teilgruppen, Nominierungen, Art der Teamzugehörigkeit (M14):** Teilgruppen (z. B. Torhüter) und ihre Mitglieder bleiben, bis der Trainerstab sie ändert oder löscht; eine Teilgruppe, die ein kommender Termin nutzt, lässt sich erst nach Änderung des Termins löschen. Nominierungen gehören zum Termin und bleiben mit ihm; wird eine Nominierung zurückgenommen, fallen Zusage und Mitfahrt des Spielers zu diesem Termin weg. Art (Stammteam, Zweitteam, Gast), Termine (alle oder nur nominierte) und Position im Team gehören zur Teamzugehörigkeit und teilen deren Frist. Beim Anonymisieren eines Spielers werden seine Teilgruppen und Nominierungen sofort gelöscht; die Auskunft nennt sie.
- **Spiele und Aufstellung (M15):** Spiele (Gegner als Name des gegnerischen Teams, nie Personen), Wettbewerbe und Aufstellungen bleiben, solange der Spieler im Verein ist (D3, Nico 17.12.); nach dem Austritt wird er mit dem Archiv nach 12 Monaten anonymisiert. Beim Anonymisieren bleiben Aufstellungen vergangener Spiele am anonymisierten Spieler (Teamzahlen stimmen weiter), Aufstellungen künftiger Spiele werden gelöscht. Löscht der Trainerstab ein Spiel, verschwindet seine Aufstellung mit. Die Auskunft nennt die Spiele, in deren Aufstellung der Spieler stand.
- **Gruppen und Ämter (M11):** Amtszeiten in Gruppen (z. B. Vorstand, Kasse) bleiben nach ihrem Ende als Vereinsgeschichte stehen, bis der Admin den Eintrag unter „Gruppen“ entfernt oder die Gruppe löscht. Entfernt der Admin eine Person aus dem Verein, enden ihre laufenden Amtszeiten sofort (noch nicht begonnene werden gelöscht). Löscht die Person ihr Konto, werden alle ihre Amtszeiten gelöscht. Die Auskunft zum eigenen Konto nennt Gruppe, Funktion und Zeitraum.
- **Mitteilungen und Abstimmungen (M12):** Der Absender oder ein Admin kann eine Mitteilung jederzeit zurückziehen: sie wird mit Lesebestätigungen und Stimmen sofort gelöscht, noch nicht versandte Benachrichtigungen dazu ebenso. Löscht eine Person ihr Konto, werden ihre Lesebestätigungen und Stimmen gelöscht; von ihr gesendete Mitteilungen bleiben bis zur Frist mit „Gelöschtes Konto“ als Absender. Entfernt der Admin eine Person aus dem Verein, werden ihre Lesebestätigungen in diesem Verein gelöscht. Beim Anonymisieren eines Spielers werden die Stimmen für ihn gelöscht. Anonyme Stimmen sind nur Zähler je Antwort ohne Bezug zu einer Person; sie bleiben im Ergebnis, auch wenn die Person ihr Konto löscht. Code: `anonymizeAccount`, `anonymizePlayer` in `privacy.controller.ts`, `removeFromClub` in `club-leave.ts`.
- **Ausfallmeldung:** Enthält nur „nicht verfügbar bis ca. Datum“, keine Art und keinen Freitext. Sie wird beim Anonymisieren gelöscht, sonst 30 Tage nach ihrem Ende (`ausfallmeldung`).

## Daten je Modul (M11)

Fachbereiche lassen sich je Verein ein- und ausschalten (`packages/shared/src/modules.ts`). Ausschalten löscht nichts: die Daten bleiben, nur Seiten und Schnittstellen sind weg. Jede Tabelle eines Moduls steht hier; ein Test (`apps/api/src/docs-sync.test.ts`) prüft, dass keine fehlt.

| Modul | Tabellen | Auskunft | Aus Verein entfernen | Konto löschen |
|---|---|---|---|---|
| Kontaktliste | `person_profiles` | ja | Zeile des Vereins gelöscht | gelöscht |
| Hallen und Eiszeiten | `venues`, `ice_slots` | keine Personendaten | nicht betroffen | nicht betroffen |
| Kalender-Abo | `calendar_feeds` | ja (ohne Link) | gelöscht | gelöscht |
| Gruppen und Organigramm | `groups`, `group_functions`, `group_members`, `group_grants` | ja (Gruppe, Funktion, Zeitraum) | laufende Amtszeiten enden | Amtszeiten gelöscht |
| Training | `exercises`, `exercise_images`, `training_plans`, `training_plan_items`, `training_plan_players`, `attendance` | ja (Spieler: Anwesenheit, Pläne für ihn; Konto: angelegte Übungen, Zahl der bestätigten Anwesenheiten) | nicht betroffen (Übungen gehören dem Verein) | Name als Autor entfällt mit dem Konto; Übungen und Pläne bleiben für den Verein |
| Spiele und Statistik | `competitions`, `games`, `game_lineups` | ja (Spieler: Spiele mit Reihe und Position) | nicht betroffen (Spiele gehören dem Team) | Name als Anleger entfällt mit dem Konto |
| Mitteilungen und Abstimmungen | `announcements`, `announcement_targets`, `announcement_reads`, `poll_options`, `poll_ballots`, `poll_votes`, `poll_reminder_runs` | ja (gesendete, geöffnete, eigene Stimmen; bei anonymen nur „teilgenommen“) | Lesebestätigungen im Verein gelöscht | Lesebestätigungen und Stimmen gelöscht |

## Sicherungen

Eine gelöschte oder anonymisierte Person steht bis zum Ablauf der Rotation noch in alten Sicherungen, also höchstens etwa 3 Monate (D1, Nico 13.12.: 7 Tage, 4 Wochen, 3 Monate als Voreinstellung). Sicherungen werden nicht nachträglich bearbeitet. Wird eine Sicherung eingespielt, müssen seitdem erledigte Löschungen erneut ausgeführt werden (das Audit-Log zeigt sie: Aktionen `privacy:erase`, Konto löschen).

## Warum diese Fristen (Stand 15.12.2026)

Grundsatz: immer die kürzeste Frist, die der Zweck erlaubt (Art. 5 Abs. 1 lit. e, Art. 17 Abs. 1 lit. a DSGVO). Gesetzliche Aufbewahrungspflichten aus § 147 AO und § 257 HGB (Bücher 10, Buchungsbelege 8, Geschäftsbriefe 6 Jahre) betreffen Beiträge, Rechnungen und Zuwendungsbestätigungen; die führt OpenHockey nicht. § 630f BGB (10 Jahre) gilt nur für Behandelnde (Ärztin, Physiotherapeut), nicht für den Verein. Für die Daten in OpenHockey gibt es daher keine gesetzliche Mindestfrist.

- **Audit-Log 365 Tage:** Nachvollziehbarkeit für die laufende und die folgende Saison (Art. 5 Abs. 2, Art. 32). Keine gesetzliche Frist; das Standard-Datenschutzmodell (Baustein Protokollieren) verlangt eine festgelegte, fachlich begründete Frist.
- **Nachweise und widerrufene Einwilligungen bis Ende des 3. Folgejahres:** Der Verein muss erledigte Löschungen, Auskünfte und Einwilligungen nachweisen können (Art. 5 Abs. 2, Art. 7 Abs. 1) und darf dafür so lange aufbewahren, wie Ansprüche drohen (Art. 17 Abs. 3 lit. e): Schadensersatz verjährt nach 3 Jahren ab Jahresende (§§ 195, 199 BGB), Bußgelder nach 3 Jahren (§ 31 Abs. 2 Nr. 1 OWiG über § 41 BDSG).
- **Konto nach Austritt:** Mit dem Austritt endet der Zweck. Das Archiv (365 Tage) erlaubt die Rückkehr zur nächsten Saison ohne neues Konto; die Person sieht keine Vereinsdaten mehr, kann aber ihre Daten herunterladen. Archiviert wird ein Konto, sobald es keinen Bezug mehr zu einem Verein hat (Rolle, laufender oder geplanter Trainerstab, laufende Eltern-Verknüpfung, Spielerkonto, laufende Amtszeit, noch gültige Einladung; View `club_people`; eine abgelaufene Einladung zählt nicht). Bekommt es wieder einen Bezug, endet das Archiv beim nächsten Lauf. Die Startseite nennt das Datum der Deaktivierung.
- **Mitteilungen 12 Monate (D2, Nico 16.12.):** Eine Saison plus Puffer zum Nachlesen (z. B. Beschluss des Elternrats, Hallenzeiten). Danach hat die Mitteilung keinen Zweck mehr; wer etwas länger braucht, hält es außerhalb fest (Protokoll des Vereins).
- **Anwesenheit 24 Monate (D3, Nico 16.12.):** Laufende und vorige Saison bleiben mit Namen vergleichbar (Entwicklung eines Spielers, Gespräch mit Eltern). Danach genügt die Zahl je Termin, z. B. als Nachweis für Zuschüsse an Übungsleitende. Beim Anonymisieren eines Spielers sofort gelöscht, ebenso seine Zuordnung zu Trainingsplänen. Bilder an Übungen speichert OpenHockey als WebP ohne Metadaten (kein Standort aus dem Foto); auf Bildern sollen keine Personen zu erkennen sein.
- **Ausfallmeldung 30 Tage:** Nach dem Ende hat sie keinen Zweck mehr; der Puffer deckt Rückfragen zum letzten Termin ab.
- **Gesundheitsdaten (ab M19):** Nur mit ausdrücklicher Einwilligung (Art. 9 Abs. 2 lit. a). Löschen, sobald der Zweck endet (wieder einsatzbereit) und sofort beim Widerruf; der M19-Plan legt die Fristen fest, vorher ist eine DSFA Pflicht (siehe [DSFA-Schwellwert.md](DSFA-Schwellwert.md)).

Die rechtliche Einordnung ist eine Vorlage, keine Rechtsberatung. Vor dem ersten echten Verein einmal anwaltlich gegenlesen lassen.

## Offene Punkte

- **Daten ehemaliger Spieler:** Spielerdatensätze gehören dem Verein. Der Hinweis „Löschung fällig“ (M10) kommt nach der Vereinsfrist; der Admin anonymisiert. Empfehlung für die Vereinsfrist: 12 Monate.
- **Aufbewahrung der Sicherungen:** Die Voreinstellung (3 Monate) ist ein Vorschlag; der Betreiber kann sie kürzen.
