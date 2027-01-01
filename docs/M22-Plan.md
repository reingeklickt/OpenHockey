# M22 Partner des Vereins

Stand: 21.12.2026, Plan aus `/plan-eng-review`. Baut auf M10 (Hallen), M11 (Gruppen, Funktionen, Rechte) und M14 (Abteilungen) auf.
Alle heutigen Funktionen bleiben erhalten; bestehende Gruppen, Hallen und Rechte wirken unverändert weiter.

## 1. Auftrag

Nico (21.12.): „Benötigen wir eine Partnerverwaltung und/oder eine Gruppenverwaltung, um alles professioneller und variabler zu halten?“

- **Gruppenverwaltung** gibt es seit M11 (Gruppen mit Funktionen, Amtszeiten, Rechtebündeln, Sichtbarkeit, Vorlagen) und seit M14
  auch für Abteilungen. Sie bleibt das einzige Werkzeug für **Rechte**. Neu ist nur, dass eine Gruppe zu einem Partner gehören kann.
- **Partnerverwaltung** fehlt. Externe Stellen stehen heute nirgends: die Physiopraxis nur als Gruppe „Physiotherapie“, der
  Hallenbetreiber nur als Freitext in der Adresse einer Halle, Absprachen gar nicht. Die Rechtsprüfung vom 21.12.
  (Projektdateien `openhockey/rechtspruefung/Jura-Pruefung-Video-Gesundheit-2026-12-21.md`, 4.2 und 7.1) verlangt aber genau solche
  Absprachen: Verein–Praxis (Zweck, nur nötige Angaben, Zugang nur über die Gruppe) und das Nutzungsrecht an Aufnahmen aus der Halle.

Ziel: Ein Verein hält seine externen Partner an einer Stelle, mit Ansprechpersonen und Absprachen, und verknüpft sie mit dem, was es
schon gibt (Gruppe mit Rechten, Halle). Grundsätze aus dem Projekt: Bereich später ohne Verlust ausbaubar (Nico 16.12.), Werte
variabel statt fest verdrahtet (Nico 16.12.), kürzeste Löschfrist ohne gesetzliche Pflicht (Nico 15.12.), keine fremden Produktnamen.

## 2. Was es schon gibt (main aaa3afd)

| Bereich | Bestand | Lücke für Partner |
|---|---|---|
| Gruppen | `groups`, `group_functions`, `group_members` (Amtszeit), `group_grants` (nur `GRANTABLE_ACTIONS`), Vorlage „Physiotherapie“ in `packages/shared/src/groups.ts` | keine Angabe, für welche externe Stelle eine Gruppe steht; Ende einer Zusammenarbeit beendet keine Amtszeiten |
| Hallen | `venues` (Name, Art, Adresse, archiviert), `ice_slots` | Betreiber und Hallenvertrag nicht erfasst |
| Kontakte | `person_profiles` nur für Personen mit Konto im Verein | externe Ansprechpersonen ohne Konto haben keinen Platz |
| Module | `MODULES` in `packages/shared/src/modules.ts`, Schalter `club_modules`, `RequiresModule` | kein Modul „Partner“ |
| Rechte | `can()` in `packages/shared/src/permissions.ts`, Admin hat alle Vereinsrechte | keine Aktion für Partner |
| Löschfristen | `apps/api/src/retention.ts`, Werte geprüft gegen `docs/datenschutz/Loeschkonzept.md` (`docs-sync.test.ts`) | keine Frist für Partnerdaten |
| Unterlagen | `docs/datenschutz/` (VVZ, TOM, Löschkonzept, Prüflisten) | kein Muster „Absprache Verein–Praxis“ (Vorschlag aus der Rechtsprüfung, noch offen) |

## 3. Umfang (Scope Challenge)

**Kleinste vollständige Lösung:** drei Tabellen, zwei neue Fremdschlüssel-Spalten an bestehenden Tabellen, ein Controller, zwei Seiten.
Keine neue Bibliothek, kein Dateispeicher, kein Mailversand.

Im Umfang:
1. Partner anlegen, bearbeiten, beenden, löschen (Name, Art, Beschreibung, Webseite, Adresse, Beginn, Ende, Sichtbarkeit).
2. Ansprechpersonen je Partner (Name, Aufgabe, Telefon, E-Mail, Notiz), ohne Konto. Optional verknüpft mit einem Konto im Verein,
   wenn die Person auch in OpenHockey arbeitet (z. B. die Physiotherapeutin in der Gruppe „Physiotherapie“).
   Knopf „Einladen“ an der Ansprechperson: vorhandene Einladung mit Name und E-Mail vorbelegt und einer Gruppe des Partners
   vorgewählt; nach Annahme wird `user_id` gesetzt. Ansprechpersonen haben ein Ende (`ends_on`) und erscheinen danach als „früher“.
3. Absprachen je Partner (Art, Titel, gültig von/bis, Inhalt als Text, Ablageort des Originals, Status), mit Hinweis
   „läuft in 30 Tagen aus“ in der Liste.
4. Verknüpfungen: Gruppe gehört zu Partner (`groups.partner_id`), Halle hat Betreiber (`venues.partner_id`). Auf der Partnerseite
   stehen die verknüpften Gruppen und Hallen, auf Gruppe und Halle der Partner.
5. Partnerschaft beenden: Enddatum setzen; optional (Häkchen, Standard an) enden zum selben Tag alle laufenden Amtszeiten in den
   Gruppen des Partners. Damit verliert die Praxis ihren Zugang ohne Handarbeit, die Historie bleibt.
6. Löschlauf, Suche, Audit, Deutsch und Englisch, Datenschutz-Unterlagen.

Nicht im Umfang (Begründung siehe Abschnitt 9): Dateianhänge (D1), Beträge und Rechnungen, Sponsorenlogos in der App, Partner-Konten
mit eigenem Zugang ohne Gruppe, Verknüpfung mit Video, Maßnahmen und Spielen, Erinnerungsmails.

**Komplexität:** ca. 22 Dateien (Schema, 1 Migration, shared `partners.ts` + Test, `permissions.ts`, `modules.ts`, Controller,
Retention, Suche, Gruppen- und Hallen-Controller, 2 Web-Seiten + CSS-Modul, Gruppen- und Hallenseite, `nav.ts`, `de.json`, `en.json`,
API-Test, E2E-Spec, 4 Doku-Dateien). Neue Bausteine: 1 Controller. **Anordnung:** ein PR in zwei Teilen wie bei M10 und M21
(Teil A Daten, API, Seiten; Teil B Verknüpfungen, Beenden, Löschlauf, Doku). Eine kleinere Anordnung ohne Verlust gibt es nicht:
Ohne Teil B fehlen genau die Punkte, die die Rechtsprüfung braucht.

## 4. Datenmodell

```
partners ─┬─< partner_contacts      (Ansprechpersonen, optional user_id)
          ├─< partner_agreements    (Absprachen)
          ├─< groups.partner_id     (Gruppe mit Rechten, M11 unverändert)
          └─< venues.partner_id     (Betreiber der Halle)
```

`partners`
- `id`, `club_id` (FK clubs, cascade), `name` (Pflicht, eindeutig je Verein ohne Groß/Klein), `kind` (Text, max. 40),
  `description`, `website`, `address`, `starts_on` (date, nullable), `ends_on` (date, nullable, CHECK `ends_on >= starts_on`),
  `visibility` (`managers` | `club`, Standard `managers`), `created_at`, `updated_at`.
- Eindeutig `(id, club_id)` als Ziel für zusammengesetzte Fremdschlüssel (Muster `groups_id_club_uq`).
- **`kind` als Text, nicht als Enum:** Grundsatz „variabel“. Die Oberfläche schlägt Arten vor (Physiotherapie und Medizin,
  Halle und Eisfläche, Kooperationsverein, Sponsor, Ausrüster, Verband und Liga, Schule und Kita, Medien und Aufnahmen, Fahrt und Unterkunft, Sonstiges)
  als Schlüssel `PARTNER_KINDS` mit Übersetzung; eigene Arten sind erlaubt und erscheinen dann wörtlich. Gefiltert wird nach `kind`,
  deshalb eigene Spalte mit Index `(club_id, kind)`.

`partner_contacts`
- `id`, `partner_id` (FK cascade), `club_id` (für Mandantentrennung, zusammengesetzter FK auf `partners(id, club_id)`),
  `name` (Pflicht), `role` (Aufgabe, Freitext), `phone`, `email`, `note`, `user_id` (FK users, set null, nullable), `sort`,
  `ends_on` (date, nullable: Person ist nicht mehr zuständig, bleibt als „früher“ sichtbar, wie beim Trainerstab mit Zeitraum).
- `user_id` nur für Konten, die im selben Verein sind (prüft die API über `club_people`, wie bei Gruppenmitgliedern).
  Kein Zwang: die meisten Ansprechpersonen haben kein Konto. Person und Konto bleiben getrennt: Eine Ansprechperson bekommt erst
  dann ein Konto (Einladung aus der Partnerseite in eine Gruppe des Partners), wenn sie in OpenHockey arbeiten soll.
- Ansprechpersonen mit Konto in einer Gruppe des Partners verlieren beim Beenden der Partnerschaft ihre Amtszeit (Abschnitt 6);
  ihr Konto selbst bleibt und folgt den bestehenden Regeln (Archiv ohne Vereinsbezug, `ACCOUNT_ARCHIVE_DAYS`).

`partner_agreements`
- `id`, `partner_id`, `club_id` (wie oben), `kind` (Text, Vorschläge: Zusammenarbeit, Datenschutz-Absprache, Hallennutzung,
  Nutzungsrecht Aufnahmen, Sponsoring, Sonstiges), `title` (Pflicht), `valid_from`, `valid_to` (date, nullable, CHECK),
  `content` (Text, max. 5000), `filed_at` (Ablageort des Originals, Freitext, z. B. „Ordner Vorstand“ oder ein Link),
  `status` (`draft` | `active` | `ended`), `created_by`, `created_at`, `updated_at`.
- **Keine Beträge.** Geld gehört in die Kasse des Vereins, nicht in OpenHockey. Ohne Beträge greifen keine steuerlichen
  Aufbewahrungsfristen auf diese Daten, und die kurze Löschfrist (D2) bleibt zulässig.

`groups.partner_id`, `venues.partner_id`
- nullable, zusammengesetzter FK `(partner_id, club_id)` → `partners(id, club_id)`, `ON DELETE SET NULL (partner_id)`.
  PostgreSQL 15+ kann die Spaltenliste bei `SET NULL`; die Compose-Datei nutzt Postgres 16 (beim Bau gegen `docker-compose.yml`
  prüfen, sonst Trigger). Damit kann eine Gruppe oder Halle nie auf einen Partner eines anderen Vereins zeigen.
- Eine Gruppe gehört höchstens zu einem Partner. Gruppen eines Teams oder einer Abteilung dürfen auch zu einem Partner gehören
  (z. B. Physio nur für die U17).

Migration: nächste freie Nummer beim Bau (PR #178 plant ab 0043, PR #179 ggf. eine weitere). Nur neue Tabellen und nullable
Spalten, also ohne Ausfallzeit und rückwärts verträglich.

**Später ohne Verlust ausbaubar:** Dateien kommen als eigene Tabelle `partner_agreement_files` an `partner_agreements`;
Erinnerungsmails nutzen `valid_to` und den vorhandenen Erinnerungs-Worker; Partner-Bezug an Videos oder Maßnahmen ist je eine weitere
nullable Spalte nach demselben Muster.

## 5. Rechte und Sichtbarkeit

Neue Aktionen in `permissions.ts`, beide Bereich `club`, beide in `GRANTABLE_ACTIONS` (eine Gruppe „Partnerbetreuung“ oder der
Vorstand kann sie bekommen):

| Aktion | darf |
|---|---|
| `partner:view` | alle Partner, Ansprechpersonen und Absprachen lesen |
| `partner:manage` | zusätzlich anlegen, ändern, beenden, löschen, Gruppen und Hallen verknüpfen |

- Admin hat beide (Liste der Admin-Rechte in `permissions.ts`, Zeile mit `"venue:manage", "group:manage"`).
- **Sichtbarkeit `club`:** Alle im Verein sehen Name, Art, Webseite und die Ansprechpersonen eines solchen Partners (z. B. Physiopraxis,
  Hallenwart), auf „Wer ist wer“ als eigener Abschnitt. **Absprachen sehen nur `partner:view`/`partner:manage`**, nie alle.
- Gruppe verknüpfen braucht `partner:manage` **und** `group:manage`; Halle verknüpfen `partner:manage` und `venue:manage`.
  Sonst könnte jemand mit nur `partner:manage` über „Beenden“ Amtszeiten in Gruppen beenden, die er nicht verwalten darf.
  Darum gilt auch: Das Häkchen „Amtszeiten beenden“ wirkt nur mit `group:manage`, sonst ist es ausgegraut mit Erklärung.
- Modul `partners` in `MODULES`: schaltbar, Standard **aus**, Tabellen `partners`, `partner_contacts`, `partner_agreements`.
  Ausgeschaltet: API 404 wie andere Module (`RequiresModule`), Verknüpfungen bleiben in der Datenbank, werden aber nicht angezeigt.

## 6. Ablauf „Partnerschaft beenden“

```
PUT /partners/:id/end { endsOn, endMemberships }
   │
   ├─ prüfen: partner:manage; endsOn >= starts_on; endMemberships ⇒ group:manage
   ├─ Transaktion (writeWithAudit, Aktion partner:manage)
   │     ├─ partners.ends_on = endsOn
   │     ├─ aktive Absprachen: status 'ended', valid_to = min(valid_to, endsOn)
   │     └─ endMemberships: group_members.valid_to = endsOn (Tagesbeginn wie groupMemberEndSchema)
   │           für alle laufenden Mitgliedschaften in groups.partner_id = :id
   └─ Antwort: Zahl beendeter Amtszeiten, Liste der Gruppen
```

Das Enddatum darf in der Zukunft liegen: dann enden die Amtszeiten zu diesem Tag (`valid_to` in der Zukunft gibt bis dahin Rechte,
das kann der Lader heute schon). Die Oberfläche zeigt vorher, wie viele Amtszeiten in welchen Gruppen enden.

## 7. API und Oberfläche

API (`apps/api/src/partners.controller.ts`, Zod-Schemas in `packages/shared/src/partners.ts`):
- `GET /partners?kind=&status=active|ended|all`, `POST /partners`, `GET/PATCH/DELETE /partners/:id`, `PUT /partners/:id/end`
- `POST/PATCH/DELETE /partners/:id/contacts[/:contactId]`, `POST/PATCH/DELETE /partners/:id/agreements[/:agreementId]`
- Gruppen- und Hallen-Schemas bekommen `partnerId` (nullable, optional) in `groupCreateSchema`/`groupUpdateSchema` und im
  Hallen-Schema; geprüft wird Vereinszugehörigkeit und Recht wie in Abschnitt 5.
- Suche (`search.controller.ts`): Partner und Ansprechpersonen nach Name, nur mit `partner:view` bzw. für Partner mit Sichtbarkeit
  `club`.
- Alle Schreibzugriffe über `writeWithAudit`.

Oberfläche (CSS-Module und Tokens nach DESIGN.md, alle Texte in `de.json`/`en.json`, Daten über `appLocale()`):
- `/partner`: Liste gruppiert nach Art, Filter laufend/beendet, Zahl der Absprachen, Pille „läuft bald ab“ (≤ 30 Tage).
  Knopf „Partner anlegen“ öffnet das Formular (kein offenes Formular über der Liste, Befund N4 aus dem Vereinfachungsvorschlag).
- `/partner/[id]`: Kopf (Art, Zeitraum, Sichtbarkeit), Abschnitte Ansprechpersonen, Absprachen, Gruppen und Hallen, Knopf „Beenden“.
- Navigation: Eintrag im Abschnitt „Verein“ (`nav.ts`), nur mit Modul an und `partner:view`. Wird die Navigation nach dem
  Vereinfachungsvorschlag umgebaut, wird daraus eine Kachel „Partner“ auf der Seite „Verein“. Der Bau richtet sich nach dem dann
  aktuellen `nav.ts`.
- Gruppenseite und Hallenseite: Auswahl „Gehört zu Partner“; Vorlage „Physiotherapie“ fragt beim Anlegen optional nach dem Partner.
- „Wer ist wer“: Abschnitt „Partner“ mit den Partnern der Sichtbarkeit `club`.

## 8. Datenschutz und Löschfristen

- Ansprechpersonen sind personenbezogene Daten Dritter ohne Konto. Grundlage: Art. 6 Abs. 1 lit. b (Zusammenarbeit) bzw. lit. f.
  Neuer Eintrag im Verarbeitungsverzeichnis (Zweck, Betroffene „Ansprechpersonen externer Partner“, Daten, Empfänger, Frist), Zeile
  im Löschkonzept, Satz in der Datenschutzhinweise-Vorlage, Auskunft (`privacy:export`) für Konten mit verknüpfter Ansprechperson.
- Löschlauf (`retention.ts`, stündlich): Partner, deren `ends_on` länger als `PARTNER_RETENTION_DAYS` zurückliegt, werden mit
  Ansprechpersonen und Absprachen gelöscht; Gruppen und Hallen behalten sich selbst (`partner_id` wird NULL). Frist siehe D2.
- Absprachen ohne Beträge (Abschnitt 4). Hat der Verein steuerlich aufbewahrungspflichtige Unterlagen (Sponsoringvertrag als
  Geschäftsbrief 6 Jahre, Buchungsbelege 8 Jahre), liegt das Original in seiner Ablage; OpenHockey hält nur den Verweis (`filed_at`).
- Muster „Absprache Verein–Praxis“ (`docs/datenschutz/Muster-Absprache-Physiopraxis.md`) aus der Rechtsprüfung 4.2, als Vorlage für eine
  Absprache der Art „Datenschutz-Absprache“. Text: Zweck, nur für den Spielbetrieb nötige Angaben, Zugang nur über die Gruppe,
  Praxisakte bleibt in der Praxis, Ansprechperson für Betroffenenrechte. Ausdrücklich als „Vorlage, vor Einsatz prüfen lassen“.
  Die Schweigepflichtentbindung im Einwilligungstext Gesundheit ist **nicht** Teil von M22 (eigene Entscheidung aus der Rechtsprüfung).

## 9. Nicht im Umfang

- **Dateianhänge an Absprachen** (D1, Nico 22.12.: nein): neuer Speicherweg mit Virenprüfung, Größenlimit, Rechten je Datei und Löschung; Vertragsoriginale
  gehören in die Ablage des Vereins. Später als eigene Tabelle ohne Verlust nachrüstbar.
- **Beträge, Rechnungen, Sponsorenleistungen:** Kasse ist nicht OpenHockey; würde Aufbewahrungspflichten auslösen. (Seit 01.01.2027 überholt: eigenes Modul, siehe [Finanzen-Plan](Finanzen-Plan.md).)
- **Sponsorenlogos in der App oder im Spielbericht:** Markenrechte und Gestaltung, eigener Plan.
- **Partner-Konten ohne Gruppe:** Zugang bleibt über Gruppe mit Rechten, eine einzige Rechte-Quelle.
- **Video-Quelle, Maßnahmen-Unterkunft, Gegner als Partner:** je eine nullable Spalte später; jetzt kein Bedarf belegt. Gegner bleiben
  Freitext bzw. Wettbewerbsdaten (M15); ein Kooperationsverein ist dagegen ein Partner.
- **Frei anlegbare Verteilergruppen ohne Rechte:** Gruppen bleiben vom Admin angelegt und tragen Rechte; als Empfänger reichen
  Teams, Teilgruppen (M14) und Gruppen (M12). Erst mit Freigaben einzelner Objekte (Ordner, Medien) wieder prüfen.
- **Erinnerungsmails vor Ablauf einer Absprache:** zuerst nur Hinweis in der Liste.

## 10. Tests

API (`apps/api/src/m22.test.ts`, Muster `m11.test.ts`):
- Mandantentrennung: Partner, Ansprechperson, Absprache eines anderen Vereins → 404; Gruppe oder Halle mit fremdem `partnerId` → 400
  (und DB-FK als zweite Sperre, direkter Insert schlägt fehl).
- Rechte: ohne Modul 404; ohne `partner:view` 403; `partner:view` liest, schreibt nicht; Gruppe mit `partner:manage` als Recht wirkt;
  Verknüpfen ohne `group:manage` bzw. `venue:manage` → 403.
- Sichtbarkeit: `club`-Partner auf „Wer ist wer“ ohne Absprachen; `managers`-Partner dort nicht.
- Beenden: Amtszeiten nur in Gruppen dieses Partners enden zum Datum; Enddatum in der Zukunft gibt bis dahin Rechte; ohne
  `group:manage` und `endMemberships: true` → 403; aktive Absprachen werden beendet; Audit-Eintrag.
- Löschlauf: Partner nach Frist gelöscht, Gruppe und Halle bleiben mit `partner_id` NULL; Partner innerhalb der Frist bleibt.
- Suche findet Partner nur mit Recht bzw. Sichtbarkeit `club`.
- Ansprechperson mit `user_id` eines Kontos außerhalb des Vereins → 400.
- Einladen aus der Partnerseite: Einladung mit Gruppe des Partners; Annahme setzt `user_id`; fremde Gruppe → 400.
- Ansprechperson mit `ends_on` in der Vergangenheit erscheint als „früher“, nicht in „Wer ist wer“.

Shared (`packages/shared/src/partners.test.ts`): Schemas (Pflichtfelder, Datumsfolge, Längen, unbekannte Felder).
`docs-sync.test.ts`: Frist im Löschkonzept = `PARTNER_RETENTION_DAYS`. `i18n-coverage.test.ts`: neue Seiten in die Liste.
E2E (`apps/e2e/partner.spec.ts`): Admin schaltet Modul ein, legt Physiopraxis an, Ansprechperson, Absprache, verknüpft Gruppe
„Physiotherapie“, beendet mit Amtszeiten; Physio-Konto sieht danach die Gesundheitsseite nicht mehr.

## 11. Fehlerfälle

| Pfad | realistischer Fehler | Abdeckung |
|---|---|---|
| Beenden mit Amtszeiten | Gruppe enthält zusätzlich Vereinsmitglieder (nicht von der Praxis) | Vorschau nennt alle betroffenen Personen namentlich, Häkchen abwählbar; Test |
| Verknüpfen | Partner eines anderen Vereins per Id | API-Prüfung + zusammengesetzter FK; Test |
| Löschlauf | Partner gelöscht, Gruppe gibt weiter Rechte | gewollt: Rechte hängen an der Gruppe; Ende der Zusammenarbeit beendet Amtszeiten (Abschnitt 6); Test |
| Modul aus | Gruppenseite zeigt Partner-Auswahl | Auswahl nur bei Modul an; Test |
| Ansprechperson mit Konto | Konto verlässt den Verein | `user_id` bleibt, Anzeige ohne Konto-Verweis; Löschung des Kontos setzt NULL |

Kein stiller Fehler ohne Test und ohne Fehlerbehandlung.

## 12. Entscheidungen

- **D1 Dateianhänge an Absprachen: ENTSCHIEDEN (Nico 22.12.)** keine Anhänge, Absprache als Text mit Ablageort des Originals (`filed_at`).
- **D2 Löschfrist nach Ende der Partnerschaft: ENTSCHIEDEN (Nico 22.12.)** 12 Monate nach `ends_on`
  (`PARTNER_RETENTION_DAYS = 365`, wie das Archiv nach Vereinsaustritt).

Technisch entschieden (ohne Rückfrage, umkehrbar): `kind` als Text mit Vorschlägen; Beenden beendet Amtszeiten nur per Häkchen;
keine Beträge; ein PR in zwei Teilen; Modul Standard aus.

## 13. Umsetzung

- [x] **T1 Teil A** Schema + Migration, `partners.ts` (Schemas, `PARTNER_KINDS`), Rechte, Modul, Controller, Seiten `/partner`,
      `/partner/[id]`, Navigation, Texte de/en, Tests Mandant/Rechte/Schemas.
- [x] **T2 Teil B** `partnerId` an Gruppen und Hallen, Beenden mit Amtszeiten, „Wer ist wer“, Suche, Löschlauf, Auskunft,
      Datenschutz-Unterlagen + Muster-Absprache, E2E.
- [x] **T3** GStack `/review`, `/security-review`, `/qa` mit Durchsicht der Gestaltung (27.12.).

Reihenfolge: nach PR #178 (M21) und dem Navigationsumbau aus dem Vereinfachungsvorschlag, um Konflikte in `nav.ts`, Schema und
Migrationsnummern zu vermeiden. Sequentiell, keine parallelen Stränge.

Zweite Meinung durch ein anderes KI-System (Outside Voice) lief nicht: in dieser Umgebung nicht verfügbar.
