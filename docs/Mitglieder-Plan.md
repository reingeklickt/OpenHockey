# M27 Mitglieder und Adressen

Stand: 01.01.2027, Plan aus `/plan-eng-review` gegen main 9383d8e. Teil A (Adressbuch, Migration 0067), Teil B (Import, Export, Listen, 0069), Teil C (Mitgliederbereich, 0070), Teil D (Aufnahmeantrag, 0071) und Teil E (Zahlen und Bestandsmeldung, 0072) sind gebaut. Für Vereine, die das Modul nicht einschalten, ändert
sich nichts: Kader, Konten und Gruppen funktionieren wie heute.

## 1. Auftrag

Nico (01.01.2027) hat den weiteren Umfang genannt, unter „Mitglieder & Finanzen“ zuerst: Mitgliederverwaltung, Adressverwaltung,
Mitgliederbereich, Aufnahmeformular; dazu Statistiken, Datenimport und -export. Am selben Tag ergänzt: auch Spender, Sponsoren und
Lieferanten verwalten, eigene Datenfelder, Sammeländerungen, Mitgliederdaten selbst pflegen. Grundsätze: alles als Modul mit Untermodulen, deutsches Recht und DSGVO,
Sicherheit nach Stand der Technik, auditfähig.

Ergebnis für den Verein: Die Geschäftsstelle führt Mitglieder und andere Adressen an einer Stelle, nimmt Aufnahmeanträge online an und
hat im Januar die Zahlen für den Landessportbund fertig.

## 2. Was es schon gibt

| Teilaufgabe | Bestand | Folge für den Plan |
|---|---|---|
| Person im Verein | `players` (Geburtsdatum Pflicht), `users`, `person_profiles` (Telefon) | keine Anschrift, kein Geschlecht, kein Ein- und Austritt; eigener Datensatz nötig |
| Eltern | `parent_player_links`, nur mit Konto und nur zu Spielern | Sorgeberechtigte ohne Konto fehlen |
| Zugang zum Verein | View `club_people` (Anmeldung, Archiv, Empfänger), `hasClubRelation` (`permissions.ts:585`), Personenliste (`person-list.ts:10`) | drei Stellen mit derselben Regel; alle drei zusammen erweitern (F3) |
| Abteilungen | `areas` (M14) | wird für die Meldung je Fachverband genutzt |
| Externe | `partners` (M22) mit Absprachen | bleibt; Verweis auf das Adressbuch später möglich |
| Import | `apps/api/src/data-import/`, Vorschau und „alles oder nichts“ | ein weiterer Bereich |
| Export | `roster-export.controller.ts`, Feldauswahl, Rechte je Feld, Protokoll | gleiches Muster |
| Einladung | `invitePerson()` mit `grants` | bekommt einen Verweis auf den Adresseintrag |
| Auskunft, Löschen, Fristen | `privacy.controller.ts`, `retention.ts`, `erasures-apply.ts` | neue Daten in allen drei ergänzen |
| Mail | Warteschlange `notifications`, `user_id` ist Pflicht | Antragstellende haben kein Konto (Fund F7) |
| Öffentliche Seite | nur `first-run.controller.ts` | zweiter öffentlicher Endpunkt, eigene Grenzen (F8, F14) |

## 3. Umfang (Scope Challenge)

Hauptmodul `members` („Mitglieder und Adressen“, Bereich Verein, Standard aus) mit drei Untermodulen:

| Teil | Modul | Inhalt | Dateien |
|---|---|---|---|
| A | `members` | Adressbuch (Person oder Organisation), Mitgliedschaft mit Zeiträumen, Abteilungen, Familie, Sorgeberechtigte, eigene Felder, Rechte, Auskunft, Löschen | ca. 34 |
| B | `members` | Import, Export, gespeicherte Listen, Sammeländerung, doppelte Einträge zusammenführen | ca. 20 |
| C | `member_area` | Konto am Eintrag, eigene Angaben sehen und ändern, Änderung und Austritt beantragen, Einwilligungen | ca. 24 |
| D | `member_applications` | Online-Aufnahmeantrag mit Bestätigung, Link und QR-Code | ca. 24 |
| E | `member_reports` | Mitgliederzahlen, Bestandsmeldung, Geburtstage und Jubiläen | ca. 16 |

Alle Dateizahlen `[estimated]`. Je Teil ein PR.

**Kleinste sinnvolle Lieferung:** A und B. Damit ersetzt der Verein seine Mitgliedertabelle, und am Zugang zum Verein ändert sich noch nichts. C, D und E hängen nur an A und können einzeln
wegfallen, ohne dass A umgebaut werden muss.

**Warum fünf PRs statt einem:** Zusammen sind es über 100 Dateien mit einer öffentlichen Seite, einer Änderung am Vereinszugang und
neuen Löschregeln. Einzeln lassen sich diese drei getrennt prüfen. Preis: vier zusätzliche Merges. Kein Teil nennt in der Oberfläche etwas,
das erst ein späterer Teil bringt.

**Modulkatalog:** `parent` und `area` kommen mit der Verwaltungsoberfläche (docs/Verwaltung-Plan.md). Ein Untermodul hat genau ein
Hauptmodul, es gibt nur eine Ebene. Ein Untermodul geht nur an, wenn das Hauptmodul an ist; das Hauptmodul geht nur aus, wenn alle Untermodule aus sind. Jedes Modul bekommt dort eine Zeile in `MODULE_ADMIN`. Spätere Module wie Rechnungen oder Spenden
sind eigene Hauptmodule und lesen die Tabellen des Adressbuchs direkt; das geht, weil Ausschalten nur die Oberfläche und die Endpunkte
abschaltet und nie Daten löscht.

## 4. Datenmodell

```
 address_entries (Person | Organisation, Anschrift, Kontakt)            Teil A, wenn nicht anders genannt
   │  ├── player_id? ──▶ players        Name und Geburtsdatum kommen dann von dort
   │  ├── user_id?   ──▶ users          Konto, optional
   │  └── family_id? ──▶ families
   ├─< club_memberships   (Mitgliedsart, von, bis)          keine Überschneidung
   ├─< membership_areas   (Abteilung, von, bis)             keine Überschneidung je Abteilung
   ├─< entry_labels ──▶ address_labels  (Spender, Sponsor, Lieferant …, bis?)
   └─< entry_guardians    (Kind ──▶ sorgeberechtigte Person, selbst ein Eintrag)

 membership_types   entry_fields   member_settings   entry_lists (B)
 consent_purposes ─< entry_consents, member_requests (C)
 member_applications ─< application_confirmations (D)     member_figures (E)
```

Alle Tabellen haben `club_id`; alle Verweise zwischen ihnen sind zusammengesetzt `(id, club_id)`, damit nie etwas auf einen anderen Verein
zeigt (Muster `players_id_club_uq`).

**`address_entries`**
- `kind` (`person` | `organization`), `first_name`, `last_name`, `birth_date`, `gender` (`f` | `m` | `d`, leer = keine Angabe), `org_name`.
- `street`, `postal_code` (Text, führende Nullen), `city`, `country` (ISO, Standard `DE`), `email`, `phone`.
- `player_id`, `user_id`: je Verein höchstens ein Eintrag je Spieler und je Konto (partielle eindeutige Indizes).
- `extra` (jsonb): Werte der eigenen Felder nach Feld-ID.
- `user_id` nimmt keine Route und kein Import entgegen. Gesetzt wird es nur über eine Einladung (Abschnitt 7).
- `hide_address` (Anschrift für andere Sorgeberechtigte verborgen), `inactive_since` (date): seit wann der Eintrag keinen Zweck mehr hat (Abschnitt 6). `updated_at`, `updated_by_self`.
- CHECK: Organisation hat `org_name` und weder Geburtsdatum, Spieler noch Konto. Person ohne `player_id` hat Vor- und Nachnamen; **mit**
  `player_id` sind Name und Geburtsdatum hier leer (F1).
- Geburtsdatum darf fehlen (alte Karteien), dann nennt die Liste die Lücke. Pflicht ist es im Antrag und für jeden Eintrag mit Sorgeberechtigten.

**`club_memberships`**: `entry_id`, `type_id`, `valid_from`, `valid_to` (letzter Tag der Mitgliedschaft, leer = läuft), EXCLUDE gegen Überschneidung (Muster Migration 0001).
Eintritt ist der früheste Beginn, Austritt das letzte Ende. Wer von aktiv auf passiv wechselt oder nach Jahren zurückkommt, bekommt einen
weiteren Zeitraum. So stimmen Zahlen zu jedem Stichtag, und Beiträge können später darauf aufbauen. Keine Spalten „Status“ oder „Austritt am“
daneben.

**`membership_types`**: frei benennbar, beim ersten Einschalten Aktiv, Passiv, Ehrenmitglied, Fördermitglied. Archivieren statt löschen.

**`membership_areas`**: eine Person kann in mehreren Abteilungen sein. `areas.federation_code` (neu, leer) trägt die Nummer des Fachverbands.

**`families`**: nur `id`, `club_id`, `name`. Die Anschrift steht am Eintrag. Beim Ändern fragt die Seite, für wen in der Familie sie auch gilt; vorausgewählt ist niemand.
Familie, Mitgliedsart und Alter sind die Merkmale, an denen spätere Beitragsregeln ansetzen (Familienbeitrag, Ermäßigung).

**`entry_guardians`**: Sorgeberechtigte sind selbst Einträge, denn sie sind oft auch Mitglied. Gilt bis zum 18. Geburtstag.

**`address_labels`**, **`entry_labels`** (`until` optional): sagen, wofür eine Adresse ohne Mitgliedschaft gespeichert ist. Ob ein Eintrag einen Zweck hat,
entscheidet eine einzige Regel `hasPurpose`: laufende oder künftige Mitgliedschaft, laufendes Kennzeichen, oder Kind unter 18 mit laufender oder künftiger Mitgliedschaft. Anlegen, Import und Löschlauf
nutzen dieselbe Regel; ohne Zweck lässt sich kein Eintrag anlegen (Art. 5 Abs. 1 lit. b DSGVO).

**`entry_fields`**: `name`, `type` (Text, Zahl, Datum, Ja/Nein, Auswahl), `options`, `self_visible`, `self_editable`, `delete_at_exit` (mit dem
Austritt oder mit dem Eintrag), `sort`, `archived_at`. Höchstens 30 je Verein. Beim Anlegen steht dort: keine Angaben zu Gesundheit,
Religion oder Herkunft. Gesundheitsdaten haben eigene Module mit Einwilligung.

**`entry_consents`** (Teil C): Einwilligungen ohne Bezug zu einem Spieler, z. B. Fotos auf der Website. Zweck und Text legt der Verein in `consent_purposes` fest (Name, Wortlaut, Fassung, höchstens 20, Archivieren statt Löschen), gespeichert werden Wortlaut, Fassung, wer, wann, Widerruf.
`consents` bleibt für Spieler, weil dort `player_id` Pflicht ist und daran Löschregeln der Leistungsbereiche hängen.

**`member_requests`** (Teil C): Antrag auf Änderung (Name, Geburtsdatum, Mitgliedsart, Abteilung) oder Austritt zu einem Datum, mit Entscheidung.

**`member_settings`**: nächste Mitgliedsnummer, Adresse und Texte des Antrags. Die Nummer (`member_number`, Text, am Eintrag, eindeutig je
Verein) vergibt die API unter Zeilensperre; eigene Nummern aus der alten Kartei bleiben.

**Migrationsnummern:** werden erst beim Bau aus main vergeben, frühestens 0066 (0065 ist durch PR #418 belegt). Nur neue Tabellen und leere Spalten, dazu der View `club_people` (Teil C) und
`notifications` (Teil D, F7). Keine davon braucht eine Ausfallzeit.

**Bewusst nicht im Modell:** Bankverbindung (kommt verschlüsselt mit dem Beitragsmodul), Austrittsgrund, allgemeines Notizfeld,
Dokumente (Modul Dokumente).

**Für die spätere Buchhaltung:** Buchungen und Rechnungen leben länger als Mitglieder. Sie speichern Name und Anschrift im Beleg selbst und verweisen nur mit `ON DELETE SET NULL`
auf den Eintrag. Ein Verweis, der das Löschen eines Eintrags verhindert, ist nicht erlaubt.

### Zwei Formen verglichen

| | Adresseintrag mit angehängter Mitgliedschaft (gewählt) | Mitglied als eigene Tabelle, Externe nur in `partners` |
|---|---|---|
| Mitglied und Spender zugleich | ein Eintrag | zwei Einträge mit zwei Anschriften |
| Sorgeberechtigte ohne Konto | sind Einträge | eigene Tabelle mit eigenen Löschregeln |
| Rechnungen, Spenden, Briefe später | ein Ziel | zwei Ziele |
| Aufwand jetzt | Art und Kennzeichen zusätzlich | etwas kleiner |

Verworfen ist auch eine gemeinsame Personentabelle unter `players` und `users`: Sie würde jeden heutigen Zugriff auf Spieler ändern,
ohne dass der Verein davon etwas hat.

## 5. Rechte und Sichtbarkeit

| Recht | Darf | Vergebbar an Vereinsgruppen |
|---|---|---|
| `member:view` | Adressbuch lesen, Zahlen sehen | ja |
| `member:manage` | anlegen, ändern, Sammeländerung, zusammenführen, Anträge entscheiden | ja |
| `member:export` | Listen herunterladen, Bestandsmeldung | ja |
| Admin | alle drei, dazu Felder, Mitgliedsarten, Antragstexte (`club:settings`), Import, Konten einladen (`user:invite`), endgültig löschen (`privacy:erase`) | nein |

- Nur vereinsweit (Ressource `club`). Trainer sehen ohne dieses Recht nichts aus dem Adressbuch; ihre Kontaktseite bleibt, wie sie ist.
- **Zweiter Faktor:** Wer eines der drei Rechte hat, sieht die Anschriften des ganzen Vereins. Ist `members` an, brauchen diese Personen und alle Admins den
  zweiten Faktor, wie bei den sensiblen Bereichen (#324). Ohne ihn ruhen die drei Rechte und die Admin-Rolle. Dafür ändern sich drei Stellen zusammen (F2). Der Dialog zum Einschalten nennt
  vorher, wer den zweiten Faktor noch einrichten muss. Für die übrigen Mitglieder ändert sich nichts.
- **Konten einladen bleibt Sache der Admins.** `user:invite` ist bewusst nie vergebbar (`permissions.ts:177`); `member:manage` darf kein Umweg sein.
- Name und Geburtsdatum eines verknüpften Spielers ändert nur, wer auch `player:manage` hat. Sonst könnte die Geschäftsstelle Altersklassen
  und Einwilligungsgrenzen verschieben.
- Protokoll über `writeWithAudit` mit Feldnamen, nie mit Werten; die Vorgänge kommen in `ADMIN_AUDIT` der Verwaltungsoberfläche. Jeder Export steht mit Feldern, Filter und Zahl der Zeilen im Protokoll.

### Zugang zum Verein (erst Teil C)

In A und B gibt ein Adresseintrag niemandem Zugang. Teil C ergänzt den Bezug „Mitglied“ an drei Stellen im selben PR: `club_people`, `ActorContext` mit `hasClubRelation`, und
`person-list.ts` mit eigener Art. Ein Test vergleicht alle drei je Art von Bezug.

- **Wer:** Konto am Eintrag mit laufender Mitgliedschaft; Konto einer sorgeberechtigten Person, deren Kind Mitglied und unter 18 ist. Tage zählen in der Zeitzone des Vereins. Nur solange
  `member_area` an ist; der View liest den Modulschalter mit, sonst bliebe Zugang ohne Seite, auf der man ihn ändern kann.
- **Was:** Mitteilungen an den ganzen Verein, Organigramm soweit freigegeben, „Mitgliedschaft“. Keine Rechte an Teams. Ein Kennzeichen wie „Spender“ gibt nie Zugang.
- **Ende:** Am Tag nach dem Ende der Mitgliedschaft. Besteht kein anderer Bezug, räumt der stündliche Lauf auf wie „aus dem Verein entfernen“ (`removeFromClub`: Dienste, Fahrten, Kalender-Abo, Profil).
  Bleibt ein Bezug, etwa als Spieler im Kader oder Elternteil, endet nichts von selbst; die Seite nennt das beim Eintragen des Austritts.

## 6. Löschen und Auskunft

```
 stündlicher Lauf, je Eintrag: hasPurpose?
        │ ja ──▶ inactive_since leeren
        │ nein
        ▼
   inactive_since leer? ──▶ HEUTE setzen (nie ein altes Datum); Felder „mit dem Austritt löschen“ leeren
   inactive_since älter als 365 Tage? ──▶ Zeile sperren, hasPurpose erneut prüfen, dann löschen
```

Die Frist beginnt an dem Tag, an dem der Lauf das Ende des Zwecks feststellt, nicht am Ende der letzten Mitgliedschaft. Sonst verschwände ein Mitglied von 2020 sofort, sobald sein
Kennzeichen „Sponsor“ entfällt. Gleiches Muster wie `consentLapsedAt` (`retention.ts:133`).

| Daten | Frist | Grund |
|---|---|---|
| Eintrag ohne Zweck | 365 Tage | Rückkehr zur nächsten Saison und Meldung zum 1. Januar; gleiche Frist wie das Konto-Archiv (Nico, 15.12.). Der Zweck endet mit der Mitgliedschaft, eine gesetzliche Aufbewahrung gibt es für diese Angaben nicht. |
| Verknüpfung zu Sorgeberechtigten | 18. Geburtstag | gesetzliche Vertretung endet |
| Antrag, nicht von allen bestätigt | 7 Tage | wie eine Einladung |
| Antrag, abgelehnt | 90 Tage | Rückfragen; deckt die Zweimonatsfrist des § 21 Abs. 5 AGG |
| Antrag, bestätigt und offen | 180 Tage | Hinweis an die Geschäftsstelle ab Tag 14 |
| Antrag, angenommen | Angaben sofort, Nachweis (wer, wann, Textfassung) mit dem Eintrag | die Angaben stehen dann im Adressbuch |
| Antrag auf Änderung oder Austritt (`member_requests`) | 90 Tage nach der Entscheidung | Rückfragen |
| Einwilligung (`entry_consents`) | wie bei Spielern: widerrufen bis Ende des 3. Folgejahres, sonst mit dem Eintrag | Nachweis, Art. 7 Abs. 1 DSGVO |
| Zahlen (`member_figures`) | unbegrenzt | nur getrennte Summen, siehe Abschnitt 7 |

Belege für Beiträge (§ 147 AO) gehören in das spätere Modul und behalten dort die nötigen Angaben selbst. Das Adressbuch bleibt dadurch kurz.

- **Auskunft:** Der eigene Eintrag mit Zeiträumen, Abteilungen, Feldern und Anträgen kommt in „Meine Daten“ und in die Auskunft durch Admins.
  Sorgeberechtigte stehen beim Kind nur mit Namen.
- **Löschen auf Antrag:** durch Admins. Im Protokoll steht die vorhandene Aktion `privacy:erase` mit `addressEntryId`. Keine neue Aktion: Die Löschliste nach dem Einspielen einer Sicherung
  kennt nur feste Aktionen (`erasures-apply.ts:29`), eine unbekannte macht die ganze Liste ungültig und hielte OpenHockey nach einem Rückschritt auf eine ältere Version an. `erasures-export.sql`
  und `erasures-apply.ts` geben die Kennung weiter und löschen den Eintrag erneut. Was der Löschlauf löscht, holt der nächste Lauf von selbst nach.
- **Spieler anonymisieren** ist bei verknüpftem Eintrag eine ausdrückliche Wahl: „nur sportliche Daten, Mitgliedschaft bleibt“ (Name und Geburtsdatum gehen vorher an den Eintrag, der Verweis wird gelöst)
  oder „ganze Person“ (Eintrag geht mit). Ein Löschantrag nach Art. 17 wählt „ganze Person“ vor. Die Wahl steht im Nachweis (`keptEntryId` oder `addressEntryId`); nach einer
  Wiederherstellung gilt die Wahl, nicht der Zustand der Sicherung: Der Eintrag wird nur gelöscht, wenn ein Nachweis ihn mit `addressEntryId` nennt.
- **Konto löschen** und **„aus dem Verein entfernen“** leeren `user_id` am Eintrag (F4).
- Löschkonzept, Verzeichnis, TOM und die Vorlage der Datenschutzhinweise bekommen je Teil ihre Zeilen; `docs-sync.test.ts` prüft die Fristen.

## 7. Abläufe

### Mitgliederbereich (Teil C)

**Konto:** Admins laden vom Eintrag aus ein. Die Einladung enthält nur die Kennung des Eintrags, keine Rollen. Ein bestehendes Konto muss bestätigen; dabei prüft die API Verein, Eintrag und
Eindeutigkeit erneut. Ohne Einladung entsteht nie ein Konto.

**Selbst ändern:** Unter „Mein Konto“ erscheint „Mitgliedschaft“ mit den eigenen Angaben und den Kindern unter 18. Sofort änderbar sind Anschrift, Telefon, E-Mail für Vereinspost und
freigegebene eigene Felder. Die Geschäftsstelle sieht „vom Mitglied geändert“ mit Datum und eine Zahl am Menüeintrag, bis jemand es angesehen hat. Die E-Mail zum Anmelden ist davon getrennt.

**Beantragen:** Name, Geburtsdatum, Mitgliedsart, Abteilung und Austritt gehen als Antrag an die Geschäftsstelle. Sie trägt den Austritt zum Datum nach Satzung ein und entscheidet
nicht, ob jemand austreten darf (§ 39 BGB); „ablehnen“ gibt es beim Austritt nicht, nur ein anderes Datum mit Begründung. Das Mitglied bekommt sofort eine Eingangsbestätigung per E-Mail.

**Kinder:** Zugriff haben Eltern mit laufender Verknüpfung zum Spieler und Sorgeberechtigte am Eintrag mit Konto, bis 18. Ab der Altersgrenze des Vereins (M7) darf ein Kind mit eigenem Konto Anschrift und
Kontakt ebenfalls ändern. Austritt und Mitgliedsart beantragen bis 18 nur die gesetzlichen Vertreter.

**Getrennte Eltern:** Haben Sorgeberechtigte verschiedene Anschriften, sieht jede Person beim Kind nur ihre eigene, die des Kindes erscheint als „hinterlegt“. Die Geschäftsstelle kann das je Kind
auch bei gleicher Anschrift setzen (`hide_address`). Dieselbe Regel gilt in der Auskunft, die Eltern
zum Kind herunterladen. Das verhindert, dass ein Umzug ungewollt bekannt wird.

**Beim Bauen entschieden:**
- Der View `member_relations` ist die eine Quelle für den Bezug „Mitglied“; `club_people`, `ActorContext` und die Personenliste lesen ihn.
- Anschrift und Kontakt des Kindes sieht ein Elternteil nur mit eigenem Konto an einem Eintrag als sorgeberechtigte Person. Stehen weitere Sorgeberechtigte am Kind, müssen Kind und alle bekannten Anschriften
  gleich sein. Anschrift, E-Mail und Telefon erscheinen nur zusammen oder gar nicht, und was verborgen ist, lässt sich auch nicht ändern.
- Steht das Mitglied im Kader, lädt der Verein das Athletenkonto oder die Eltern wie bisher unter „Personen“ ein. Ein zweiter Weg am Eintrag könnte ein fremdes Konto zum Athleten machen.
- Einladen geht nur mit laufender Mitgliedschaft (eigene oder die eines Kindes unter 18) und ab 14 Jahren; beides prüft die API beim Bestätigen noch einmal.
- Zwei Einträge, von denen einer ein Konto hat, führen nur Admins zusammen: Das Konto bekäme sonst Zugang zu einem anderen Eintrag, ohne dass ein Admin ihn vergeben hat.
- Zwischen Altersgrenze und 18 gilt eine Einwilligung erst mit der Zustimmung der Vertretung und, bei eigenem Konto, des Kindes. Ab 18 zählt nur die eigene.
- Was ein Mitglied selbst tut, steht als `membership:self` mit Feldnamen im Nachweis, aber nicht im Protokoll der Verwaltung: Dort stehen nur Handlungen der Verwaltung.

### Aufnahmeantrag (Teil D)

```
 /aufnahme/<kennung>     (öffentlich, kein Konto; Link und QR-Code zum Ausdrucken, `uqr` ist schon da)
   │ Formular: 1 bis 6 Personen mit gleicher Anschrift, Mitgliedsart, Abteilung, Eintrittsdatum
   │ Hinweise zu Satzung und Datenschutz, Fassung wird gespeichert
   ▼
 gespeichert, Antwort immer gleich ──▶ EINE Mail an die absendende Person, ohne Text aus dem Formular
   ▼
 Link öffnet eine Seite, erst der Knopf bestätigt (Virenscanner öffnen Links)
   │ erst jetzt: Mails an weitere Personen, die zustimmen müssen (höchstens 7)
   │   weitere Erwachsene: jede selbst
   │   Minderjährige: beide Sorgeberechtigte, oder eine mit der Erklärung „allein sorgeberechtigt“
   │ 7 Tage ohne alle Bestätigungen ──▶ gelöscht
   ▼
 „Neue Anträge“ bei der Geschäftsstelle, mit Prüfhinweisen
   ├─ annehmen ──▶ Abgleich mit vorhandenen Einträgen und Spielern ──▶ Einträge, Familie, Mitgliedschaft in einer Transaktion ──▶ Mail
   └─ ablehnen ──▶ Mail ohne Begründung, Löschung nach 90 Tagen
```

- **Eine Bestätigung per Mail beweist ein Postfach, keine Identität.** Gespeichert wird, wer was erklärt hat. Gleiche Adressen bei beiden Sorgeberechtigten, gleiche Adresse wie das Kind und „allein sorgeberechtigt“
  stehen als Prüfhinweis am Antrag; annehmen geht dann nur mit dem Haken „geprüft“. Denselben Haken braucht es, wenn ein
  Antrag einem Kind, das der Verein schon kennt, neue Sorgeberechtigte zuordnet; die bisherigen stehen dabei.
- Der Verein kann die Seite erst veröffentlichen, wenn Satzung, Datenschutzhinweis und mindestens eine Mitgliedsart hinterlegt sind und `TRUSTED_PROXIES` gesetzt ist
  (in beiden mitgelieferten Compose-Dateien vorhanden).
- Pflicht sind Name, Geburtsdatum, Anschrift, E-Mail. Telefon und Geschlecht sind freiwillig und so beschriftet.
- Ein Konto entsteht durch den Antrag nicht. Einladen können Admins danach (Teil C).
- Zwei Klicks auf „Annehmen“ oder zwei Personen zugleich: Der Antrag wird gesperrt gelesen, der zweite bekommt „schon entschieden“.
- Höchstens 6 Personen je Antrag, mit einer Anschrift und einem Satz Sorgeberechtigter für alle unter 18. Familien mit verschiedenen Sorgeberechtigten stellen zwei Anträge.
- Die erste E-Mail geht bei Kindern an die erste sorgeberechtigte Person, sonst an die erste erwachsene. Keine E-Mail enthält Text aus dem Formular, auch keinen Namen. Hinter dem Link steht nur, wofür diese Person zustimmt.
- Grenzen: 20 Anträge je Stunde und Absenderadresse, 200 je Tag und Verein. Die Frist von 7 Tagen beginnt nach der ersten Zustimmung neu.
- Trifft der Abgleich einen vorhandenen Eintrag, ergänzt Annehmen nur leere Angaben. Abweichendes ändert die Geschäftsstelle selbst; eine laufende Mitgliedschaft bleibt.
- Nach dem Annehmen verliert der Antrag sofort seine Angaben. Am Eintrag bleibt der Nachweis (`entry_applications`): gestellt am, Textfassung, wer wann zugestimmt hat.
- Die Seite ist ein Link. Einbetten in fremde Websites bleibt gesperrt (`frame-ancestors 'none'`).

**Form:** Das BGB schreibt für den Beitritt keine Form vor. Verlangt die Satzung Schriftform, genügt nach § 127 Abs. 2 BGB im Zweifel die
telekommunikative Übermittlung; ob das für die eigene Satzung gilt, klärt der Verein. Die Einstellungsseite sagt das. Bei Minderjährigen müssen die gesetzlichen Vertreter zustimmen
([Landessportbund NRW](https://www.vibss.de/vereinsmanagement/vereinsjugend/rechtsfragen-in-der-jugendarbeit/vereinsmitgliedschaft-minderjaehriger):
bei gemeinsamer Sorge beide). Das ist eine Vorlage, keine Rechtsberatung.

### Import, Export, Listen (Teil B)

- Import-Bereich `members` in `kinds.ts`. Eine Zeile je Person. Spalten: `mitgliedsnummer`, `vorname`*, `nachname`*, `geburtsdatum`, `geschlecht`, `strasse`, `plz`, `ort`,
  `land`, `email`, `telefon`, `mitgliedsart`, `eintritt`, `austritt`, `abteilungen`, `familie`, `kennzeichen` und `feld:<Name>`. Wiedererkannt wird über die Nummer, sonst über Name und Geburtsdatum.
  Ohne Geburtsdatum und Nummer warnt die Vorschau bei gleichem Namen. Der Import überschreibt nichts und verschickt keine Einladungen.
- Wer seit mehr als 365 Tagen ausgetreten ist und kein Kennzeichen hat, wird mit Hinweis übersprungen: Der Verein dürfte ihn auch hier nicht mehr speichern. Ein kürzerer Austritt wird
  übernommen; die Frist beginnt dann mit dem Import.
- Passt genau ein Spieler, schlägt die Vorschau die Verknüpfung vor; sie wird nie still gesetzt. Für bestehende Spieler gibt es eine Seite „Aus dem Kader übernehmen“.
- Export wie beim Kader: Felder wählen, CSV mit Schutz vor Formeln (`csvCell`).
- **Doppelte Einträge:** Die Liste zeigt Paare mit gleichem Namen und Geburtsdatum oder gleicher E-Mail und ähnlichem Namen. Zusammenführen ist immer eine bewusste Aktion mit Auswahl je Feld; Zeiträume, Kennzeichen und
  Verweise ziehen in einer Transaktion um. Zwei Spieler oder zwei Konten lassen sich so nicht zusammenlegen, dann bricht es mit Begründung ab.
- Listen speichern nur Filter und Spalten, keine Personen. Sichtbar für alle mit `member:view`.
- Sammeländerung für Mitgliedsart (ab Datum), Abteilung, Kennzeichen und eigene Felder. Die Vorschau liefert Zahl und Prüfsumme; hat sich inzwischen etwas
  geändert, muss sie neu geladen werden (Muster Import).
- **Beim Bauen entschieden:** Ergänzt werden nur leere Angaben, die Anschrift nur als Ganzes. Ein Name ohne Geburtsdatum und Nummer, den es schon gibt, legt nichts an. Überschneiden sich beim Zusammenführen
  Zeiträume, gilt der behaltene Eintrag. Der Nachweis nennt den aufgelösten Eintrag, damit Auskunft und Löschen nach einer Wiederherstellung auch ihn finden. Den Suchtext speichern weder Liste noch Protokoll.

### Zahlen und Bestandsmeldung (Teil E)

- Zahlen zu jedem Stichtag aus den Zeiträumen: nach Altersgruppe, Geschlecht, Mitgliedsart, Abteilung, dazu Ein- und Austritte je Jahr.
- **A-Zahl:** jede Person einmal. **B-Zahl:** je Abteilung mit Nummer des Fachverbands. Passive zählen mit. Gemeldet wird je Geburtsjahrgang.
- Ausgabe als CSV und als XML nach der DOSB-Schnittstelle 1.3 vom 04.12.2023 (`AnzahlM`, `AnzahlW`, `AnzahlD`, `AnzahlO` für „ohne Angabe“). Landesverbände nehmen unterschiedliche
  Dateien an, deshalb ist jedes Format eine Datei hinter einer gemeinsamen Schnittstelle.
- **Fehlende Angaben:** Ohne Geburtsdatum gibt es keinen Jahrgang, die Person fehlt dann in der Datei; ohne Geschlecht zählt sie unter `AnzahlO`. Vor dem Herunterladen nennt die Seite alle Personen ohne Geschlecht, Jahrgang oder Abteilung.
  Fehlt etwas, geht es nur mit ausdrücklicher Bestätigung weiter; OpenHockey rät nie ein Geschlecht.
- `member_figures` hält die Summen zum 1. Januar fest: je Altersgruppe (0–6, 7–14, 15–18, 19–26, 27–40, 41–60, ab 61), je Geschlecht, je Mitgliedsart und je Abteilung, aber **nie gekreuzt**, weil einzelne
  Personen sonst erkennbar blieben. Werte unter 3 stehen als „unter 3“. Bis 31. März wird neu gerechnet, weil die Geschäftsstelle im Januar nachträgt, danach bleibt der Stand.
- Geburtstage (nur runde, ab 18) und Jubiläen als Liste. Keine Mails.
- **Beim Bauen entschieden:** Organisationen zählen nicht, auch nicht als Fördermitglied. Gehören zwei Abteilungen zum selben Fachverband, zählt eine Person dort einmal. Wechselt jemand ohne Lücke die Mitgliedsart,
  ist das weder Ein- noch Austritt. Ein- und Austritte eines Jahres hält der Lauf ab dem folgenden Januar fest; geht das Modul erst später an, fehlen sie für dieses Jahr, weil Einträge schon gelöscht sein können.
  Der erste Stand bleibt dann 90 Tage offen, damit die Kartei eingelesen werden kann; ohne Mitglieder entsteht keiner. Wäre nur ein kleiner Wert verdeckt, ließe er sich aus dem Bestand ausrechnen,
  deshalb verdeckt OpenHockey im selben Merkmal weitere Werte (`hideSmallGroup`).
  Ein festgehaltener Austrittswert sinkt nicht mehr. Jubiläen zählen ab dem ersten Eintritt, eine Unterbrechung steht dabei. Die Ansprechperson gibt man beim Herunterladen an, gespeichert wird sie nicht.

## 8. Endpunkte und Seiten

Alle neu, Namen gegen die vorhandenen Controller geprüft (keiner belegt `address-entries`, `membership-applications` oder `public/`).

| Teil | Endpunkte | Seiten |
|---|---|---|
| A | `GET/POST address-entries`, `GET/PATCH/DELETE address-entries/:id`, `POST …/:id/memberships`, `PATCH …/memberships/:mid`, `GET/PUT member-settings`, `membership-types`, `address-labels`, `entry-fields` | `/mitglieder`, `/mitglieder/[id]`, Einstellungen in der Modulverwaltung |
| B | Import-Bereich `members`, `POST address-entries/export`, `entry-lists`, `POST address-entries/bulk`, `GET address-entries/duplicates`, `POST address-entries/merge`, `GET address-entries/adoptable`, `POST address-entries/adopt` | Listen und Export auf `/mitglieder`, `/mitglieder/uebernehmen`, `/mitglieder/doppelte` |
| C | `GET me/memberships`, `GET/PATCH me/memberships/:id`, `POST …/:id/requests`, `PUT …/:id/consents/:purposeId`, `GET member-requests`, `POST member-requests/:id/decide`, `GET address-entries/:id/member-area`, `POST …/:id/invite`, `DELETE …/:id/account`, `POST …/:id/seen`, `GET/POST consent-purposes`, `PATCH consent-purposes/:id` | `/konto/mitgliedschaft`, `/mitglieder/antraege` |
| D | `GET/POST public/membership-applications/:slug`, `POST public/membership-confirmations/preview`, `POST public/membership-confirmations`, `GET membership-applications`, `GET/PUT membership-applications/settings`, `POST membership-applications/:id/accept`, `POST …/:id/decline`, `DELETE …/:id` | `/aufnahme/[slug]`, `/aufnahme/bestaetigen`, Aufnahmen auf `/mitglieder/antraege` |
| E | `GET member-figures`, `POST member-reports/export`, `GET/PUT member-reports/settings` | `/mitglieder/zahlen`, Einstellungen in der Modulverwaltung |

Eintrag „Mitglieder“ in der Verwaltung, Abschnitt „Personen“, direkt nach „Personen“ (`ADMIN_ENTRIES` der Verwaltungsoberfläche), sichtbar mit eingeschaltetem Modul und `member:view`. Treffer im Adressbuch kommen in die Suche, mit
demselben Recht in der Abfrage. Texte in `de.json` und `en.json`. Das öffentliche Formular gibt es in beiden Sprachen; den Text des Vereins übersetzt OpenHockey nicht.

**Neue Abhängigkeit:** nur Teil E, `xmlbuilder2` 5.1.5 (MIT, gepflegt) für das XML. Sonst reichen vorhandene Bibliotheken (`papaparse`, `libphonenumber-js`, `zod`).

## 9. Funde der Prüfung

Alle im Plan eingearbeitet, soweit nicht anders vermerkt. „Z“ = aus der unabhängigen Zweitprüfung, am Code nachgelesen.

| # | Schwere | Fund | Regel |
|---|---|---|---|
| F1 | hoch | Name und Geburtsdatum stünden bei Spieler und Mitglied doppelt und liefen auseinander. | Mit `player_id` ist der Spieler die Quelle, per CHECK erzwungen. Lesen immer über den View `address_entry_people`. Beim Trennen zurückschreiben. |
| F2 (Z) | kritisch | `mfaMissing` ist ein einziger Schalter: `grantsOf` nimmt Admins dann alles, Gruppen aber nur Rechte aus `SENSITIVE_ACTIONS` (`permissions.ts:550`). Nur den Lader zu ändern, ließe die Geschäftsstelle ohne zweiten Faktor weiterarbeiten, und Admins verlören ihre Rolle ohne Erklärung. | `actor-context.ts`, `grantsOf` und `mfaRequired` zusammen ändern: Liste `MFA_MODULES` und `MFA_ACTIONS`. `members` kommt **nicht** in `SENSITIVE_MODULES`, daran hängen auch Seiten in „Mein Konto“. |
| F3 (Z) | kritisch | Nur `club_people` zu erweitern, erzeugt Personen, die sich anmelden können, aber in der Personenliste fehlen und Mitteilungen nicht sehen. | drei Stellen in einem PR, Abschnitt 5, erst in Teil C |
| F4 | kritisch | `removeFromClub` (`club-leave.ts:73`) kennt den Eintrag nicht. Nach „entfernen“ bliebe die Person über `club_people` im Verein. | Löst `user_id` am Eintrag, im selben PR wie der Zugang. Die Mitgliedschaft selbst bleibt, der Dialog sagt das. |
| F5 (Z) | kritisch | Ein Löschdatum aus dem „letzten Ende“ kann Jahre zurückliegen; der Eintrag wäre sofort weg. | Frist ab Feststellung, erneute Prüfung unter Sperre, Abschnitt 6 |
| F6 (Z) | hoch | `member:manage` mit Einladung oder freiem `user_id` umginge `user:invite` und könnte fremde Konten in den Verein holen. | Einladen nur Admins, `user_id` nur über Bestätigung |
| F7 (Z) | hoch | `notifications.user_id` ist NOT NULL (`schema.ts:730`), Antragstellende haben kein Konto. Eine Adresse in der Zeile, die nach dem Versand leer wird, verstieße gegen „genau ein Empfänger“; die Mail ginge dann mehrfach hinaus. | Spalte `confirmation_id` statt Adresse, CHECK „genau eines von beiden“, nur Kanal E-Mail. Adresse und Link entstehen beim Versand, gespeichert wird nur der Hash. Löschen des Antrags löscht die Zeile mit. |
| F8 (Z) | hoch | Das Formular könnte fremde Postfächer füllen. Eine Grenze je Empfänger sperrt Echte aus, eine je Verein alle. | Erst eine Adresse bestätigen, dann weitere. Kein Text aus dem Formular in der ersten Mail. Grenzen je Absenderadresse (`clientIp()` mit `TRUSTED_PROXIES`) und je Antrag; je Verein nur eine hohe Notgrenze mit Hinweis an Admins. Verstecktes Feld gegen einfache Bots. |
| F9 (Z) | hoch | Anonymisieren eines Spielers schriebe den Namen still in den Eintrag zurück; eine Wiederherstellung könnte eine gelöschte Person zurückbringen. | ausdrückliche Wahl, im Nachweis festgehalten, Abschnitt 6 |
| F10 (Z) | hoch | Bestätigung per Mail beweist keine Sorgeberechtigung. | Erklärung statt Nachweis, Prüfhinweise, Abschnitt 7 |
| F11 (Z) | mittel | Eine neue Aktion im Nachweis bräche das Zurückgehen auf eine ältere Version (`erasures-apply.ts:29`). | vorhandene Aktion `privacy:erase` mit neuer Kennung |
| F12 (Z) | mittel | Die gemeinsame Anschrift könnte den Umzug eines getrennten Elternteils verraten. | Abschnitt 7 |
| F13 | mittel | Die öffentliche Antwort könnte verraten, ob jemand schon Mitglied ist. | Antwort immer gleich, Abgleich nur in der Geschäftsstelle |
| F14 | mittel | Öffentliche Endpunkte laufen nicht durch `AuthGuard`, also auch nicht durch die Modulprüfung (`auth.guard.ts:58`). | Der Controller prüft das Modul selbst, 404 auch bei falscher Kennung. |
| F15 | mittel | Nach dem Löschen alter Einträge sänken die Zahlen früherer Jahre. | `member_figures` |

**Nicht übernommen:** Die Zweitprüfung rät, eigene Felder, Familien und gespeicherte Listen vorerst wegzulassen. Nico hat eigene Felder und Familien ausdrücklich im Umfang, die Beiträge brauchen Familien, und
Felder nachträglich in Import, Auskunft und Löschen einzubauen kostet mehr. Übernommen ist ihr Rat, den Zugang aus Teil A herauszuhalten.

## 10. Tests

```
TEIL A                                                         Ebene
 Eintrag anlegen: Person / Organisation / ohne Zweck → 400      API
 user_id im Anlegen, Ändern, Import → abgelehnt (F6)            API
 mit Spieler verknüpfen: Name leer, Lesen liefert Spieler       API
   └─ Spieler umbenannt → Eintrag zeigt neuen Namen             API
   └─ trennen → Name steht wieder am Eintrag                    API
   └─ anonymisieren: „nur sportliche Daten“ / „ganze Person“    API
 Zeiträume: Überschneidung → 409; Austritt und Rückkehr         API
 fremder Verein: Eintrag, Familie, Kind, Abteilung → 404        API
 Rechte: ohne / view / manage / export                          shared + API
 nur `members` an, ohne 2. Faktor: Admin und Gruppe (F2)        shared + API (/me erklärt es)
 Name des Spielers ohne player:manage → 403                     API
 Löschlauf: alte Mitgliedschaft + Kennzeichen entfällt heute
   → Eintrag bleibt 365 Tage (F5); Zweck kehrt zurück           API
 Auskunft enthält Eintrag                                       API
 Löschliste: Eintrag gelöscht; Wahl beim Anonymisieren bleibt,
   auch wenn die Mitgliedschaft in der Sicherung noch läuft     API
TEIL B
 Vorschau = Übernehmen; zweimal einlesen ändert nichts          API
 vor 3 Jahren ausgetreten → übersprungen; vor 3 Monaten → da    API
 gleicher Name ohne Geburtsdatum → Hinweis                      API
 Export: Recht, Protokoll ohne Werte, Zelle mit „=“             API
 Sammeländerung: veraltete Vorschau → 409                       API
 Zusammenführen: Zeiträume ziehen um; zwei Spieler → Abbruch    API
TEIL C
 Zugang je Art von Bezug: View = ActorContext = Personenliste   DB + API (F3)
   └─ endet heute / gestern; Kind wird 18; Modul aus; Spender   DB (Zeitzone des Vereins)
 removeFromClub → kein Zugang mehr (F4)                         API
 Mitgliedschaft läuft ab → Dienste und Abo enden                API
   └─ noch Spieler im Kader → Zugang bleibt, Hinweis            API
 Anschrift ändern; Mitgliedsart ändern → 400, Antrag geht       API
 Austritt beantragen → Eingangsbestätigung, kein „ablehnen“     API
 Elternteil bis 18; fremdes Kind → 404; andere Anschrift verborgen  API
 Einladung: neues Konto, bestehendes Konto muss bestätigen;
   Eintrag inzwischen gelöscht oder vergeben → klarer Fehler    API
 Einwilligung geben, widerrufen                                 API
TEIL D
 Erwachsene / ein Kind mit zwei Zustimmungen / allein sorgeberechtigt  API + E2E
 vor der ersten Bestätigung geht genau eine Mail hinaus (F8)    API
 gleiche Adresse zweimal → Annehmen nur mit „geprüft“ (F10)     API
 GET auf den Link bestätigt nichts; Link zweimal; abgelaufen    API
 gleiche Antwort für bekannt und unbekannt                      API
 Modul aus, falsche Kennung, nicht veröffentlicht → 404         API
 Grenze je Absender; ohne TRUSTED_PROXIES nicht veröffentlichbar  API
 zweimal annehmen gleichzeitig → ein Mitglied                   API
 Mail ohne Konto: einmal verschickt, endgültig gescheitert,
   Antrag vorher gelöscht (F7)                                  API
TEIL E
 A- und B-Zahl; mehrere Abteilungen; passiv; Stichtag am Ein- und Austrittstag  API
 ohne Geschlecht → keine Datei ohne Bestätigung                 API
 XML gegen eine feste Beispieldatei                             API
 Stand zum 1. Januar: Neuberechnung bis 31. März, danach fest; Wert 2 → „unter 3“  API
OBERFLÄCHE  Anlegen → Austritt → Liste; Antrag von außen bis Mitglied   E2E
```

**Regression:** Ohne eingeschaltetes Modul bleiben `/me`, Mitteilungsempfänger und Konto-Archiv unverändert (bestehende Tests laufen ohne Änderung weiter). Mails an Konten laufen
nach F7 wie vorher.

**Leistung:** Zielgröße 5.000 Einträge je Verein `[estimated]`. Liste mit Seiten und Filter in SQL, Index `(club_id, lower(last_name))`; Zahlen als eine Abfrage mit `GROUP BY`.
Der Löschlauf fasst nur Einträge an, deren Zustand sich ändert. `club_people` wird bei jeder Anfrage gelesen, die neuen Zweige brauchen deshalb Indizes auf `user_id` und
`guardian_entry_id`; beim Bau mit `EXPLAIN` an 5.000 Einträgen prüfen.

## 11. Was schiefgehen kann

| Weg | Fehler | Abgefangen | Test | Was die Person sieht |
|---|---|---|---|---|
| Verein verlassen | Zugang bleibt bestehen | F3, F4, Abschnitt 5 | ja | abgemeldet vom Verein |
| Antrag | Mail kommt nicht an | Warteschlange wiederholt; Seite nennt Absender und 7 Tage | ja | Hinweis, neu absenden möglich |
| Antrag | Flut von Anträgen | F8, Unbestätigtes verfällt | ja | „Bitte später noch einmal“ |
| Annehmen | Person gibt es schon | Abgleich vor dem Anlegen | ja | Auswahl „gleiche Person“ oder „neu“ |
| Import | halbe Datei | alles oder nichts | vorhanden | Zeile mit Fehler |
| Meldung | Personen fehlen in der Datei | Liste der Lücken, Bestätigung | ja | Zahl und Namen |
| Löschlauf | Eintrag zu früh gelöscht | F5: Frist ab Feststellung, Prüfung unter Sperre | ja | Hinweis „wird gelöscht am“ am Eintrag |

Keine offene kritische Lücke.

## 12. Nicht im Umfang

- **Beiträge, Bankverbindung, SEPA, Spenden, Buchhaltung:** eigene Module, bauen auf `address_entries` und `club_memberships` auf.
- **Briefe, Vorlagen, Archiv, Mails an Listen:** Modul Dokumente. Mitteilungen an Gruppen gibt es schon.
- **Mitgliedsausweis:** später, liest nur den Eintrag.
- **Kündigungsfrist automatisch berechnen:** steht in der Satzung, die Geschäftsstelle trägt das Datum ein.
- **Dokumente je Mitglied:** Modul Dokumente.
- **Antrag in fremde Website einbetten, WordPress-Plugin:** Block Website-Integrationen.
- **Mitgliederliste für alle Mitglieder:** braucht einen Zweck und ein Widerspruchsrecht, kein Bedarf genannt.
- **Recht auf einzelne Abteilungen oder das eigene Team:** später möglich, die Zuordnung ist im Modell schon da.
- **Excel-Vorlagen einzelner Landesverbände:** erst mit einer echten Vorlage, als weiteres Format.
- **Partner aus M22 in das Adressbuch überführen:** später ein leerer Verweis `partners.entry_id`, keine Umstellung nötig.
- **App, Chat, Vereinsfinder, Single Sign-on** aus Nicos Liste: eigene Blöcke.

## 13. Entscheidungen

| # | Frage | Stand |
|---|---|---|
| D1 | Kommt „Mitglieder und Adressen“ als nächstes Modul, und in welchem Umfang? | **entschieden** (Nico, 01.01.2027): ja, alle fünf Teile |
| E1 | Mitglieder ändern Anschrift und Kontakt sofort, ohne Freigabe | technisch entschieden, später je Verein umstellbar |
| E2 | Löschen 365 Tage nach dem Austritt | übernommen von Nicos Entscheidung zum Konto-Archiv (15.12.) |
| E3 | Zustimmung beider Sorgeberechtigter | technisch entschieden, folgt der Rechtslage |
| E4 | Zweiter Faktor für Admins und alle mit Recht am Adressbuch, sobald das Modul an ist | folgt Nicos Entscheidung zu sensiblen Bereichen (27.12.) und dem Grundsatz „Stand der Technik“ (01.01.2027) |
| E5 | Nur Admins laden zu Konten ein | bleibt wie heute |

Rechtlich vor dem ersten echten Verein prüfen: Texte des Antrags, 90 Tage für abgelehnte Anträge, Weitergabe an den Landessportbund (Satzung oder Hinweis).

## 14. Umsetzung

| Schritt | Berührt | Hängt ab von |
|---|---|---|
| A Adressbuch | packages/db, packages/shared, apps/api, apps/web | Verwaltungsoberfläche (`parent`, `area`) |
| B Import, Export, Listen | apps/api/data-import, apps/web | A |
| C Mitgliederbereich | apps/api, apps/web/konto | A |
| D Aufnahmeantrag | apps/api, apps/web/aufnahme | A |
| E Zahlen | apps/api, apps/web | A |

Spur 1: A, danach C und D nacheinander. Spur 2 nach A: B, danach E. Beide Spuren ändern `messages/*.json`, `schema.ts` und `Loeschkonzept.md`; A legt deshalb
Rechte und Modulkennungen schon vollständig an (spätere Module als `planned`).

## Implementation Tasks

Aufwand: Mensch / Claude Code `[estimated]`.

- [x] **T1 (P1, ~4 Tage / ~90 min)** Teil A, Datenmodell, View `address_entry_people`, Rechte, `MFA_MODULES`. Aus F1, F2, F6. Dateien: `packages/db`, `packages/shared`. Prüfen: `pnpm --filter @openhockey/db test`, `pnpm --filter @openhockey/shared test`
- [x] **T2 (P1, ~2 Tage / ~45 min)** Teil C, Zugang an drei Stellen, `removeFromClub`, Aufräumen nach Ablauf, Einladung. Aus F3, F4, F6. Dateien: Migration, `actor-context.ts`, `permissions.ts`, `person-list.ts`, `club-leave.ts`, `admin.controller.ts`. Prüfen: Vergleichstest. Danach `/security-review`
- [x] **T3 (P1, ~4 Tage / ~90 min)** Teil A, API und Seiten. Prüfen: API-Tests, E2E
- [x] **T4 (P1, ~2 Tage / ~45 min)** Teil A, Löschlauf, Auskunft, Löschliste, Datenschutzunterlagen. Aus F5, F9, F11. Prüfen: `docs-sync.test.ts`, Wiederherstellungstest
- [x] **T5 (P1, ~4 Tage / ~75 min)** Teil B. Prüfen: Import zweimal, Export, Sammeländerung, Zusammenführen
- [x] **T6 (P1, ~3 Tage / ~60 min)** Teil C, Seiten, Anträge, Einwilligungen. Aus F12. Prüfen: Rechte der Eltern bis 18
- [x] **T7 (P1, ~1 Tag / ~30 min)** Teil D, Mail ohne Konto. Aus F7. Dateien: `notifications.ts`, `schema.ts`. Prüfen: bestehende Mailtests und neue
- [x] **T8 (P1, ~4 Tage / ~90 min)** Teil D, Formular, Bestätigung, Entscheidung, Grenzen. Aus F8, F10, F13, F14. Danach `/security-review`
- [x] **T9 (P2, ~3 Tage / ~60 min)** Teil E. Aus F15. Prüfen: XML gegen Beispieldatei

## Abgleich mit dem Bestand (Reality rows)

| Aussage | Beleg | Ergebnis |
|---|---|---|
| Keine Anschrift, kein Geschlecht, kein Ein- und Austritt im Schema | `packages/db/src/schema.ts:241`, `:806` | stimmt |
| `club_people` entscheidet über den Zugang | `apps/api/src/auth.guard.ts:71`, `packages/db/src/club-people.ts:12` | stimmt, aber nicht allein (F3) |
| Warteschlange verlangt ein Konto | `packages/db/src/schema.ts:730` | stimmt |
| Import nur für Admins | `apps/api/src/data-import.controller.ts` (`club:settings`) | stimmt |
| Nachweis-Aktionen sind fest | `apps/api/src/erasures-apply.ts:29` | stimmt |
| `parent` und `area` im Modulkatalog | noch nicht auf main | Voraussetzung, kommt mit der Verwaltungsoberfläche |
| DOSB-Schnittstelle 1.3 | Datei folgt dem Beispiel der amtlichen Beschreibung vom 04.12.2023, in keinem Meldeportal hochgeladen | ungeprüft |
| § 127 Abs. 2 BGB, § 39 BGB, § 21 Abs. 5 AGG | Gesetzestext auf gesetze-im-internet.de gelesen | Wortlaut stimmt; die Anwendung auf die eigene Satzung prüft der Verein |

REALITY: premise-table finding 8 Aussagen, 1 ungeprüft packages/db/src/schema.ts:730
REALITY: already-done pass seit 01.01.2027 nichts zu Mitgliedern auf main packages/db/src/schema.ts:241
REALITY: surface-check pass keine vorhandene Route mit diesen Namen apps/api/src/first-run.controller.ts:55
REALITY: binding-decisions pass Nicos Entscheidungen vom 15.12., 27.12. und 01.01. beachtet docs/Mitglieder-Plan.md:423
REALITY: numbers pass Dateizahlen und Aufwand sind geschätzt und so gekennzeichnet docs/Mitglieder-Plan.md:32
REALITY: deferred-asks pass jeder verschobene Wunsch steht mit Grund in Abschnitt 12 docs/Mitglieder-Plan.md:409
REALITY: pr-count finding fünf PRs statt einem, begründet in Abschnitt 3 docs/Mitglieder-Plan.md:32
REALITY: transaction-semantics pass Annehmen, Zusammenführen und Löschen laufen in einer Transaktion mit Sperre apps/api/src/retention.ts:213

## Decision ledger

| ID | Wahl | Antwort | Stand |
|---|---|---|---|
| D1 | Nächstes Modul und Umfang | Karte vom 01.01.2027, Nico: „Ja, alle fünf Teile“ | approved |
| F1–F15 | technische Regeln aus Abschnitt 9 | Vollmacht „selbst entscheiden, ob Rückfragen nötig sind“ (Nico, 14.12.2026) | approved |
| E1–E5 | Abschnitt 13 | wie dort vermerkt | approved |

Approval readiness: PASS (D1, F1–F15, E1–E5)

## Zusammenfassung

- Scope Challenge: Umfang angenommen, Zugang zum Verein von Teil A nach Teil C verschoben
- Architektur: 9 Funde, Codequalität: 2, Tests: 4 Lücken geschlossen, Leistung: 0 Funde, 1 Prüfpunkt beim Bau
- Fehlerfälle: 0 offene kritische Lücken
- TODOS.md: nicht vorhanden, nichts ergänzt
- Zweitprüfung: abgeschlossen, 12 Funde, 11 eingearbeitet, 1 teilweise
- Parallel: 2 Spuren nach Teil A
- Offene Entscheidungen: 0

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| CEO Review | `/plan-ceo-review` | Umfang | 0 | — | — |
| Codex Review | `/codex review` | unabhängige zweite Sicht | 0 | nicht verfügbar | — |
| Outside Voice | in `/plan-eng-review` | unabhängige zweite Sicht | 1 | ISSUES RESOLVED (PLAN) | 12 Funde, 11 eingearbeitet, 1 teilweise |
| Eng Review | `/plan-eng-review` | Aufbau und Tests | 1 | CLEAR (PLAN) | 15 Funde, alle eingearbeitet |
| Design Review | `/plan-design-review` | Oberfläche | 0 | — | — |

**OUTSIDE COVERAGE:** Nur ein eigener Durchgang mit demselben Modell; ein anderes KI-System war nicht verfügbar.

**VERDICT:** ENG CLEARED. Gebaut wird Teil A, sobald die Verwaltungsoberfläche mit `parent` und `area` auf main ist.

NO UNRESOLVED DECISIONS
