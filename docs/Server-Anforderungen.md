# Anforderungen an einen Server für OpenHockey

Was ein Verein (oder wer OpenHockey für ihn betreibt) braucht, bevor er [docs/Betrieb.md](Betrieb.md) durchgeht. Die Größen sind Richtwerte für einen Verein mit bis zu etwa 500 Personen (Athleten, Eltern, Trainerstab). OpenHockey selbst braucht wenig, Platz und Rechenzeit kosten vor allem das Bauen der Images beim Update und der Bereich „Video“.

## 1. Rechner

| | Ohne Video | Mit Video |
|---|---|---|
| CPU | 2 vCPU | 4 vCPU (FFmpeg wandelt ein Spiel je nach Länge in 15 bis 60 Minuten um) |
| Arbeitsspeicher | 4 GB (im Betrieb reichen etwa 1,5 GB, das Bauen der Web-App beim Update braucht kurz mehr) | 8 GB |
| Platte | 40 GB SSD (System, Docker-Images, Datenbank, 3 Monate Sicherungen) | zusätzlich die Video-Obergrenze des Vereins (Standard 50 GB) plus Platz für die größten Originale beim Hochladen, also ab 120 GB, oder ein S3-kompatibler Speicher |
| Architektur | x86-64 oder ARM64 | x86-64 oder ARM64 |

Ein kleiner virtueller Server (VPS) bei einem Hoster reicht. Ein Rechner im Vereinsheim geht auch, wenn er dauerhaft läuft, eine feste Internetanbindung hat und von außen über eine Domain erreichbar ist.

## 2. Software

- Linux mit Langzeitpflege, z. B. Debian 12 oder 13, Ubuntu 24.04 LTS.
- Docker Engine 25 oder neuer mit dem Compose-Plugin (aus den Paketquellen von Docker, nicht die alte `docker-compose`-Fassung).
- `git` und `curl`.
- Ein TLS-Proxy mit automatischem Zertifikat: Caddy (Apache-2.0) ist als Zusatzdienst dabei, ein eigener geht auch, siehe [Betrieb.md, TLS-Proxy](Betrieb.md#tls-proxy-davor).
- Automatische Sicherheitsupdates des Systems (z. B. `unattended-upgrades`).

## 3. Netz

- **Domain:** ein Name wie `openhockey.verein.example` mit DNS-Eintrag (A und bei IPv6 AAAA) auf den Server. Ohne Domain gibt es kein Zertifikat, ohne Zertifikat keine Anmeldung, kein Push und keine App auf dem Handy.
- **Von außen erreichbar:** Port 443 (HTTPS) und 80 (nur für das Zertifikat und die Umleitung auf HTTPS). SSH (22) nur für die Betreuer, am besten nur mit Schlüssel. Port 3000 der Web-App ist ohne weitere Angabe nur auf dem Server selbst erreichbar.
- **Nach außen erlaubt:** 443 (Zertifikate, Push-Dienste der Browser, Microsoft Graph, Docker- und Paketquellen beim Update), 80 (Paketquellen von Debian beim Bauen des Dienstes `backup`, ab v0.12.0) und je nach Mailversand 587 oder 465 (SMTP). Manche Hoster sperren SMTP-Ports anfangs, dann hilft Microsoft Graph über 443 oder eine Freigabe beim Hoster.

## 4. Mail

OpenHockey verschickt Einladungen, „Passwort vergessen“, Erinnerungen und Mitteilungen per Mail. Ohne Mailversand startet es im Betrieb nicht.

- **Absender:** ein eigenes Postfach des Vereins, z. B. `openhockey@verein.example`. Bei Microsoft 365 reicht ein freigegebenes Postfach, das braucht keine eigene Lizenz.
- **Microsoft 365 (auch Business Basic):** über Microsoft Graph oder SMTP mit App-Token, beides ohne Passwort. SMTP mit Benutzer und Passwort schaltet Microsoft ab Ende Januar 2027 schrittweise ab. Einrichtung in [Betrieb.md, Mail](Betrieb.md#mail).
- **Andere Anbieter oder eigener Mailserver:** SMTP mit Benutzer und Passwort über `SMTP_URL`. Der Server muss verschlüsselt annehmen (STARTTLS oder `smtps://`) und ein gültiges Zertifikat haben.
- **Zustellung:** SPF, DKIM und DMARC der Domain müssen den Absender erlauben, sonst landen Mails im Spam. Bei Microsoft 365 sind SPF und DKIM für die eigene Domain einmal im Admin Center einzuschalten.
- **Mengen:** Exchange Online lässt je Postfach 30 Mails in der Minute und 10.000 Empfänger am Tag zu. OpenHockey hält die 30 je Minute bei Microsoft 365 von selbst ein (`MAIL_MAX_PER_MINUTE`).

## 5. Sicherung und Überwachung

- **Kopie außer Haus:** ein Speicher an einem anderen Ort (zweiter Server, Speicherbox des Hosters, S3-Bucket), erreichbar mit restic, siehe [Betrieb.md, Kopie außer Haus](Betrieb.md#kopie-außer-haus). Die nächtliche Sicherung auf demselben Server schützt nicht vor dem Ausfall des Servers.
- **Überwachung:** ein Uptime-Dienst auf einem anderen Rechner, der `https://<Domain>/api/health` alle 5 Minuten prüft und eine Person benachrichtigt.

- **Verschlüsselte Sicherungen:** Schlüsselpaar mit `age`, der geheime Teil an zwei Orten außerhalb des Servers ([Anleitung](Betrieb.md#sicherungen-verschlüsseln)). Pflicht vor Bereichen mit sensiblen Daten.
- **Verschlüsselte Platte (LUKS):** Pflicht vor Bereichen mit sensiblen Daten (Gesundheit, Wellness, Belastung, Fitnessdaten, Körper- und Vitalwerte). Lässt sich nur beim Aufsetzen des Servers bequem einrichten, also vorher entscheiden. Nach jedem Neustart muss jemand das Passwort eingeben, der Hoster braucht dafür eine Konsole im Browser oder SSH beim Start ([Einzelheiten](Betrieb.md#platte-verschlüsseln)).

## 6. Personen und Pflichten

- **Betreuer:** mindestens eine Person, besser zwei, die Updates einspielt, Sicherungen prüft und Alarme bekommt.
- **Admin im Verein:** mindestens eine Person mit der Rolle Admin in OpenHockey (legt Teams, Personen und Rechte an).
- **Hoster in der EU:** Standort des Servers und des Speichers möglichst in der EU. Der Hoster ist Auftragsverarbeiter: Vertrag nach Art. 28 DSGVO schließen (bieten die meisten Hoster online an) und in [Dienstleister](datenschutz/Dienstleister.md) eintragen. Dasselbe gilt für Microsoft 365, wenn darüber Mails gehen.
- **Betreibt jemand anderes OpenHockey für den Verein** (z. B. ein Mitglied auf eigenem Server), ist diese Person Auftragsverarbeiter und braucht ebenfalls einen Vertrag nach Art. 28 DSGVO mit dem Verein.
- **Impressum und Datenschutzerklärung** des Vereins als `https`-Adressen (`IMPRINT_URL`, `PRIVACY_URL`).

## 7. Kurz-Checkliste vor dem Kauf

- [ ] Server mit 2 vCPU, 4 GB RAM, 40 GB SSD (mit Video 4 vCPU, 8 GB, ab 120 GB) in der EU, Vertrag zur Auftragsverarbeitung
- [ ] Domain mit DNS-Eintrag auf den Server
- [ ] Ports 80/443 von außen offen, ausgehend 443, 80 und 587 erlaubt
- [ ] Absender-Postfach (bei Microsoft 365 freigegebenes Postfach) und Zugang zum Admin Center bzw. zu Entra ID für die App-Registrierung
- [ ] Ziel für die Kopie außer Haus
- [ ] Falls sensible Bereiche geplant sind: Server mit verschlüsselter Platte (LUKS), eigenes Installationsabbild oder Konsole beim Hoster
- [ ] Uptime-Dienst auf einem anderen Rechner
- [ ] Zwei Personen, die den Server betreuen

Danach weiter mit [Betrieb.md](Betrieb.md).
