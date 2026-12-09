# Oberflächentests (E2E) und Compose-Smoke-Test

Bei jedem PR laufen in der CI zwei zusätzliche Jobs. Sie ersetzen einen Teil von `/qa` (die Klickwege der Rollen) und prüfen, dass `docker compose up --build` wirklich startet.

## Playwright (`apps/e2e`)

Echter Browser (Chromium) gegen die echte Web-App und die echte API mit frischer Datenbank (Migrationen + Dummy-Verein). Mails gehen über SMTP an einen kleinen Mail-Sink (`mail-sink.ts`), die Tests lesen sie von dort.

Abgedeckt:

- **Anmeldung** (`auth.spec.ts`): falsches/richtiges Passwort, Abmelden, Passwort vergessen mit Mail, Reset-Link und neuer Anmeldung, unbekannte Adresse.
- **Termine und Zusagen** (`events.spec.ts`): Trainer legt Termin an, Eltern sehen ihn und bekommen die Mail, Zu-/Absage für das eigene Kind, Trainer sieht die Namensliste, Eltern sehen nur Zahlen und das eigene Kind, fremde Eltern sehen nichts Fremdes, Mail abbestellen (keine Mail mehr, Einstellung bleibt), Termin ändern und absagen, Eltern dürfen keine Termine anlegen.
- **Verwaltung** (`admin.spec.ts`): Admin lädt Elternteil ein, Einladung per Mail, Passwort festlegen, Anmeldung; Eltern/Trainer kommen nicht in die Verwaltung; Admin eines anderen Vereins sieht keine fremden Personen.
- **Teamalltag (M2)** (`teamalltag.spec.ts`): Helferdienst anlegen und eintragen (voller Dienst für andere Eltern), Ausfallmeldung nur mit Datum (sichtbar für Trainer und eigene Eltern, nicht für andere), Fahrgemeinschaft anbieten, buchen, Mitfahrernamen nur für Fahrer, Teamwechsel (Trainer beantragt, Kader genehmigt, Neuverteilung, Mail).
- **Oberfläche** (`oberflaeche.spec.ts`): Eltern sehen keine Verwaltung und kein Termin-Formular, keine englischen Fehlertexte; auf dem Handy (375 px) haben alle Buttons mindestens 44 px.

Lokal starten (Postgres mit Rolle `oh`/`oh` auf Port 5432 nötig):

```bash
pnpm install
pnpm --filter @openhockey/e2e exec playwright install chromium
pnpm e2e            # oder: pnpm --filter @openhockey/e2e e2e
```

Die Tests legen die Datenbank `openhockey_e2e` bei jedem Lauf neu an. Eigene Adressen: `E2E_DATABASE_URL` (Datenbank, bewusst nicht `DATABASE_URL`, damit nie die Dev-Datenbank überschrieben wird) und `E2E_ADMIN_DATABASE_URL` (Verbindung zum Anlegen der Datenbank). Mit `PW_CHROMIUM=/pfad/zu/chrome` lässt sich ein vorhandener Browser verwenden.

Die API läuft dabei mit `DISABLE_RATE_LIMIT=1`, damit die vielen Anmeldungen nicht in die Ratenbegrenzung laufen. Die Variable ist in Produktion verboten (die API startet dann nicht).

Bei Fehlern lädt die CI den Bericht mit Screenshots und Traces als Artefakt `playwright-report` hoch.

## Compose-Smoke-Test (`scripts/smoke-compose.sh`)

Baut alle Images, startet den Stack wie in der README, legt den Dummy-Verein an und prüft über den Web-Proxy: Anmeldung (richtig, falsch, ohne Sitzung), `/me`, und dass die Passwort-vergessen-Mail über SMTP bei Mailpit ankommt.
