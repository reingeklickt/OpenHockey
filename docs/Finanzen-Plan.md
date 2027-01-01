# M29 Rechnungen, Beiträge und Buchhaltung

Stand: 01.01.2027, Plan aus `/plan-eng-review` gegen main. Nichts davon ist gebaut. Für Vereine, die das Modul nicht einschalten, ändert sich nichts.

## 1. Auftrag

Nico (01.01.2027) nennt für „Mitglieder & Finanzen“: Beiträge, Rechnungen, Mahnwesen, Kontoauszug-Import und eine **echte Vereinsbuchhaltung mit SKR 42, Belegen und Jahresabschluss**,
nicht nur eine Einnahmenliste. Grundsätze: alles als Modul mit Untermodulen, deutsches Recht und DSGVO, Sicherheit nach Stand der Technik, auditfähig.

Ergebnis für den Verein: Die Kassenführung erzeugt Beiträge und Rechnungen an einer Stelle, zieht sie per Lastschrift ein, sieht, wer noch offen ist, und hat am Jahresende
Abschluss, Kassenprüfung und Unterlagen für Steuerberatung und Finanzamt fertig.

Der Satz „Kasse ist nicht OpenHockey“ in [M22-Plan](M22-Plan.md), Abschnitt 9, ist damit überholt.

**Keine Steuer- oder Rechtsberatung.** Die Software rechnet und dokumentiert. Zuordnung zu Sphären, Steuersätze und Abschluss verantwortet der Verein. Vor dem ersten echten Einsatz
prüft eine Steuerberatung die Abläufe (Abschnitt 14).

## 2. Was es schon gibt

| Teilaufgabe | Bestand | Folge für den Plan |
|---|---|---|
| Personen, Firmen, Anschriften | `address_entries`, `families`, `entry_guardians` (M27 Teil A) | Quelle für Empfänger; Finanzdaten leben länger und brauchen eigene Kopien (F1) |
| Mitgliedsart, Zeiträume, Abteilung | `membership_types`, `club_memberships`, `membership_areas` | Grundlage der Beitragsregeln |
| Verschlüsselung | `packages/db/src/secretbox.ts` (AES-256-GCM) | für IBAN, Bankdateien, Lastschriftdateien |
| Protokoll | `audit_log`, 365 Tage | zu kurz für die Buchhaltung; eigene Nachweise (F4) |
| Löschfristen | `retention.ts`, stündlich | bekommt die Finanzfristen dazu |
| Wiederherstellung | `restore.sh`, `erasures-apply.ts` | holt Löschungen nach, aber keine verlorenen Buchungen (F5) |
| Zweiter Faktor | `MFA_MODULES`, `MFA_ACTIONS` | alle Finanzrechte kommen dazu |
| Mailversand | `notifications`, Konto ist Pflicht | Empfänger ohne Konto fehlen (F12) |
| PDF, XML, Bankformate | nichts | neue Bibliotheken, Abschnitt 11 |

## 3. Umfang (Scope Challenge)

```
 finance  „Finanzen“ (Hauptmodul, Bereich Verein, Standard aus)
   │      Vereinsangaben, Zahlungspartner, offene Posten, Zahlungen, Belege, Mahnungen
   ├── invoices      Rechnungen                      braucht sonst nichts
   ├── dues          Beiträge                        braucht zusätzlich: members
   ├── direct_debit  SEPA-Lastschrift                für Beiträge und Rechnungen
   ├── bank_import   Kontoauszug                     für alle Zahlungen
   └── accounting    Buchhaltung                     liest alles Obige, läuft auch allein
```

Jedes Untermodul ist einzeln nutzbar. Ein kleiner Verein schaltet nur `dues` ein, ein Verein mit Steuerberatung nur `invoices`.
Neu im Modulkatalog: `requires` für Abhängigkeiten außerhalb des eigenen Hauptmoduls (`dues` braucht `members`). Einschalten geht nur, wenn die Voraussetzung an ist;
`members` geht nicht aus, solange `dues` an ist.

| Teil | Modul | Inhalt | Dateien |
|---|---|---|---|
| A | `finance`, `invoices` | Vereinsangaben, Rechte, Zahlungspartner, offene Posten, Zahlung von Hand, Rechnung mit PDF, Storno, Aufbewahrung | ca. 44 |
| B | `dues` | Beitragsregeln, Ermäßigung, abweichende Zahler, Beitragslauf mit Vorschau | ca. 24 |
| C | `direct_debit` | Mandate, Ankündigung, Lastschriftdatei, Sammeleingang, Rückgabe, eigener Schlüssel | ca. 26 |
| D | `bank_import`, `finance` | Kontoauszug einlesen, Zahlungen zuordnen, Mahnungen | ca. 24 |
| E | `accounting` | doppelte Buchführung: Kontenrahmen importieren, Journal, Belege, Buchungsvorschläge, Umsatzsteuer, Kassenbuch | ca. 38 |
| F | `accounting` | Auswertungen, Jahresabschluss als Überschussrechnung je Sphäre mit Vermögensübersicht, Jahreswechsel, Kassenprüfung, Export für die Prüfung | ca. 26 |
| G | `invoices` | E-Rechnung ausstellen und empfangen | ca. 14 |
| H | `accounting` | Bilanz mit Gewinn- und Verlustrechnung | ca. 14 |

Alle Dateizahlen `[estimated]`. Je Teil ein PR.

**Kleinste sinnvolle Lieferung:** A, B, C. Damit läuft der Beitragseinzug; die Ankündigung steht in der Beitragsmitteilung. Per Mail geht sie an Personen ohne Konto erst, wenn M27 Teil D (Mail ohne Konto) da ist, bis dahin als Sammel-PDF für die Post. **Das Ziel aus dem Auftrag** (echte Buchhaltung) ist erst mit E und F erreicht; beide sind fester Teil des Plans, nicht „später“. Die Bilanz (H) kommt danach (Entscheidung E4).

**Warum ein gemeinsames Modell und trotzdem acht PRs:** Rechnung, Beitrag und Buchung teilen sich offene Posten, Zahlungen und Sphären. Wer sie getrennt entwirft, baut alles zweimal um.
Einzeln gebaut lassen sich aber Geldbewegung (C), Unveränderbarkeit (E) und Abschluss (F) getrennt prüfen. Preis: sieben zusätzliche Merges.

**Reihenfolge:** A zuerst. Danach sind zwei Stränge unabhängig: B, C, D (Geld einziehen) und E, F, H (Buchhaltung). G bis spätestens Ende 2027 (Abschnitt 10). **Vor Teil E** prüft eine Steuerberatung die Buchungstabelle aus Abschnitt 5 und ein Musterjahr auf Papier, und das Nutzungsrecht an der Kontenliste ist geklärt oder der Import bleibt der Weg.

## 4. Datenmodell

```
 address_entries ◀·· SET NULL ·· finance_parties ─< sepa_mandates (C)
                                   │  (Name, Anschrift als eigene Kopie)
        invoices ─< invoice_lines  │
   (A)      │                      │
            ├──────────▶ claims ───┘   offener Posten: Forderung oder Verbindlichkeit
        dues_items ─────▶   │  └─< claim_lines  (Betrag, Buchungsart, Sphäre, Steuer)
   (B)      │               │
        dues_runs           ├─< claim_adjustments
                            ├─< payment_allocations >─ payments ─▶ money_accounts (Bank, Kasse)
                            │                             │
                            ├─< sepa_items ─▶ sepa_batches│ (C)
                            └─< reminders (D)             └─ bank_lines ─▶ bank_statements (D)

 finance_files (Belege, PDF, Bankdateien)     number_series     finance_log

 Buchhaltung (E), fiscal_years schon in A
 finance_categories ─▶ ledger_accounts
 fiscal_years ─< journal_entries ─< journal_lines ─▶ ledger_accounts
                    ├── entry_files ─▶ finance_files        └─▶ cost_centers
                    └── entry_source (Art, Kennung, Ereignis)
```

Alle Tabellen haben `club_id`, alle Verweise untereinander sind `(id, club_id)`. Migrationsnummern werden erst beim Bau vergeben.

### Gemeinsamer Kern (Teil A)

| Tabelle | Inhalt | Regeln |
|---|---|---|
| `finance_settings` | rechtlicher Name, Anschrift, Steuernummer, USt-IdNr., Beginn des Geschäftsjahrs und des Beitragsjahrs, Zahlungsziel, `hold_since` | eine Zeile je Verein; `hold_since` siehe F5 |
| `fiscal_years` | von, bis, „Unterlagen werden noch gebraucht“, Status | schon ab A, weil Fristen daran hängen; keine Überschneidung, höchstens 12 Monate, darf vom Kalenderjahr abweichen (Saison) |
| `finance_tax_status` | gültig ab, Kleinunternehmer ja/nein, Besteuerung nach vereinbarten oder vereinnahmten Entgelten, Voranmeldung | je Zeitraum, keine Überschneidung; gilt nie rückwirkend für ausgestellte Rechnungen |
| `finance_parties` | Nummer, Name, Anschrift, Mail, `entry_id?` | `ON DELETE SET NULL` zum Adressbuch; eigene Kopie, wird bei Änderung im Adressbuch nachgezogen, solange der Verweis besteht |
| `claims` | Richtung, Schuldner, Zahler, Text, Betrag, fällig am, Herkunft | Betrag unveränderlich; Status wird **berechnet**, nie gespeichert |
| `claim_adjustments` | Art (Storno, Korrektur, Erlass, Ausbuchung), Betrag mit Vorzeichen, Grund | nur anfügen |
| `claim_lines` | Betrag, Buchungsart, Sphäre, Steuersatz, Steuerbetrag | Summe = Betrag des Postens |
| `money_accounts` | Bank oder Kasse, Name, eigene IBAN | |
| `payments` | Konto, Datum, Betrag **mit Vorzeichen**, Text | nie geändert oder gelöscht; Rückgabe und Erstattung sind eigene Zahlungen mit Minus |
| `payment_allocations` | Zahlung, offener Posten, Betrag mit Vorzeichen, `reverses_id?` | nur anfügen; Zahlung und Posten werden beim Zuordnen gesperrt und geprüft |
| `finance_categories` | Buchungsart in Alltagssprache („Mitgliedsbeitrag“, „Eismiete“), Sphäre, Steuer | ab Teil E mit Konto verknüpft |
| `number_series` | Art, Jahr, nächste Nummer | Zeile wird in derselben Transaktion gesperrt |
| `finance_files` | Original, Typ, Größe, SHA-256, Beleg-Art | nie überschrieben; Ersatz ist eine neue Datei |
| `finance_log` | Zeit, Person (Kennung und Name), Vorgang, Gegenstand | Nachweis für die Aufbewahrungsdauer, Abschnitt 6 |

**Offener Betrag = Betrag + Korrekturen − Zuordnungen.** Daraus folgt alles Weitere ohne Sonderfälle:

- Lastschrift zurück: Zahlung mit Minus, Zuordnung mit Minus auf denselben Posten. Der Posten ist wieder offen, beide Vorgänge bleiben sichtbar.
- Falsch zugeordnet: Gegenzeile mit `reverses_id`, dann neu zuordnen.
- Zu viel bezahlt: Der nicht zugeordnete Rest ist Guthaben des Partners, wird beim nächsten Posten vorgeschlagen oder erstattet.
- Uneinbringlich: Ausbuchung mit Grund statt Storno, weil die Rechnung richtig war.

**Schuldner und Zahler** stehen getrennt am Posten. Mahnung und Verjährung richten sich nach dem Schuldner, Einzug und Ankündigung nach dem Zahler.

**Geld** steht als `bigint` in Cent, Steuersätze als Basispunkte. Nirgends Fließkomma. Teilzahlungen über mehrere Zeilen werden anteilig verteilt, der Rest geht nach dem Verfahren des größten Rests
auf eine Zeile, damit die Summe immer stimmt. Eine Funktion in `packages/shared`, von allen Teilen benutzt.

**Sphäre** steht schon ab Teil A an jeder Zeile: 1 ideeller Bereich, 2 Vermögensverwaltung, 3 Zweckbetrieb, 4 wirtschaftlicher Geschäftsbetrieb, 9 Sammelposten.
Ein Betrag lässt sich auf mehrere Zeilen mit verschiedenen Sphären aufteilen. Wer später die Buchhaltung einschaltet, muss alte Rechnungen nicht nachbearbeiten.

### Rechnungen (A)

`invoices`: Status `draft` oder `issued`, Art Rechnung oder Storno, Nummer, Datum, Leistungszeitraum, Absender und Empfänger als Kopie, Summen, Steuerhinweis, PDF. `invoice_lines`: Text, Menge, Einzelpreis, Steuersatz oder Befreiungsgrund, Buchungsart.
Ein Entwurf ist frei änderbar und hat keine Nummer. Beim Ausstellen entstehen in **einer** Transaktion Nummer, Kopien und offener Posten. Das PDF entsteht danach aus den eingefrorenen Daten, wird genau einmal gespeichert und bei einem Fehler nachgeholt. Danach nur noch Storno (eigene Nummer, Verweis auf das Original).

### Beiträge (B)

| Tabelle | Inhalt |
|---|---|
| `dues_rules` | Name, feste Kennung der Regelreihe (bleibt bei Preisänderung gleich), gilt für (Mitgliedsart, Alter von/bis am Stichtag, Abteilung), je Person oder je Familie, Betrag, Rhythmus, Regel bei Ein- und Austritt (voll, monatsgenau), gültig von/bis, Buchungsart |
| `dues_adjustments` | Mitglied, Prozent oder Betrag, von/bis |
| `dues_payers` | Mitglied, wer zahlt, von/bis |
| `dues_runs` | Zeitraum, Status Vorschau oder ausgelöst, Prüfsumme der Vorschau |
| `dues_items` | Lauf, Gegenstand (Mitglied **oder** Familie, als Kennung ohne Fremdschlüssel), Regelreihe, Zeitraum, Korrekturnummer, Betrag, Rechenweg als Text, offener Posten |

- Eindeutig je (Regelreihe, Gegenstand, Zeitraum, Korrekturnummer). Preisänderung oder Wechsel der Ansprechperson einer Familie führt nicht zu einem zweiten Beitrag.
- Ein zweiter Lauf berechnet Soll minus bereits Berechnetes. Neue Mitglieder ergeben einen Posten, Austritt oder nachträgliche Ermäßigung eine Korrektur am vorhandenen Posten; war er bezahlt, entsteht Guthaben.
- `dues_adjustments` hat bewusst **kein** Feld für den Grund. Soziale Lage oder Behinderung gehören nicht in die Finanzdaten.
- Wer zahlt, ist immer ausdrücklich eingetragen. Bei Minderjährigen schlägt die Oberfläche die Sorgeberechtigten vor, wählt aber nie selbst: Der Beitrag ist Schuld des Mitglieds, Eltern haften nur, wenn sie das zugesagt haben.
- Ein Beitrag ist keine Rechnung im Sinn des Umsatzsteuergesetzes. Das Schreiben heißt „Beitragsmitteilung“ und hat keine Rechnungsnummer.

### Lastschrift (C)

`sepa_mandates`: Partner, Referenz (eindeutig), unterschrieben am, Kontoinhaber, IBAN verschlüsselt, letzte vier Stellen, Suchwert (HMAC), einmalig oder wiederkehrend, zuletzt benutzt, widerrufen am.
`sepa_batches`: Einzugsdatum, Gläubiger-ID, Nachrichten-ID, Status, Datei verschlüsselt. `sepa_items`: Posten, Kopie von Mandatsreferenz und Unterschriftsdatum, Betrag, Status, Rückgabegrund, Gebühr; der Verweis auf das Mandat ist `SET NULL`.
Teilindex: **höchstens ein laufender Einzug je offenem Posten**. Neue IBAN heißt neue Zeile, die alte endet.
Solange ein Einzug läuft, lehnt der Server Storno, Korrektur und Handzahlung am Posten ab oder verlangt, ihn aus der Datei zu nehmen. Freigabe und Laden prüfen Posten und Mandat noch einmal; hat sich etwas geändert, muss die Datei neu erzeugt werden.

### Kontoauszug und Mahnung (D)

`bank_statements`: Konto, Prüfsumme der Datei (eindeutig), Zeitraum, Anfangs- und Endsaldo. `bank_lines`: Datum, Betrag, Zweck, Gegenkonto verschlüsselt mit Suchwert, Ende-zu-Ende-Kennung, Status.
`reminders`: Posten, Stufe, Datum, Gebühr, Zinsen, Schreiben.

### Buchhaltung (E)

| Tabelle | Inhalt | Regeln |
|---|---|---|
| `fiscal_years` (aus A) | dazu Gewinnermittlung, letzte Prüfsumme | bis Teil H nur Überschussrechnung wählbar |
| `ledger_accounts` | Nummer als Text, Name, Art, erlaubte Sphären, Steuerschlüssel, gültig von/bis | benutzte Konten werden nur stillgelegt |
| `cost_centers` | Team, Abteilung, Veranstaltung oder frei | |
| `journal_entries` | Geschäftsjahr, laufende Nummer, Beleg- und Buchungsdatum, abweichendes Steuerjahr, Text, Art, Status, gebucht von und am, Storno zu, Prüfsumme | siehe unten |
| `journal_lines` | Konto, Soll **oder** Haben, Sphäre, Kostenstelle, Steuerschlüssel | Erträge und Aufwendungen nur mit Sphäre |

**Festschreibung:** `draft` ist änderbar, `posted` nicht mehr. Beim Buchen wird die Zeile des Geschäftsjahrs gesperrt, dann Nummer und Prüfsumme vergeben (Inhalt + Prüfsumme der vorigen Buchung).
Die Datenbank erzwingt per Trigger: Soll = Haben, mindestens zwei Zeilen, Datum im offenen Zeitraum, kein Ändern gebuchter Zeilen, Löschen nur für ein ganzes Jahr, dessen Frist abgelaufen und dessen Schalter „noch gebraucht“ aus ist (der Trigger prüft das selbst, es gibt keinen Umgehungsschalter). Der Trigger schützt vor Fehlern im Code, nicht vor dem Betreiber
des Servers; dessen Eingriff wird durch die Prüfsummenkette **erkennbar**. Der Monatsabschluss druckt die letzte Prüfsumme auf das Protokoll, das der Verein getrennt ablegt.

**Kontenrahmen:** Im Repository liegt keine Kontenliste, solange das Nutzungsrecht offen ist. Der Verein importiert seine Liste (Nummer, Name, Art). Die Buchungsarten aus Teil A werden einmal mit Konten verknüpft,
danach arbeitet die Kassenführung nur noch mit Buchungsarten. Tests nutzen einen erfundenen Mini-Kontenrahmen.

### Zwei Formen im Vergleich

| | Alles entsteht aus dem Journal | **Offene Posten als Kern, Journal daneben (gewählt)** |
|---|---|---|
| Verein ohne Buchhaltung | muss trotzdem Konten pflegen | nutzt nur Posten und Zahlungen |
| Einnahmen-Überschuss | Sonderbehandlung, weil Forderungen nicht gebucht werden | passt: gebucht wird bei Zahlung |
| Gefahr | falsche Konten stoppen den Beitragseinzug | Posten und Journal laufen auseinander |
| Gegenmittel | | Abgleich in Teil F: Zahlungen = Bankkonto, nicht zugeordnete Zahlungen = Klärungskonto; ab H auch offene Posten = Saldo der Sammelkonten |

## 5. Vom Vorgang zur Buchung

Soll an Haben. „Steuer“ steht nur dort, wo die Zeile Umsatzsteuer hat und der Verein kein Kleinunternehmer ist.

```
 Ereignis                       Überschussrechnung (E)          Bilanz (H)
 ───────────────────────────────────────────────────────────────────────────────────────
 Zahlung eingegangen            Bank an Klärung                 Bank an Klärung
 Zuordnung zum Posten           Klärung an Ertrag + Steuer      Klärung an Forderung
 Zuordnung aufgehoben           Umkehrung der Zuordnung         Umkehrung der Zuordnung
 Lastschrift zurück (Zahlung)   Klärung an Bank                 Klärung an Bank
   dazu Zuordnung mit Minus     Ertrag + Steuer an Klärung      Forderung an Klärung
 Erstattung von Guthaben        Klärung an Bank                 Klärung an Bank
 Gebühr der Bank                Aufwand an Bank                 Aufwand an Bank
 Eingangsrechnung bezahlt       Aufwand + Vorsteuer an Bank     Verbindlichkeit an Bank
 Posten entsteht                keine Buchung                   Forderung an Ertrag + Steuer
 Storno oder Korrektur          keine Buchung                   Ertrag + Steuer an Forderung
 Ausbuchung                     keine Buchung                   Forderungsverlust + Steuer an Forderung
 Umsatzsteuer ans Finanzamt     Steuerzahlung an Bank           Steuerzahlung an Bank
```

- Jede Zahlung läuft über das Klärungskonto. Die Bank wird dadurch **genau einmal** gebucht, egal wie oft oder in wie vielen Schritten zugeordnet wird. Sind Zahlung und Zuordnung gleichzeitig da, fasst der Vorschlag beide Zeilen zu einer Buchung „Bank an Ertrag“ zusammen.
- Jedes **Ereignis** erzeugt höchstens einen Vorschlag: eindeutiger Index auf `entry_source` (Art, Kennung, Ereignis). Quellen sind Zahlung, Zuordnung, Posten, Korrektur und Handbuchung.
- Das Programm legt **Vorschläge** an (`draft`), ein Mensch bucht sie einzeln oder gesammelt. Ein Monat lässt sich erst abschließen, wenn kein Vorschlag offen ist.
- **Umsatzsteuer:** Wann sie entsteht, hängt an der Besteuerungsart, nicht an der Gewinnermittlung. Die Auswertung rechnet deshalb bei vereinbarten Entgelten aus den Posten, bei vereinnahmten aus den Zuordnungen. Vorsteuer trägt der Mensch je Zeile mit abziehbarem Anteil ein; im ideellen Bereich ist sie 0.
- **Jahreswechsel bei der Überschussrechnung:** Regelmäßig wiederkehrende Zahlungen kurz vor oder nach dem Jahresende können zum anderen Jahr gehören (§ 11 EStG). Die Prüfliste zeigt solche Zahlungen, das Feld „abweichendes Steuerjahr“ hält die Entscheidung fest.
- Fehlt die Verknüpfung Buchungsart zu Konto, entsteht der Vorschlag trotzdem mit dem Vermerk „Konto fehlt“. Der Beitragseinzug bleibt nie wegen der Buchhaltung stehen.
- Die Gewinnermittlung lässt sich nur zum Beginn eines Geschäftsjahrs wechseln.
- Einschalten mitten im Betrieb: Der Verein nennt den Starttag und trägt Eröffnungssalden ein. Vorgänge davor erzeugen keine Vorschläge, offene Posten werden übernommen.

```
 Offener Posten (Status berechnet)

   offen ──Teilzahlung──▶ teilweise ──Rest──▶ bezahlt ──Rückgabe──▶ offen
     │                        │
     ├── Storno ──▶ storniert └── Storno: Bezahltes wird Guthaben
     └── Ausbuchung ──▶ ausgebucht
```

## 6. Aufbewahren, löschen, Auskunft

| Daten | Frist | Grund |
|---|---|---|
| Journal, Konten, Abschlüsse, Verfahrensbeschreibung, `finance_log` | 10 Jahre | § 147 AO: Bücher und Abschlüsse |
| Rechnungen, Belege, Zahlungen, Kontoauszüge, Lastschriftdateien | 8 Jahre | Buchungsbelege |
| Mahnungen und Schriftverkehr | 6 Jahre | empfangene und abgesandte Briefe |
| Mandat mit IBAN | 14 Monate, **nachdem es beendet ist** und der letzte Einzug zurückliegt. Beendet: widerrufen, ersetzt, Mitgliedschaft und offene Posten zu Ende, oder 36 Monate ungenutzt | Rückgabe bis 13 Monate möglich; ein gültiges Mandat bleibt |
| Entwürfe, nicht ausgelöste Vorschauen | 90 Tage ohne Änderung | kein Zweck mehr |

- Die Frist beginnt mit dem **Ende des Kalenderjahrs**, in dem der Beleg entstand oder der Abschluss aufgestellt wurde. Sie endet nicht, solange die Steuerfestsetzung offen ist: Schalter „Unterlagen werden noch gebraucht“ je Geschäftsjahr.
- Gelöscht wird je Art und Geschäftsjahr. Nach 8 Jahren verschwindet der Beleg, an der Buchung bleiben Art, Datum und Prüfsumme der Datei stehen; nach 10 Jahren folgt das Journal des ganzen Jahres. Die Geschäftsjahre gibt es deshalb schon ab Teil A, auch ohne Buchhaltung. Jedes Jahr hat seine eigene Prüfsummenkette mit gespeichertem Anfangswert, deshalb bricht das Löschen alter Jahre die neueren nicht.
- **Person löschen:** Das Konto und der Adresseintrag verschwinden nach den bestehenden Regeln. `finance_parties` bleibt bis zum letzten Beleg, ist aber gesperrt: nicht mehr in Suche und Auswahl, nur über den Beleg sichtbar (Art. 17 Abs. 3 Buchst. b, Art. 18 DSGVO). Der letzte gelöschte Beleg löscht den Partner mit.
- **Auskunft:** enthält eigene Posten, Zahlungen, Mandate und Rechnungen. Was Eltern zum Kind laden, nennt **nie** den anderen Elternteil als Zahler, dessen Anschrift oder Bankverbindung (`forParent`, wie im Adressbuch).
- **Verein löschen:** Es gibt heute keine Funktion dafür. Verweise auf `clubs` stehen hier auf `RESTRICT`, damit eine spätere Löschung nicht still die Buchhaltung mitnimmt.
- Ausschalten eines Moduls löscht nichts, und die Fristen laufen weiter.
- Die nächtlichen Sicherungen (höchstens 3 Monate) ersetzen die Aufbewahrung nicht. Der Jahresexport aus Teil F gehört in die Ablage des Vereins; docs/Betrieb.md bekommt dazu einen Abschnitt.

## 7. Rechte und Sicherheit

| Recht | darf |
|---|---|
| `finance:view` | Posten, Rechnungen, Zahlungen, Auswertungen sehen; IBAN nur verkürzt |
| `finance:manage` | Rechnungen, Beitragsregeln, Beitragsläufe, Zahlungen, Mahnungen |
| `finance:bank` | Mandate und Bankverbindungen ändern, Lastschriftdatei erzeugen und laden |
| `accounting:view` | Journal, Konten, Belege, Abschluss lesen; zeitlich befristbar für die Kassenprüfung |
| `accounting:post` | buchen und stornieren |
| `accounting:close` | Zeiträume und Jahre abschließen, Kontenrahmen ändern |

- Alle Rechte sind vereinsweit, an Gruppen vergebbar (Kassenwart, Geschäftsstelle, Kassenprüfung) und verlangen den zweiten Faktor. Trainerstab und Eltern bekommen nichts davon.
- **Vier Augen** für Lastschriftdateien: einschaltbar, Standard aus (viele Vereine haben nur eine Person). Ist es an, darf die erstellende Person nicht freigeben; die Prüfung liegt im Server.
- Änderung der **eigenen** Vereins-IBAN oder Gläubiger-ID: Mitteilung an alle Admins und an alle mit `finance:bank`, weil genau hier ein Angreifer ansetzt.
- OpenHockey hat keinen Bankzugang. Dateien lädt der Verein selbst im Online-Banking hoch. Keine Zugangsdaten der Bank, kein Halten fremder Gelder.
- **Eigener Schlüssel für Finanzdaten** (`FINANCE_KEYS`, mit Versionsnummer), Pflicht vor dem Einschalten von `direct_debit` und `bank_import`. Ein Befehl verschlüsselt auf einen neuen Schlüssel um. So bleibt ein Wechsel über die acht Jahre möglich, den `APP_SECRET` heute nicht erlaubt. Der Verein bewahrt den Schlüssel getrennt von den Sicherungen auf.
- IBAN-Suchwert: HMAC-SHA-256 mit einem daraus abgeleiteten Schlüssel. Ein einfacher Hash wäre bei IBANs durch Ausprobieren umkehrbar.
- Dateien: nur PDF, JPG, PNG, XML, CSV; Typ am Inhalt geprüft; höchstens 10 MB; Auslieferung mit `Content-Disposition: attachment` und `nosniff`. XML mit `DOCTYPE` wird abgelehnt, Entitäten werden nie aufgelöst.
- CSV-Export: Zellen, die mit `=`, `+`, `-`, `@` beginnen, werden wie im bestehenden Export entschärft; der Export für die Prüfung schreibt Beträge als Zahlen.
- Logs und Mails enthalten nie eine vollständige IBAN.

## 8. Abläufe

**Beitragslauf:** Zeitraum wählen → Vorschau mit Rechenweg je Mitglied und Liste der Auffälligkeiten (keine Regel, mehrere Regeln, kein Zahler, keine Anschrift) → auslösen.
Die Vorschau trägt eine Prüfsumme ihrer Eingaben. Hat sich seither etwas geändert, wird nicht ausgelöst, sondern die neue Vorschau mit den Unterschieden gezeigt.

**Lastschrift:**

```
 fällige Posten ─▶ Mandat gültig? ─nein─▶ Liste „kein Einzug möglich“
        │ ja
        ▼
 Ankündigung (Frist, Standard 14 Tage) ─▶ Datei erzeugen ─▶ [Freigabe] ─▶ laden ─▶ „bei der Bank eingereicht“
                                               │                                        │
                                          verworfen (Posten wieder frei)     Kontoauszug: eingegangen │ Rückgabe
                                                                                                      ▼
                                                                         Posten offen, Mandat prüfen, kein zweiter Einzug von selbst
```

- Zahlungseingang wird erst mit dem Kontoauszug oder von Hand gebucht, nie durch das Erzeugen der Datei. Schon in Teil C gibt es dafür **einen** Schritt für den ganzen Lauf: „Gutschrift eingegangen am …, außer diesen Rückgaben“.
- Fälligkeit, Betrag, Gläubiger-ID und Mandatsreferenz stehen als Ankündigung in der Beitragsmitteilung oder Rechnung.
- Einmal geladene Dateien lassen sich nicht still verwerfen: Die Oberfläche verlangt die Bestätigung „nicht bei der Bank eingereicht“, und das steht im `finance_log`.
- Nach einer Rückgabe ist das Mandat für neue Läufe angehalten, bis jemand entscheidet.

**Kontoauszug zuordnen**, in dieser Reihenfolge: Ende-zu-Ende-Kennung; Rechnungsnummer im Zweck und Betrag gleich; bekannte IBAN und Betrag gleich. Nur der erste Fall wird ohne Rückfrage zugeordnet, die anderen sind Vorschläge.
Sammelgutschrift einer Lastschrift: eine Bankzeile, viele Posten, Summe minus Rückgaben muss aufgehen.

**Mahnung:** Erinnerung, dann Mahnung. Gebühr ist auf 0 voreingestellt und verlangt den Hinweis auf die Grundlage in Satzung oder Beitragsordnung. Nichts geht automatisch hinaus; das Programm schlägt vor, ein Mensch verschickt.
Anzeige, wenn ein Posten zum Jahresende verjährt (drei Jahre, §§ 195, 199 BGB).

**Kasse:** Ein Konto der Art Kasse führt ein Kassenbuch: Einnahmen und Ausgaben je Tag, Bestand nie unter null, Zählprotokoll mit Differenz. Kein Verkauf an der Theke: Das wäre ein elektronisches Kassensystem mit Pflicht zur technischen Sicherheitseinrichtung.

**Jahresabschluss (F):** Prüfliste (offene Vorschläge, Klärungskonto, Sammelposten 9, Abgleich Posten und Bank) → Überschussrechnung je Sphäre mit Vermögensübersicht (ab H auch Bilanz) → Abschluss → Salden ins neue Jahr.
Ein abgeschlossenes Jahr wird nicht wieder geöffnet; Korrekturen stehen im Folgejahr. Bis zum Abschluss lässt sich ein gesperrter Monat mit Begründung öffnen.
Anzeige der Einnahmen in Sphäre 4 gegen die Freigrenze. Beträge solcher Grenzen stehen mit Gültigkeit in einer Tabelle, nicht im Code verstreut.

**Export für die Prüfung:** je Geschäftsjahr ein ZIP mit CSV-Dateien, maschinenlesbarer Beschreibung (`index.xml` nach dem Beschreibungsstandard der Finanzverwaltung), Belegen im Original und Prüfsummenliste. Dazu Lesezugang für Prüfende über `accounting:view`.

## 9. Endpunkte und Seiten

| Teil | Seiten unter `/verwaltung/finanzen` | Endpunkte |
|---|---|---|
| A | Übersicht (offen, überfällig), Rechnungen, Partner, Einstellungen | `/finance/claims`, `/payments`, `/parties`, `/settings`, `/invoices`, `/invoices/:id/issue`, `/cancel`, `/pdf` |
| B | Beitragsregeln, Beitragsläufe | `/dues/rules`, `/dues/runs`, `/dues/runs/:id/post` |
| C | Mandate, Einzüge | `/sepa/mandates`, `/sepa/batches`, `/:id/file`, `/:id/release`, `/sepa/items/:id/return` |
| D | Kontoauszüge, Mahnungen | `/bank/statements`, `/bank/lines/:id/match`, `/reminders` |
| E | Buchen, Journal, Konten, Kassenbuch | `/accounting/entries`, `/post`, `/reverse`, `/accounts/import`, `/cash` |
| F | Auswertungen, Abschluss, Kassenprüfung | `/accounting/reports/*`, `/years/:id/close`, `/years/:id/export` |

Auslösende Endpunkte (ausstellen, Lauf auslösen, Datei erzeugen, buchen) nehmen einen `Idempotency-Key`: Doppelklick oder Wiederholung nach Zeitüberschreitung liefert das erste Ergebnis.
Listen sind seitenweise. Die Oberfläche bekommt vor Teil A einen eigenen Entwurf (`/plan-design-review`).

## 10. Rechtliche Vorgaben und ihre Umsetzung

| Vorgabe | Umsetzung | Teil |
|---|---|---|
| Beitrag braucht Grundlage in der Satzung (§ 58 Nr. 2 BGB) | Hinweis an den Beitragsregeln; Feld „Beschluss vom“ | B |
| Verzug: bei kalendermäßig bestimmter Fälligkeit ohne Mahnung (§ 286 Abs. 2 BGB) | Fälligkeit ist Pflichtfeld | A, D |
| Pflichtangaben der Rechnung (§ 14 UStG), vereinfacht bis 250 € (§ 33 UStDV) | Ausstellen nur, wenn vollständig; Meldung nennt, was fehlt | A |
| Kleinunternehmer (§ 19 UStG) | Hinweis statt Steuer; Stand zum Ausstellungstag | A |
| E-Rechnung: Empfang seit 2025; Ausstellen zwischen inländischen Unternehmen ab 2027 bei mehr als 800.000 € Vorjahresumsatz, ab 2028 für alle; Ausnahmen u. a. Kleinunternehmer, bis 250 €, bestimmte steuerfreie Umsätze; Beiträge und Spenden nicht betroffen | Original-XML ist ab Teil A als Beleg ablegbar; Ausstellen in G; bis dahin Warnung in den Einstellungen bei mehr als 800.000 € | A, G |
| Ordnungsmäßige Buchführung (GoBD), gilt auch bei Überschussrechnung | Festschreibung, Storno statt Änderung, Belegverweis, Prüfsummen; Hinweis, wenn eine unbare Buchung älter als 10 Tage oder eine Barbuchung nicht vom selben Tag ist | E |
| Verfahrensdokumentation | Vorlage `docs/finanzen/Verfahrensbeschreibung.md`, vom Verein zu ergänzen | E |
| Datenzugriff der Finanzverwaltung | Lesezugang und Export | F |
| SEPA: Gläubiger-ID, Mandat, Ankündigung 14 Tage oder kürzer nach Vereinbarung, Einreichung mindestens einen Bankarbeitstag vorher | Prüfung vor dem Erzeugen, Kalender der Bankarbeitstage | C |
| Seit November 2026 neues Lastschriftformat `pain.008.001.08` | nur dieses Format; Adressen nur strukturiert | C |
| DSGVO | Vertrag und gesetzliche Pflicht als Grundlage (Art. 6 Abs. 1 Buchst. b, c); Ergänzung von Verzeichnis, Löschkonzept und technischen Maßnahmen in `docs/datenschutz/` | je Teil |

Quellen (abgerufen 31.12.2026 und 01.01.2027): [Aufbewahrungsfristen, IHK](https://www.ihk.de/meo/recht-und-steuern/handelsrecht/aufbewahrungsfristen-2096270),
[Kassenführung, IHK](https://www.ihk.de/stuttgart/fuer-unternehmen/recht-und-steuern/steuerrecht/verfahrensrecht/anforderungen-an-die-kassenfuehrung-3603196),
[Zahlungsverzug im Verein](https://www.haufe.de/id/beitrag/mitgliederbeitraege-rechtsgrundlagen-und-satzungsregelungen-311-satzungsregelung-bei-zahlungsverzug-HI840680.html),
[Grenzen 2026, Landessportbund](https://www.sport-fuer-sachsen.de/files/user_upload/03_Dokumentenarchiv_LSB/Sport_und_Recht/Neuerungen_2026_02.pdf),
[Formatwechsel November 2026](https://www.hypovereinsbank.de/content/dam/hypovereinsbank/unternehmen/pdf/Downloadcenter/Ueberblick_Formatsaenderungen_im_November_2026_DE.pdf),
[Datenüberlassung](https://www.deubner-steuern.de/fileadmin/media/Steuern/downloads/files/GoBD-Ergaenzende-Informationen.pdf).
Paragrafen ohne verlinkte Quelle sind vor dem jeweiligen Teil am Gesetzestext zu prüfen.

## 11. Bibliotheken

| Zweck | Bibliothek | Lizenz | Teil | Hinweis |
|---|---|---|---|---|
| PDF | `pdfmake` | MIT | A | eingebettete Schrift aus dem Designsystem |
| IBAN prüfen | `ibantools` | MIT oder MPL-2.0 | A | |
| Lastschriftdatei | `sepa` | MPL-2.0 | C | kann `pain.008.001.08`; wandelt Umlaute nicht um und nimmt Kommazahlen: Umwandlung an genau einer Stelle, Datei wird vor dem Speichern gegen Anzahl und Summe geprüft |
| XML lesen | `fast-xml-parser` | MIT | D | Beträge als Text lesen; eine fertige camt-Bibliothek braucht ein natives Modul und entfällt |
| QR-Code für Überweisung | `uqr` (vorhanden) | MIT | A | |
| E-Rechnung | `@e-invoice-eu/core` | WTFPL | G | freie Lizenz, laut FSF mit der GPL verträglich; vor G Alternativen und Pflege erneut prüfen |

Rechnen mit Cent braucht keine Bibliothek.

## 12. Funde des Reviews

Alle Funde sind im Plan eingearbeitet.

| Nr. | Stufe | Fund | Behebung |
|---|---|---|---|
| F1 | P1 | Ein Verweis auf das Adressbuch blockiert dessen Löschregel oder zerstört den Beleg | eigene `finance_parties`, Kopie im Beleg, `SET NULL` |
| F2 | P1 | `SET NULL` auf einer gebuchten Zeile ist eine Änderung: Der Trigger würde das **Löschen eines Kontos** verhindern | gebuchte Zeilen haben keinen Fremdschlüssel auf `users` oder Adressbuch, nur Kennung und Name |
| F3 | P1 | Zwei gleichzeitige Läufe oder ein Doppelklick ziehen doppelt ein | Teilindex je Posten, eindeutiger Beitrag je Zeitraum, `Idempotency-Key` |
| F4 | P1 | `audit_log` löscht nach 365 Tagen, der Nachweis muss 10 Jahre halten | eigenes `finance_log` mit eigener Frist, zusätzlich zu `writeWithAudit` |
| F5 | P1 | Nach dem Einspielen einer alten Sicherung fehlen Rechnungsnummern und Einzüge: Nummern würden doppelt vergeben, **Beiträge doppelt eingezogen** | `restore.sh` rettet wie bei den Löschungen vorher Nummernstände, Läufe und Einzüge aus der alten Datenbank (eigene Datei, ohne Namen und IBAN). Alles, was Geld oder Nummern erzeugt, auch Beitragsläufe, ist über `hold_since` gesperrt, bis der Verein bestätigt; war die alte Datenbank nicht lesbar, trägt er die Stände selbst ein. In der Sperre lassen sich verlorene Rechnungen mit ihrer alten Nummer nacherfassen |
| F6 | P1 | Erzeugte Datei als „bezahlt“ zu werten, verdeckt Rückgaben | bezahlt erst mit Kontoauszug oder von Hand |
| F7 | P1 | Auskunft über das Kind verrät Bankverbindung oder Anschrift des anderen Elternteils | `forParent` lässt den Zahler weg, eigener Test |
| F8 | P2 | Teilzahlung auf gemischte Sphären erzeugt Centdifferenzen | eine Verteilfunktion, größter Rest |
| F9 | P2 | Buchhaltung mit fehlendem Konto hält den Beitragseinzug auf | Vorschlag mit Vermerk statt Fehler |
| F10 | P2 | Änderung am Mitglied zwischen Vorschau und Auslösen | Prüfsumme der Eingaben |
| F11 | P2 | Nummernvergabe über eine Sequenz hinterlässt Lücken bei Abbruch | gesperrte Zeile in derselben Transaktion; PDF entsteht danach aus den eingefrorenen Daten |
| F12 | P2 | Mail an Personen ohne Konto ist nicht möglich | Teil A liefert PDF zum Laden und Sammel-PDF für die Post; Versand nutzt den Weg aus M27 Teil D, sobald er da ist |
| F13 | P2 | Zugeordnete Zahlung und Journal laufen auseinander | Abgleich als Pflichtpunkt im Abschluss |
| F14 | P2 | Belege in der Datenbank lassen die Sicherungen wachsen | bewusst so: Nur dann passen Beleg und Buchung nach dem Einspielen sicher zusammen. Grenze 10 MB je Datei. Bei 500 Belegen je Jahr zu 300 KB sind das nach 8 Jahren etwa 1,2 GB, in rund 15 Sicherungsständen etwa 18 GB `[estimated]`. Die Übersicht zeigt die Größe und warnt ab 2 GB; darüber kommt eine Ablage außerhalb der Datenbank mit eigener Sicherung |
| F15 | P2 | Beitragslauf mit einzelnen Abfragen je Mitglied | Mitglieder, Regeln, Zahler je einmal laden, rechnen in einer reinen Funktion, gesammelt schreiben |
| F16 | P1 | Lastschriftdateien müssen 8 Jahre lesbar bleiben, `APP_SECRET` lässt sich aber nicht wechseln | eigener, wechselbarer Schlüssel vor Teil C |

**Aus der unabhängigen Zweitprüfung** (anderer Claude, nur lesend; F5, F11, F14 und F16 wurden dadurch verschärft):

| Nr. | Stufe | Fund | Behebung |
|---|---|---|---|
| Z1 | P0 | Ein Vorschlag je Vorgang reicht nicht: Spätere Zuordnung hätte die Bank zweimal belastet | Index je Ereignis, Zahlung immer über Klärung |
| Z2 | P0 | Nach einer Rückgabe wäre der Posten bezahlt geblieben; Guthaben, Erstattung und Ausbuchung fehlten | Zuordnungen nur anfügen, mit Vorzeichen; `claim_adjustments` |
| Z3 | P1 | Löschregel hätte gültige Mandate bei Jahresbeitrag entfernt | Frist erst ab Ende des Mandats, Kopie am Einzug |
| Z4 | P1 | Löschen nach Geschäftsjahr, aber ohne Buchhaltung gab es keine; 8 und 10 Jahre widersprachen sich | `fiscal_years` in A, Frist je Art, Platzhalter für den Beleg |
| Z5 | P1 | Umsatzsteuer fehlte in den Buchungen | Zeilen in Abschnitt 5, Besteuerungsart je Zeitraum |
| Z6 | P1 | Preisänderung oder Familienwechsel führte zu doppeltem Beitrag | feste Regelreihe, Gegenstand Mitglied oder Familie, Korrektur als Differenz |
| Z7 | P1 | Ankündigung und Verbuchung von Hand machten C in der Praxis unbrauchbar | Ankündigung in der Mitteilung, Sammeleingang, Abhängigkeit von M27 D benannt |
| Z8 | P1 | Zwei Gewinnermittlungen zugleich verdoppeln Regeln, Abschluss und Tests | Überschussrechnung zuerst, Bilanz als Teil H; fachliche Prüfung vor E |
| Z9 | P2 | Posten ändert sich zwischen Datei und Einreichung | Sperre und erneute Prüfung |
| Z10 | P2 | Schuldner und Zahler waren eins | getrennte Felder |
| Z11 | P2 | Zahlungen um den Jahreswechsel | Prüfliste und abweichendes Steuerjahr |

## 13. Tests

Kein Test besteht bisher, alle Zeilen sind Lücken, die der jeweilige Teil schließt. Testort: API-Tests gegen Postgres, reine Funktionen in `packages/shared`, E2E mit Playwright.

```
 CODE                                                            ABLÄUFE
 [A] ausstellen                                                  [A] Rechnung schreiben bis PDF          [→E2E]
  ├ 20 gleichzeitig: 20 Nummern ohne Lücke, ohne Doppelte         ├ Doppelklick auf „Ausstellen“
  ├ Abbruch nach der Nummer: Nummer wird wieder vergeben          └ Pflichtangabe fehlt: Meldung nennt sie
  ├ danach unveränderlich, Storno einmalig
  └ Kopie bleibt nach Löschen des Adresseintrags
 [A] verteilen: Summe bleibt gleich (Zufallswerte)
 [A] offener Betrag: Teilzahlung, Rückgabe, Guthaben, Erstattung, Ausbuchung, Zuordnung aufheben
  └ zwei Zuordnungen gleichzeitig: nie mehr als Zahlung und Posten
 [A] Fristen: 8/10 Jahre ab Jahresende, Schalter hält auf
 [B] Beitragsrechnung                                            [B] Beitragslauf mit Vorschau           [→E2E]
  ├ Alter am Stichtag, Ein-/Austritt, Familie, Ermäßigung         └ Änderung nach der Vorschau
  ├ zweiter Lauf: nur neue Mitglieder; nach Preisänderung nichts doppelt
  └ Austritt, späte Ermäßigung, neue Ansprechperson der Familie: Korrektur
 [C] Mandat: widerrufen, 36 Monate, fremder Verein               [C] Einzug bis Rückgabe                 [→E2E]
  ├ Jahresbeitrag 14 Monate alt: gültiges Mandat bleibt
  ├ Storno oder Widerruf zwischen Datei und Laden: abgelehnt
  ├ Umschlüsseln: alte Datei lesbar, Suchwert passt
  ├ zwei Läufe gleichzeitig: ein Einzug je Posten                 └ Vier Augen: gleiche Person abgelehnt
  ├ Datei: Schema, Anzahl, Summe, Umlaute, Bankarbeitstag
  └ IBAN nie im Log, in der Mail oder in `finance:view`
 [D] gleicher Auszug zweimal; DOCTYPE; Saldo passt nicht         [D] Auszug laden, Vorschlag annehmen
 [E] Trigger: Soll ≠ Haben, ändern, löschen, falscher Zeitraum   [E] Beleg erfassen, buchen, stornieren  [→E2E]
  ├ Konto der buchenden Person löschen gelingt (F2)
  ├ Prüfsummenkette erkennt eine Änderung an der Datenbank
  ├ Löschen vor Fristende scheitert, danach gelingt es
  └ jede Zeile aus Abschnitt 5; Zahlung zuerst, Zuordnung später in zwei Schritten: Bank einmal
 [E] Umsatzsteuer: beide Besteuerungsarten, Kleinunternehmer, geteilte Sphären
 [F] Abgleich, Jahreswechsel, Export wieder einlesbar            [F] Jahr abschließen                    [→E2E]
 [ALLE] Rechte je Endpunkt, Modul aus → 404, Auskunft ohne anderen Elternteil
 [ALLE] Wiederherstellung sperrt, bis bestätigt (F5)
```

**CRITICAL, bestehendes Verhalten:** `runAddressRetention`, Konto löschen, Auskunft und `restore.sh` müssen mit Finanzdaten weiter funktionieren. Je ein Test erweitert die vorhandenen Suiten.

Vor Teil C zusätzlich von Hand: Datei bei einer echten Bank im Prüfmodus hochladen. Kein automatischer Test ersetzt das.

## 14. Fehlerfälle

| Was geht schief | Test | Behandlung | Was sieht die Person |
|---|---|---|---|
| Server bricht beim Ausstellen ab | ja | Transaktion, Schlüssel | Entwurf ist noch da |
| Datei geladen, Verein vergisst das Einreichen | nein | Einzug bleibt „offen seit“, Hinweis ab Einzugsdatum | Hinweis in der Übersicht |
| Bank lehnt ganze Datei ab | ja | Lauf verwerfen mit Bestätigung | Posten wieder einziehbar |
| Alte Sicherung eingespielt | ja | Sperre F5 | erklärt, was zu bestätigen ist |
| Kontoauszug mit Lücke | ja | Anfangssaldo ≠ letzter Endsaldo | Warnung mit Zeitraum |
| Kontenrahmen ändert sich zum Jahreswechsel | ja | gültig von/bis je Konto | Zuordnungsliste alt zu neu |
| Zahlung falsch zugeordnet | ja | Gegenzeile, neu zuordnen | beide Schritte im Verlauf |
| Ein Teil des Laufs kommt zurück | ja | Ausnahme im Sammeleingang oder über den Auszug | Posten wieder offen |
| Zu viel oder doppelt überwiesen | ja | Guthaben | Vorschlag: verrechnen oder erstatten |
| Austritt nach dem Beitragslauf | ja | Korrektur beim nächsten Lauf | Rechenweg |
| Kassenführung wechselt | ja | Rechte über Gruppe, Name bleibt am Beleg | nichts |

Keine stille Lücke ohne Test und ohne Behandlung: **0 kritische Lücken** unter den hier aufgeführten Fällen. Die zweite Zeile hat keinen Test, weil sie ein Versäumnis außerhalb der Software ist.

**Vor dem ersten echten Einsatz** : Steuerberatung prüft Ablauf und Musterabschluss im Programm (die Buchungstabelle schon vor Teil E); Probe mit der Hausbank; Datenschutzunterlagen ergänzen.

## 15. Nicht im Umfang

- **Spenden mit Bescheinigung:** eigenes Modul, nutzt später Zahlungen und Partner. Eine Spende ist bis dahin eine normale Buchung ohne Bescheinigung.
- **Bankzugang aus OpenHockey** (Abruf oder Einreichen): Zugangsdaten und Haftung, Dateiweg genügt.
- **Überweisungen erzeugen, Online-Bezahlen, Kartenzahlung:** andere Regeln und Anbieter.
- **Thekenkasse:** technische Sicherheitseinrichtung nötig.
- **Steuererklärung und Voranmeldung versenden:** nur Auswertung der Zahlen.
- **Lohn, Übungsleiterpauschale, Anlagenverzeichnis, Mittelverwendungsrechnung:** später; Abschreibungen werden bis dahin von Hand gebucht.
- **Export in Formate einzelner Steuerprogramme:** zuerst der neutrale Export.
- **Eigene Posten im Mitgliederbereich:** nach M27 Teil C.

## 16. Entscheidungen

Technisch festgelegt, von Nico jederzeit änderbar:

| Nr. | Entscheidung | Warum |
|---|---|---|
| E1 | Offene Posten sind der Kern, das Journal liest mit | jeder Teil bleibt einzeln nutzbar |
| E2 | Automatische Buchungen sind Vorschläge | Ehrenamtliche behalten die Kontrolle |
| E3 | Belege liegen in der Datenbank | Sicherung und Buchung passen zusammen |
| E4 | Doppelte Buchführung mit Überschussrechnung zuerst, Bilanz als Teil H danach | halbiert Regeln und Tests am Anfang; das Modell ist für die Bilanz vorbereitet. **Nico gefragt**, bis zur Antwort gilt diese Empfehlung |
| E5 | Lastschrift als Datei, ohne Bankzugang | kleinstes Risiko |
| E6 | Vier Augen einschaltbar, Standard aus | viele Vereine haben eine Kassenperson |
| E7 | SKR 42 nur per Import | Nutzungsrecht offen |

## 17. Aufgaben und Stränge

| Aufgabe | Priorität | Hängt ab von | Fertig, wenn |
|---|---|---|---|
| T0 Oberfläche entwerfen (`/plan-design-review`) | P1 | – | Seiten aus Abschnitt 9 skizziert |
| T1 Teil A | P1 | T0 | Rechnung ausgestellt, bezahlt, storniert; Fristen und F1, F4, F5, F11, Z2 getestet |
| T2 Teil B | P1 | T1 | Lauf über 500 Mitglieder, zweiter Lauf leer |
| T3 Teil C | P1 | T1 | Datei besteht Schema; Probe bei der Bank |
| T4 Teil D | P2 | T1, für Rückgaben T3 | Auszug ordnet Einzug und Überweisung zu |
| T5a Fachprüfung der Buchungstabelle und eines Musterjahrs | P1 | – | schriftliche Rückmeldung einer Steuerberatung eingearbeitet |
| T5 Teil E | P1 | T1, T5a | Abschnitt 5 (Überschussrechnung), F2, Z1, Z5 |
| T6 Teil F | P1 | T5 | Musterjahr abgeschlossen und exportiert |
| T7 Teil G | P2, bis Ende 2027 | T1 | Datei besteht die amtliche Prüfregel |
| T8 Teil H | P2 | T6 | Musterjahr als Bilanz |

```
 Strang 1:  A ─▶ B
            A ─▶ C ─▶ D
 Strang 2:  A ─▶ E ─▶ F ─▶ H
 Strang 3:  A ─▶ G
```

Die Stränge treffen sich nur in `schema.ts`, `modules.ts`, `permissions.ts` und den Sprachdateien. Migrationsnummern erst kurz vor dem Merge vergeben.

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | — | — |
| Outside Review | `codex` (nicht installiert) | Independent 2nd opinion | 0 | unavailable | Ersatz: nativer Claude-Subagent, 16 Funde, alle eingearbeitet |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | ISSUES OPEN | 16 issues, 0 critical gaps; alle im Plan eingearbeitet |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | — | vor Teil A (T0) |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | — | — |

- **OUTSIDE COVERAGE:** codex, plan-review, unavailable (nicht installiert). Der native Ersatz zählt nicht als fremde Zweitmeinung.
- **VERDICT:** Plan geprüft, 16 Funde und 16 Hinweise der Zweitprüfung sind als Arbeit in den Teilen A bis H verankert; eng review required bleibt je Teil beim Bau.

**UNRESOLVED DECISIONS:**
- E4: Überschussrechnung zuerst und Bilanz als Teil H (Empfehlung), oder beides von Anfang an
