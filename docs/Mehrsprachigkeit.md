# Mehrsprachigkeit

OpenHockey gibt es auf Deutsch und Englisch. Deutsch ist die Ausgangssprache und der Standard. Plan und Entscheidungen: [Mehrsprachigkeit-Plan.md](Mehrsprachigkeit-Plan.md).

## Welche Sprache gilt

- Angemeldet: die Sprache des Kontos („Mein Konto“ → „Sprache“). Sie gilt auf allen Geräten der Person.
- Vor der Anmeldung: die Auswahl auf der Anmeldeseite, sonst die Sprache des Browsers, sonst Deutsch. Wer auf der Anmeldeseite eine Sprache wählt, nimmt sie beim Anmelden ins Konto mit.
- Neue Konten starten in der Sprache der Person, die sie eingeladen hat, der erste Admin aus der Ersteinrichtung in der Sprache, die dort angezeigt wird (Auswahl, sonst Browser).
- Einträge des Vereins (Teamnamen, Mitteilungen, Gruppen, Wertekatalog) werden nicht übersetzt.

Technisch: `users.locale` in der Datenbank, Cookie `oh-locale` in der Web-App (`apps/web/i18n/request.ts`), Bibliotheken `next-intl` und `use-intl` (MIT).

## Texte schreiben

- Sichtbare Texte stehen nie direkt im Code, sondern in `packages/shared/messages/de.json` und `en.json`, mit demselben Schlüssel in beiden Dateien. Im Code: `const t = useTranslations("bereich"); t("schluessel")`.
- Schlüssel nach Bereich (`login.*`, `konto.*`, `nav.*`), sprechende Namen, keine Nummern.
- Zahlen und Mehrzahl über ICU: `"{count, plural, one {# Termin} other {# Termine}}"`. Sätze nicht aus mehreren Schlüsseln zusammensetzen, Hervorhebungen und Links im Satz mit `t.rich`.
- Datum, Uhrzeit und Zahlen immer mit `appLocale()` aus `apps/web/lib/locale.ts` formatieren, nie mit einer festen Sprache wie `"de-DE"`.
- Außerhalb von Komponenten (z. B. Fehlertexte in `api()`) gibt `tx()` aus `apps/web/lib/locale.ts` den Übersetzer.
- Tests: `packages/shared/src/i18n.test.ts` prüft, dass jede Sprache dieselben Schlüssel und Platzhalter hat und jede Nachricht gültig ist. `apps/web/test/i18n-coverage.test.ts` listet die schon umgestellten Dateien und schlägt Alarm, wenn dort wieder ein fester Text auftaucht. Wer eine Seite umstellt, trägt sie dort ein.

## Texte vom Server (seit 0.9.0)

- **Fehlermeldungen der API** schreibt der Code weiter auf Deutsch. Ein Ausnahmefilter (`apps/api/src/i18n-filter.ts`) übersetzt
  `message` und `details` beim Antworten, wenn die Anfrage eine andere Sprache hat (Cookie `oh-locale`, sonst `Accept-Language`).
  Die Übersetzungen stehen in `packages/shared/src/server-texts.en.ts`, Schlüssel ist der deutsche Text, `{0}`, `{1}` stehen für
  eingesetzte Werte. Eine neue Meldung ohne englischen Eintrag lässt `apps/api/src/server-texts.test.ts` fehlschlagen.
- **Mails, Push und Kalender-Abo** richten sich nach der Sprache im Konto des Empfängers (`users.locale`, unter „Mein Konto“).
  Die Texte stehen je Sprache in `mail-texts.ts`, `push.ts` und `notifications.ts` (Systemmails). Namen, Teams, Dienstarten und
  Notizen bleiben, wie der Verein sie schreibt.
- **Web-App:** neben dem Regex-Test prüft `apps/web/test/i18n-coverage.test.ts` den Syntaxbaum: Vorlagen wie `${n} Min.`, Texte als
  Argument (Toast-Meldungen) und `useTranslations` außerhalb von Komponenten fallen auf.

## Neue Sprache hinzufügen

1. `packages/shared/messages/<code>.json` als Kopie von `en.json` anlegen und übersetzen.
2. In `packages/shared/src/i18n.ts` den Code in `LOCALES`, den Namen in `LOCALE_NAMES` (in der eigenen Sprache) und das Format in `INTL` eintragen.
3. Servermeldungen: Tabelle `packages/shared/src/server-texts.<code>.ts` anlegen und in `server-texts.ts` (`TABLES`) eintragen; Mails, Push und
   Kalender-Abo brauchen Texte in `mail-texts.ts`, `push.ts` und `notifications.ts` (der Typecheck meldet fehlende Mailarten).
4. `pnpm --filter @openhockey/shared test` und die API-Tests müssen grün sein.

## Begriffe (Deutsch → Englisch)

| Deutsch | Englisch |
| --- | --- |
| Termin | Event |
| Zusage / Absage / Vielleicht | Yes / No / Maybe (Reply) |
| Training | Practice |
| Spiel | Game |
| Kader | Roster |
| Trainerstab | Coaching staff |
| Helferdienst | Volunteer shift |
| Fahrgemeinschaft | Carpool |
| Teilgruppe | Subgroup |
| Mitteilung | Announcement |
| Teamwechsel | Team change |
| Saisonwechsel | Season rollover |
| Stammdaten | Club records |
| Verwaltung | Administration |
| Testtag | Testing day |
| Testset | Test set |
| Testpaket | Test package |
| Testverein | Test club |
| Elternteil | Parent |
| Maßnahme | Activity |
| Leistung (Bereich) | Performance |
| Richtwerte | Targets |
| Soll-Ist | Target vs. actual |
| Körper- und Vitalwerte | Body and vital values |
