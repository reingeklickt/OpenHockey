# Testsystem mit Portainer und Traefik

Ein Testsystem zum Ausprobieren, neben anderen Diensten auf einem Server, auf dem Portainer und Traefik schon laufen. **Nur für erfundene Daten:** Es gibt keine Sicherung, und alle Mails bleiben im Testpostfach. Für einen echten Verein gilt [Betrieb.md](Betrieb.md).

Die Vorlage ist [docker/portainer-stack.yml](../docker/portainer-stack.yml). Auf dem Server wird nichts gebaut, die Images kommen fertig aus der GitHub-Registry (`ghcr.io/reingeklickt/openhockey-api` und `-web`). Mit dem Testverein braucht der Stack rund 400 MB Arbeitsspeicher und 5 GB Platz.

## Anlegen

1. DNS-Eintrag für die Adresse anlegen, z. B. `openhockey-test.example.org`, auf die IP des Servers.
2. In Portainer: **Stacks → Add stack → Repository**.
   - Name `openhockey-test`
   - Repository URL `https://github.com/reingeklickt/OpenHockey`, Reference `refs/heads/main`
   - Compose path `docker/portainer-stack.yml`
3. Unter **Environment variables**:

   | Variable | Wert |
   |---|---|
   | `OPENHOCKEY_HOST` | Adresse ohne `https://`, z. B. `openhockey-test.example.org` (Pflicht) |
   | `OPENHOCKEY_TAG` | optional, `main` (Voreinstellung, aktueller Stand) oder eine Version, die es als Image gibt |
   | `TEST_ROLE_SWITCH` | optional, Rollen wechseln (siehe unten), Voreinstellung `1`, `0` schaltet es aus |
   | `TRAEFIK_NETWORK` | optional, Docker-Netz von Traefik, Voreinstellung `traefik-net` |
   | `TRAEFIK_ENTRYPOINT` | optional, HTTPS-Eingang von Traefik, Voreinstellung `websecure` |
   | `TRAEFIK_CERTRESOLVER` | optional, Zertifikatsdienst in Traefik, Voreinstellung `letsencrypt` |

4. **Deploy the stack**. Passwörter muss niemand eintragen: Der Dienst `secrets` erzeugt sie beim ersten Start in einem eigenen Volume und beendet sich dann, ebenso `migrate`. „Exited (0)“ ist bei beiden richtig.

## Einrichten

1. Den Einrichtungscode im Protokoll des Containers `api` ablesen (Zeile „Einrichtungscode“).
2. Die Adresse öffnen, den Code eingeben, **Testverein** wählen, [testdaten/testverein.json](../testdaten/testverein.json) hochladen und ein Passwort für die Testkonten festlegen. Das System ist aus dem Internet erreichbar, also kein einfaches Passwort. Mehr dazu: [Testverein-Datei.md](Testverein-Datei.md).

**Rollen wechseln:** Wer als Admin angemeldet ist, sieht über jeder Seite die Zeile „Testsystem“. Dort eine Rolle wählen (Cheftrainer, Betreuer, Eltern, Athleten, eine Gruppe …) und die App zeigt sofort dieselbe Seite aus Sicht eines Kontos mit dieser Rolle, ohne Passwort. Unter „Konto“ lässt sich eine andere Person derselben Rolle wählen, „Zurück zu …“ führt ins eigene Konto.
- Alles ist echt: Zusagen, Mitteilungen und Einwilligungen gehören dem gewählten Konto. Jeder Wechsel steht im Audit-Log.
- Es geht nur in Konten von Vereinen, in denen man selbst Admin ist. Hat das eigene Konto einen zweiten Faktor, gilt er auch im Testkonto. Nur Erweiterungen sehen ihn nicht: Erweiterungen für Admins im eigenen Konto prüfen.
- Der Schalter heißt `TEST_ROLE_SWITCH` und ist sonst überall aus. Im Produktionsmodus wirkt er nur zusammen mit `TEST_SYSTEM=1`; die Datei `docker/portainer-stack.yml` setzt beides. Wer den Stack als eigenen Text in Portainer pflegt, ergänzt beim Dienst `api` unter `environment` die Zeile `TEST_SYSTEM: "1"`, sonst verschwindet die Zeile „Testsystem“ nach dem Aktualisieren. Lokal: `TEST_ROLE_SWITCH=1 pnpm --filter @openhockey/api dev`. **Nie bei einem echten Verein einschalten:** Admins könnten damit Gesundheitsdaten lesen, die sie nicht sehen dürfen.

**Mails ansehen:** `https://<Adresse>/mailpit/`, Benutzer `test`, das Passwort steht im Protokoll des Containers `secrets`.

**Bereich Video:** nicht einschalten. Der Dienst zum Umwandeln fehlt in diesem Stack, und hochgeladene Dateien gingen beim nächsten Aktualisieren verloren.

## Aktualisieren und neu anfangen

- **Aktualisieren:** im Stack **Pull and redeploy** mit eingeschaltetem **Re-pull image**. Daten und Passwörter bleiben.
- **Alte Images löschen:** Jedes Aktualisieren lässt die vorherigen Images liegen, zusammen mehrere GB. Nach dem Aktualisieren unter **Images** die Einträge von OpenHockey mit dem Vermerk **Unused** auswählen und löschen (auf der Detailseite steht `org.opencontainers.image.source`). Volumes dabei nicht anfassen.
- **`migrate` bricht mit `ENOSPC` oder „no space left on device“ ab:** Die Festplatte des Servers ist voll. Alte Images löschen und noch einmal aktualisieren.
- **Neu anfangen:** Stack löschen und dabei die Volumes `dbdata` und `secrets` dieses Stacks **zusammen** mitlöschen. Nur eins davon zu löschen geht nicht, dann passt das Datenbankpasswort nicht mehr.
