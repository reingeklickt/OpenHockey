# Vereinskonto: Google Workspace oder Microsoft 365 anbinden

Anleitung für Admins (ab M26). Wer im Verein ein Konto bei Google Workspace oder Microsoft 365 hat, kann sich damit bei OpenHockey anmelden.
Dazu hält OpenHockey auf Wunsch einen eigenen Kalender mit den Terminen aller Teams aktuell (Abschnitt 5).
OpenHockey läuft weiter ganz ohne diese Anbieter, und das Passwort funktioniert immer.

**Stand der Prüfung:** Anmeldung und Kalender sind gegen einen Nachbau getestet, der sich an die veröffentlichten Beschreibungen hält. Mit echten Konten der Anbieter
sind sie noch nicht erprobt. Bitte zuerst mit einem eigenen Konto ausprobieren (Schritt 4).

## Was es tut und was nicht

- Jede Person verknüpft ihr Konto einmal selbst, mit ihrem OpenHockey-Passwort. Neue OpenHockey-Konten entstehen so nicht.
- Zugeordnet wird über die feste Kennung beim Anbieter, nie über die E-Mail-Adresse.
- Die Anmeldung gilt nur für euren Verein und endet nach 24 Stunden. Passwort ändern, zweiter Faktor, Benachrichtigungen, ein neuer Kalender-Link, Auskunft und Konto löschen verlangen die Anmeldung mit Passwort.
- Ist der zweite Faktor eingerichtet, fragt OpenHockey auch hier danach.
- **Jemand verlässt den Verein:** Das Sperren beim Anbieter verhindert neue Anmeldungen, eine laufende endet spätestens nach 24 Stunden. Das Passwort in OpenHockey bleibt gültig, bis ihr die Person in OpenHockey entfernt. Bitte immer beides tun.
- Wer ein neues Passwort setzt, löst damit alle Verknüpfungen und verknüpft danach neu. So behält niemand Zugang, der sich heimlich verknüpft hat.

## 1. Vorher

1. Der Verein braucht mit dem Anbieter einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO). OpenHockey fragt nach dem Datum.
2. Die Vorlagen ergänzen: [Dienstleister](datenschutz/Dienstleister.md), [Verarbeitungsverzeichnis](datenschutz/Verarbeitungsverzeichnis.md), [Datenschutzhinweise](datenschutz/Datenschutzhinweise-Vorlage.md).
3. In OpenHockey unter **Verwaltung → Module** „Vereinskonto“ und darunter „Anmeldung mit dem Vereinskonto“ einschalten.
4. **Verwaltung → Vereinskonto** öffnen. Dort steht die Rücksprungadresse zum Kopieren (`WEB_URL` mit `/anmelden/vereinskonto`).

Der Server braucht ausgehendes HTTPS zu `accounts.google.com`, `oauth2.googleapis.com` und `www.googleapis.com` oder zu `login.microsoftonline.com` und, für den Kalender, `graph.microsoft.com`. In `.env` ist nichts nötig.

## 2a. Google Workspace

Mit einem Administratorkonto des Vereins, nicht mit einem privaten Google-Konto:

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein eigenes Projekt für OpenHockey anlegen.
2. In der **Google Auth Platform** die Anwendung einrichten und als Zielgruppe **Intern** wählen. Dann können sich nur Konten eurer Organisation anmelden, und Google muss nichts prüfen.
3. Unter **Clients** einen Client vom Typ **Webanwendung** anlegen und die Rücksprungadresse aus OpenHockey genau so als autorisierte Weiterleitungs-URI eintragen. Änderungen brauchen laut Google fünf Minuten bis einige Stunden.
4. Client-ID und Clientschlüssel sofort kopieren. Google zeigt den Schlüssel [nur einmal](https://support.google.com/cloud/answer/15549257).
5. In OpenHockey die Domain des Vereins (der Teil hinter dem @), Client-ID und Geheimnis eintragen.

Google löscht Clients, die sechs Monate niemand benutzt, nach einer Mail an den Verein. Gelöschte lassen sich 30 Tage lang zurückholen.

## 2b. Microsoft 365

Mit einem Konto, das im Verein Anwendungen registrieren darf:

1. Im [Microsoft Entra Admin Center](https://entra.microsoft.com/) unter **App-Registrierungen** → **Neue Registrierung** eine Anwendung anlegen, z. B. „OpenHockey Anmeldung“, **nur Konten in diesem Organisationsverzeichnis**. Nicht die Anwendung für den Mailversand mitbenutzen: Sie hat andere Rechte.
2. Als Umleitungs-URI **Web** wählen und die Rücksprungadresse aus OpenHockey eintragen.
3. **Verzeichnis-ID (Mandant)** und **Anwendungs-ID (Client)** nach OpenHockey übernehmen.
4. Unter **Zertifikate & Geheimnisse** einen geheimen Clientschlüssel anlegen und den **Wert** (nicht die ID) in OpenHockey eintragen, dazu das Ablaufdatum. Admins bekommen 30 Tage vorher eine E-Mail.

Mehr Rechte braucht die Anmeldung nicht: OpenHockey fragt nur Kennung und Anmeldeadresse ab (`openid profile`).

## 3. Anmeldeseite

Nutzt nur ein Verein den Server, steht der Knopf von selbst auf der Anmeldeseite. Nutzen ihn mehrere, zeigt die Seite keinen Knopf, bis klar ist, um welchen
Verein es geht: Gebt dann die „Anmeldeseite eures Vereins“ aus der Verwaltung weiter, zum Beispiel als Lesezeichen.

## 4. Ausprobieren

Unter **Mein Konto → Anmeldung und Sicherheit** das eigene Konto verknüpfen, abmelden und mit dem Vereinskonto wieder anmelden.

| Meldung | Ursache |
|---|---|
| Der Anbieter zeigt selbst einen Fehler zur Weiterleitungsadresse | Rücksprungadresse dort falsch eingetragen oder die Änderung wirkt noch nicht |
| „Dieses Konto gehört nicht zum Verein“ | privates Konto gewählt, oder Domain bzw. Verzeichnis-ID in OpenHockey falsch |
| „Der Anbieter hat die Anmeldung abgelehnt“ | Client-ID oder Geheimnis falsch oder abgelaufen; den Code des Anbieters zeigt `docker compose logs --tail 50 api` |
| „Der Anbieter ist gerade nicht erreichbar“ | Störung, oder die Firewall lässt den Server nicht hinaus |
| „mit keinem OpenHockey-Konto verknüpft“ | einmal mit Passwort anmelden und verknüpfen |

## 5. Vereinskalender

Das Untermodul „Vereinskalender beim Anbieter“ geht auch ohne die Anmeldung mit dem Vereinskonto. OpenHockey legt einen eigenen Kalender „OpenHockey – Vereinsname“ an
und gleicht ihn alle fünf Minuten ab, von 30 Tagen zurück bis 12 Monate voraus.

- **Übertragen** werden Art, Team, Zeit und Ort, dazu ein Link zum Termin. Nie Namen, Notizen oder Zusagen. Bitte keine Namen in das Feld „Ort“ schreiben.
- **Termine nur für Teilgruppen oder Nominierte** fehlen. Abgesagte bleiben mit „Abgesagt:“ im Titel stehen, gelöschte verschwinden.
- **Nur eine Richtung:** Was jemand im Kalender ändert, kommt nicht in OpenHockey an und wird bei der nächsten Änderung des Termins überschrieben.

**Vorbereiten:** Nehmt ein Funktionskonto des Vereins mit Kalender, zum Beispiel `kalender@verein.example`. Gehört der Kalender einer Person, endet er mit ihrem Konto.

- **Google Workspace:** In der Google Cloud Console im selben Projekt unter **APIs & Dienste → Bibliothek** die **Google Calendar API** einschalten. OpenHockey bekommt nur Zugriff auf Kalender, die es selbst angelegt hat (`calendar.app.created`).
- **Microsoft 365:** Bei der Anwendung unter **API-Berechtigungen** die delegierte Microsoft-Graph-Berechtigung `Calendars.ReadWrite` hinzufügen. Erlaubt euer Verzeichnis keine eigene Zustimmung, muss sie ein Administrator erteilen. Die Berechtigung gilt für **alle** Kalender des Kontos, enger geht es bei Microsoft nicht. Deshalb hier nie ein persönliches Konto nehmen.

**Verbinden:** In **Verwaltung → Vereinskalender** auf „Kalender verbinden“ tippen, beim Anbieter mit dem Funktionskonto anmelden und zustimmen. Große Vereine brauchen für den ersten
Abgleich bis zu einer Stunde, die nächsten Termine kommen zuerst. Danach gebt ihr den Kalender beim Anbieter frei, für wen ihr wollt. „Öffentlich“ heißt dort: jeder im Internet sieht, wann welches Team wo trainiert.

| Anzeige | Was zu tun ist |
|---|---|
| „nimmt den Zugang nicht mehr an“ | neu verbinden; vorher prüfen, ob das Geheimnis abgelaufen ist. Mit demselben Konto bleibt der Kalender derselbe |
| „gerade nicht erreichbar“ | nichts, OpenHockey versucht es weiter; nach drei Tagen kommt eine E-Mail an die Admins |
| „gibt es nicht mehr“ | jemand hat den Kalender dort gelöscht: neu verbinden, dann entsteht ein neuer, den ihr neu freigebt |
| „Termine folgen“ bleibt länger stehen | der Anbieter lehnt einzelne Termine ab; Grund mit `docker compose logs --tail 50 api` |

**Trennen:** „Trennen“ lässt den letzten Stand stehen, „Trennen und Kalender löschen“ entfernt den Kalender samt allen Einträgen, auch von Hand ergänzten.
Verbindet ihr ein anderes Konto oder eine andere Anwendung, entsteht ein neuer Kalender; den alten löscht ihr dort selbst.

## Ändern und abschalten

- **Neues Geheimnis:** nur das Geheimnis und sein Ablaufdatum neu eintragen, Verknüpfungen bleiben.
- **Andere Domain oder anderes Verzeichnis:** Alle Verknüpfungen mit diesem Anbieter werden gelöst, der Vereinskalender wird getrennt.
- **Modul ausschalten:** Anmeldungen darüber enden sofort, Verknüpfungen bleiben für später. Der Vereinskalender bleibt beim letzten Stand stehen.
- **Zugang entfernen:** Zugangsdaten, Verknüpfungen und Anmeldungen darüber sind sofort weg, der Vereinskalender wird getrennt. Danach auch die Anwendung beim Anbieter löschen.
- Ändert sich `APP_SECRET` auf dem Server, das Geheimnis neu eintragen und den Kalender neu verbinden.

Einrichten, Ändern, Entfernen, Verknüpfen, Verbinden und Trennen stehen im Protokoll der Verwaltung.
