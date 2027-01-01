#!/usr/bin/env bash
# Smoke-Test für `docker compose up --build`: baut alle Images, startet den Stack wie in der Doku beschrieben,
# legt den Dummy-Verein an und prüft Anmeldung und Mailversand über den echten Weg (Web-Proxy → API → Datenbank → SMTP).
# M8: außerdem Health-Checks, Verein anlegen per Befehl, Sicherung, Wiederherstellung und geordnetes Herunterfahren.
# Läuft in der CI, lokal mit: scripts/smoke-compose.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh
export COMPOSE_PROJECT_NAME=openhockey-smoke
WEB=http://localhost:3000
MAILPIT=http://localhost:8025

[ ! -e .env ] || { echo "Abbruch: .env existiert bereits und würde überschrieben. Bitte zuerst sichern oder verschieben." >&2; exit 1; }
BACKUPS=$(mktemp -d)

# TLS-Proxy hier auf freien Ports: 80 und 443 sind auf CI-Rechnern belegt. Im Container bleibt es bei 80/443.
PROXY=https://localhost:18443
OVERRIDE=$(mktemp --suffix=.yml)
cat > "$OVERRIDE" <<YML
services:
  caddy:
    ports: !override ["127.0.0.1:18080:80", "127.0.0.1:18443:443"]
YML
export COMPOSE_FILE=docker-compose.yml:$OVERRIDE

cat > .env <<ENV
POSTGRES_PASSWORD=smoke-test-passwort
APP_SECRET=smoke-test-secret-smoke-test-secret
WEB_URL=https://localhost
SMTP_URL=smtp://mailpit:1025
BACKUP_DIR=$BACKUPS
ENV

cleanup() {
  status=$?
  if [ $status -ne 0 ]; then docker compose --profile dev --profile video --profile tls logs --no-color | tail -n 200; fi
  # Die Sicherungen gehören root (Container); über den Container löschen.
  docker compose run --rm --no-deps -T --entrypoint sh backup -c 'rm -rf /backups/*' >/dev/null 2>&1 || true
  docker compose --profile dev --profile video --profile tls down -v >/dev/null 2>&1 || true
  rm -rf .env "$BACKUPS" "$OVERRIDE" 2>/dev/null || true
  exit $status
}
trap cleanup EXIT

# --wait wartet auf die Health-Checks von db, api (Datenbank + Worker), web und backup.
# v0.9.0: der Video-Dienst (Profil video) startet mit, sonst fällt eine fehlende Einstellung erst beim Betreiber auf.
docker compose --profile dev --profile video --profile tls up --build -d --wait --wait-timeout 300 api web backup mailpit video-worker caddy
docker compose --profile dev --profile video --profile tls ps

wait_for "$WEB/"

# Frische Installation: leer, die Einrichtung ist offen, der Code steht im Protokoll und öffnet die Vorschau des Testvereins.
# Danach weiter mit dem Dummy-Verein, den die Prüfungen unten erwarten.
grep -q '"needed":true' <<<"$(curl -fsS "$WEB/api/first-run")" || { echo "Frische Installation ist nicht leer"; exit 1; }
setup_code=$(docker compose logs --no-color api | sed -n 's/.*Einrichtungscode: \([0-9A-Z-]*\).*/\1/p' | tail -n 1)
[ -n "$setup_code" ] || { echo "Kein Einrichtungscode im Protokoll"; exit 1; }
first_run=$(mktemp)
{ printf '{"code":"%s","apply":false,"file":' "$setup_code"; cat testdaten/testverein.json; printf '}'; } > "$first_run"
preview=$(curl -fsS -X POST "$WEB/api/first-run/test-club" -H 'content-type: application/json' -H 'Origin: https://localhost' --data-binary "@$first_run")
grep -q '"name":"EC Talsee Falken"' <<<"$preview" || { echo "Vorschau des Testvereins fehlgeschlagen"; exit 1; }
rm -f "$first_run"

# Dummy-Verein anlegen (Seed ist in Produktion gesperrt, hier ausdrücklich erlaubt).
docker compose run --rm -e ALLOW_SEED=1 migrate pnpm --filter @openhockey/db seed
grep -q '"needed":false' <<<"$(curl -fsS "$WEB/api/first-run")" || { echo "Einrichtung ist trotz Verein noch offen"; exit 1; }

# 0. Health über den Web-Proxy: Datenbank und Worker ok, Version aus VERSION
health=$(curl -fsS "$WEB/api/health")
grep -q "\"status\":\"ok\",\"version\":\"$(tr -d '[:space:]' < VERSION)\"" <<<"$health" || { echo "Health: $health"; exit 1; }

# 0a. Video-Dienst läuft und bleibt oben (bricht er beim Start ab, startet Docker ihn neu und das Log zeigt den Fehler)
for _ in $(seq 1 30); do grep -q 'Video-Dienst läuft' <<<"$(docker compose logs --no-color video-worker)" && break; sleep 1; done
grep -q 'Video-Dienst läuft' <<<"$(docker compose logs --no-color video-worker)" \
  || { echo "Video-Dienst nicht gestartet:"; docker compose logs --no-color video-worker | tail -n 30; exit 1; }
sleep 3
vw=$(docker compose ps -q video-worker)
[ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$vw")" = "true 0" ] \
  || { echo "Video-Dienst läuft nicht stabil: $(docker inspect -f '{{.State.Status}}, Neustarts {{.RestartCount}}' "$vw")"; exit 1; }

# 0b. Lizenztexte liegen in beiden Images (eigene Lizenz und die der Bibliotheken)
for svc in api web; do
  docker compose exec -T "$svc" sh -c 'test -s /app/LICENSE && grep -q "Lizenz: MIT" /app/THIRD_PARTY_LICENSES.txt' \
    || { echo "Lizenztexte fehlen im Image $svc"; exit 1; }
done

# 1. Anmeldung über den Web-Proxy (Origin muss zu WEB_URL passen)
jar=$(mktemp)
code=$(curl -sS -o /dev/null -w '%{http_code}' -D "$jar" -X POST "$WEB/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H 'Origin: https://localhost' \
  -d '{"email":"eltern@dummy.test","password":"dummy-passwort"}')
[ "$code" = "200" ] || { echo "Anmeldung: HTTP $code (erwartet 200)"; cat "$jar"; exit 1; }
cookie=$(grep -i '^set-cookie:' "$jar" | sed -E 's/^[^:]+: *([^;]+);.*/\1/' | paste -sd'; ' -)
[ -n "$cookie" ] || { echo "Kein Sitzungs-Cookie erhalten"; exit 1; }

# 2. Geschützte Daten über Proxy → API → Datenbank
me=$(curl -fsS "$WEB/api/me" -H "Cookie: $cookie")
grep -q '"Petra Elternteil"' <<<"$me" || { echo "/me ohne erwarteten Nutzer: $me"; exit 1; }
curl -fsS "$WEB/api/me/events" -H "Cookie: $cookie" >/dev/null

# 3. Falsches Passwort wird abgelehnt
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$WEB/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H 'Origin: https://localhost' \
  -d '{"email":"eltern@dummy.test","password":"falsch-falsch-falsch"}')
[ "$code" = "401" ] || { echo "Falsches Passwort: HTTP $code (erwartet 401)"; exit 1; }

# 4. Ohne Anmeldung kein Zugriff
code=$(curl -sS -o /dev/null -w '%{http_code}' "$WEB/api/me")
[ "$code" = "401" ] || { echo "/me ohne Sitzung: HTTP $code (erwartet 401)"; exit 1; }

# 5. Passwort vergessen: Mail kommt per SMTP bei Mailpit an
curl -fsS -X POST "$WEB/api/auth/request-password-reset" -H 'content-type: application/json' -H 'Origin: https://localhost' \
  -d '{"email":"eltern1@dummy.test","redirectTo":"https://localhost/reset"}' >/dev/null
wait_mail() { # text
  for _ in $(seq 1 45); do grep -q "$1" <<<"$(curl -fsS "$MAILPIT/api/v1/messages")" && return 0; sleep 1; done
  echo "Keine Mail mit \"$1\" bei Mailpit angekommen" >&2; return 1
}
wait_mail 'Passwort zur'

psql_q() { docker compose exec -T db psql -U openhockey -d openhockey -tAc "$1"; }

# 5a. Port der Web-App ohne Angabe nur lokal; TLS-Proxy (Profil tls) liefert die App unter WEB_URL, http leitet um
grep -qx '127.0.0.1:3000' <<<"$(docker compose port web 3000)" || { echo "Web-App nicht nur lokal erreichbar: $(docker compose port web 3000)"; exit 1; }
grep -q '"status":"ok"' <<<"$(curl -fsSk "$PROXY/api/health")" || { echo "TLS-Proxy liefert die App nicht"; exit 1; }
[ "$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' http://localhost:18080/)" = "308 https://localhost/" ] || { echo "http wird nicht auf https umgeleitet"; exit 1; }
# Eine vorgetäuschte Client-Adresse kommt nicht durch (Ratenbegrenzung der Anmeldung zählt pro Adresse)
curl -fsSk -o /dev/null -X POST "$PROXY/api/auth/sign-in/email" -H 'content-type: application/json' -H 'Origin: https://localhost' \
  -H 'X-Forwarded-For: 203.0.113.9' -d '{"email":"eltern@dummy.test","password":"dummy-passwort"}'
[ "$(psql_q "select count(*) from sessions where ip_address like '203.0.113.%'")" = "0" ] || { echo "Vorgetäuschte Client-Adresse übernommen"; exit 1; }
# Geheime Schlüssel stehen nicht im Zugriffsprotokoll
curl -sSk -o /dev/null "$PROXY/api/calendar/geheim-abo.ics"; curl -sSk -o /dev/null "$PROXY/reset?token=geheim-token"
curl -sSk -o /dev/null "$PROXY/?next=%2Fkonto%2Fverbinden%3Fcode%3Dgeheim-code%26state%3Dgeheim-state"
access=$(docker compose --profile tls exec -T caddy cat /data/access/openhockey.log)
{ grep -q '/api/calendar/\*\*\*' <<<"$access" && grep -q 'token=\*\*\*' <<<"$access" && grep -q 'next=\*\*\*' <<<"$access" && ! grep -q geheim <<<"$access"; } \
  || { echo "Zugriffsprotokoll nicht geschwärzt:"; echo "$access" | tail -n 3; exit 1; }
# Auch nicht in Fehlermeldungen des Proxys, wenn die Web-App gerade nicht läuft
docker compose stop web
[ "$(curl -sSk -o /dev/null -w '%{http_code}' "$PROXY/reset?token=geheim-token")" = "502" ] || { echo "Ohne Web-App kein 502 vom TLS-Proxy"; exit 1; }
proxylog=$(docker compose --profile tls logs caddy)
{ grep -q 'token=\*\*\*' <<<"$proxylog" && ! grep -q geheim <<<"$proxylog"; } || { echo "Fehlerprotokoll des Proxys nicht geschwärzt"; exit 1; }
docker compose up -d --wait --wait-timeout 180 web

# 6. Verein anlegen per Befehl im Produktionscontainer (NODE_ENV=production), Einladung kommt per SMTP an
docker compose run --rm -T api pnpm club:create --name "Smoke Verein" --admin-email smoke-admin@example.org --admin-name "Smoke Admin"
[ "$(psql_q "select count(*) from clubs where name = 'Smoke Verein'")" = "1" ] || { echo "club:create hat keinen Verein angelegt"; exit 1; }
wait_mail 'Einladung zu Smoke Verein'
# Doppelt ausführen bricht ab und legt nichts an
if docker compose run --rm -T api pnpm club:create --name "Smoke Verein" --admin-email x@example.org --admin-name X; then echo "club:create doppelt ohne --force lief durch"; exit 1; fi
[ "$(psql_q "select count(*) from clubs where name = 'Smoke Verein'")" = "1" ] || { echo "Doppelter Verein angelegt"; exit 1; }

# Altbestand (#446): Eine ältere Version hat anonymisiert und die Notiz am entschiedenen Teamwechsel stehen lassen. Sie steckt damit in der Sicherung.
psql_q "with t as (select id, club_id from teams limit 1),
  p as (insert into players (club_id, first_name, last_name, birth_date, anonymized_at) select club_id, 'Gelöscht', '', '2014-01-01', now() from t returning id)
  insert into transfer_requests (player_id, from_team_id, to_team_id, requested_by, status, decided_at, note)
  select p.id, t.id, t.id, (select id from users limit 1), 'approved', now(), 'Rest-Altbestand' from p, t" >/dev/null
# Ebenso (#456) die E-Mail der früheren Einladung zum eigenen Konto im Protokoll.
psql_q "insert into audit_log (club_id, action, subject) select club_id, 'user:invite', jsonb_build_object('email', 'rest-altbestand@example.org', 'playerSelfId', id) from players where anonymized_at is not null" >/dev/null
[ "$(psql_q "select count(*) from audit_log where subject->>'email' = 'rest-altbestand@example.org'")" = "1" ] || { echo "Altbestand für Einladungen nicht angelegt"; exit 1; }
[ "$(psql_q "select count(*) from transfer_requests where note = 'Rest-Altbestand'")" = "1" ] || { echo "Altbestand für Teamwechsel nicht angelegt"; exit 1; }

# 7. Sicherung: Datei vorhanden, nicht leer, enthält den Migrationsstand (Schema drizzle)
file=$(scripts/backup-now.sh | tail -n 1)
echo "Sicherung: $file"
docker compose run --rm --no-deps -T -v "$BACKUPS:/b:ro" --entrypoint sh backup -c "zcat '/b/last/$(basename "$file")' | grep -q '^CREATE SCHEMA drizzle;'" \
  || { echo "Sicherung ohne Schema drizzle"; exit 1; }
migrations=$(psql_q "select count(*) from drizzle.__drizzle_migrations")

# 8. Nach der Sicherung ändern, wiederherstellen: die Änderung ist weg, Anmeldung geht, keine Migration doppelt
docker compose run --rm -T api pnpm club:create --name "Nach der Sicherung" --admin-email spaeter@example.org --admin-name Später >/dev/null
[ "$(psql_q "select count(*) from clubs where name = 'Nach der Sicherung'")" = "1" ] || { echo "Änderung nach der Sicherung fehlt"; exit 1; }
# Nach der Sicherung gelöscht: ein Spieler (hier per SQL, wie es die API in der Verwaltung tut)
erased=$(psql_q "select p.id from players p where p.first_name = 'Ben' and p.anonymized_at is null limit 1")
[ -n "$erased" ] || { echo "Kein Spieler zum Löschen gefunden"; exit 1; }
psql_q "update players set first_name = 'Gelöscht', last_name = '', anonymized_at = now() where id = '$erased'; insert into audit_log (club_id, action, subject) select club_id, 'privacy:erase', jsonb_build_object('playerId', id) from players where id = '$erased'" >/dev/null
if scripts/restore.sh "$BACKUPS/last/gibt-es-nicht.sql.gz" --yes; then echo "restore.sh mit fehlender Datei lief durch"; exit 1; fi
[ "$(psql_q "select count(*) from clubs where name = 'Nach der Sicherung'")" = "1" ] || { echo "restore.sh mit fehlender Datei hat Daten verändert"; exit 1; }
# Abbruch nach dem Löschen der Datenbank (Einspielen scheitert): die Löschliste bleibt liegen und gilt beim zweiten Versuch
broken=$BACKUPS/kaputt.sql.gz
docker compose run --rm --no-deps -T --entrypoint sh backup -c "umask 077; { echo 'select kaputt;'; echo '-- PostgreSQL database dump complete'; } | gzip > /backups/kaputt.sql.gz"
if scripts/restore.sh "$broken" --yes; then echo "restore.sh mit kaputtem Inhalt lief durch"; exit 1; fi
scripts/restore.sh "$file" --yes
[ "$(psql_q "select first_name from players where id = '$erased'")" = "Gelöscht" ] || { echo "Wiederherstellung: gelöschter Spieler ist wieder da"; exit 1; }
[ "$(psql_q "select count(*) || ' ' || count(note) from transfer_requests where status = 'approved' and player_id in (select id from players where anonymized_at is not null)")" = "1 0" ] || { echo "Wiederherstellung: Notiz am Teamwechsel eines früher anonymisierten Athleten ist noch da"; exit 1; }
[ "$(psql_q "select count(*) || ' ' || count(subject->>'email') from audit_log where action = 'user:invite' and subject->>'playerSelfId' in (select id::text from players where anonymized_at is not null)")" = "1 0" ] || { echo "Wiederherstellung: Einladung eines früher anonymisierten Athleten nennt noch die E-Mail"; exit 1; }
[ "$(psql_q "select count(*) from audit_log where action = 'privacy:erase' and subject->>'playerId' = '$erased'")" = "1" ] || { echo "Wiederherstellung: Nachweis der Löschung fehlt"; exit 1; }
[ "$(psql_q "select count(*) from sessions")" = "0" ] || { echo "Wiederherstellung: alte Sitzungen gelten wieder"; exit 1; }
[ -z "$(docker compose exec -T backup sh -c 'ls /backups/pending | grep -E "erasures|finance"')" ] || { echo "Wiederherstellung: Lösch- oder Nummernliste liegt noch da"; exit 1; }
[ "$(docker compose exec -T backup sh -c 'ls /backups/pending/erledigt | wc -l' | tr -d ' ')" = "2" ] || { echo "Wiederherstellung: Lösch- oder Nummernliste fehlt für weitere Wiederherstellungen"; exit 1; }
# Eine zweite Wiederherstellung wendet auch die frühere Liste an; aufräumen lässt eine frische Liste liegen
psql_q "delete from audit_log where action = 'privacy:erase'; update players set first_name = 'Ben', anonymized_at = null where id = '$erased'" >/dev/null
scripts/backup-now.sh >/dev/null
scripts/restore.sh "$file" --yes
[ "$(psql_q "select first_name from players where id = '$erased'")" = "Gelöscht" ] || { echo "Zweite Wiederherstellung: gelöschter Spieler ist wieder da"; exit 1; }
[ "$(psql_q "select count(*) from clubs where name = 'Nach der Sicherung'")" = "0" ] || { echo "Wiederherstellung: Änderung nach der Sicherung ist noch da"; exit 1; }
[ "$(psql_q "select count(*) from clubs where name = 'Smoke Verein'")" = "1" ] || { echo "Wiederherstellung: Verein aus der Sicherung fehlt"; exit 1; }
[ "$(psql_q "select count(*) from drizzle.__drizzle_migrations")" = "$migrations" ] || { echo "Wiederherstellung: Migrationen doppelt oder fehlend"; exit 1; }
# Neuer Server: leere Datenbank, keine Löschliste. Anmeldungen aus der Sicherung gelten trotzdem nicht wieder
docker compose stop api web
docker compose run --rm --no-deps -T --entrypoint sh backup -c 'rm -rf /backups/pending'
docker compose exec -T db dropdb -U openhockey --force openhockey
docker compose exec -T db createdb -U openhockey -O openhockey openhockey
scripts/restore.sh "$file" --yes --ohne-loeschliste
[ "$(psql_q "select count(*) from sessions")" = "0" ] || { echo "Wiederherstellung ohne Löschliste: alte Sitzungen gelten wieder"; exit 1; }
docker compose --profile dev up -d --wait --wait-timeout 180 api web backup
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$WEB/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H 'Origin: https://localhost' \
  -d '{"email":"eltern@dummy.test","password":"dummy-passwort"}')
[ "$code" = "200" ] || { echo "Anmeldung nach Wiederherstellung: HTTP $code (erwartet 200)"; exit 1; }

# 8a. Verschlüsselte Sicherung (#326): Schlüssel erzeugen, einschalten, danach liegt kein Klartext mehr im Sicherungsordner
in_backups() { docker compose exec -T backup bash -c "$1"; }
keys=$(mktemp -d)
for k in richtig falsch; do docker compose run --rm --no-deps -T --entrypoint age-keygen backup > "$keys/$k" 2>/dev/null; done
# Eine alte Tagessicherung von vor drei Tagen: sie wird verschlüsselt und behält ihr Alter. Eine abgelaufene verschwindet ganz.
in_backups "umask 077; cp -L /backups/last/openhockey-latest.sql.gz /backups/daily/openhockey-20200103.sql.gz && touch -d '3 days ago' /backups/daily/openhockey-20200103.sql.gz \
  && cp /backups/daily/openhockey-20200103.sql.gz /backups/daily/openhockey-20200101.sql.gz && touch -d '30 days ago' /backups/daily/openhockey-20200101.sql.gz"
# Der geheime Schlüssel in .env ist ein Bedienfehler: der Dienst startet nicht und schreibt ihn nicht ins Protokoll
secret=$(grep '^AGE-SECRET-KEY-' "$keys/richtig")
if out=$(docker compose run --rm --no-deps -T -e "BACKUP_AGE_RECIPIENT=$secret" backup 2>&1); then echo "Dienst backup startet mit geheimem Schlüssel"; exit 1; fi
{ grep -q 'öffentliche Schlüssel' <<<"$out" && ! grep -q "$secret" <<<"$out"; } || { echo "Geheimer Schlüssel: falsche Meldung oder im Protokoll"; exit 1; }
echo "BACKUP_AGE_RECIPIENT=$(sed -n 's/^# public key: //p' "$keys/richtig")" >> .env
docker compose up -d --wait --wait-timeout 60 backup
enc=$(scripts/backup-now.sh | tail -n 1)
case "$enc" in *.sql.gz.age) ;; *) echo "Sicherung nicht verschlüsselt: $enc"; exit 1 ;; esac
[ -z "$(in_backups 'find /backups/{last,daily,weekly,monthly} -name "*.sql.gz" -o -name "*.tmp"')" ] || { echo "Klartext oder Reste neben der verschlüsselten Sicherung"; exit 1; }
# shellcheck disable=SC2016 # $f gehört der Shell im Container
[ "$(in_backups 'for f in $(find /backups/{last,daily,weekly,monthly} -type f); do head -c 21 "$f"; echo; done | sort -u')" = "age-encryption.org/v1" ] || { echo "Nicht alle Sicherungen sind verschlüsselt"; exit 1; }
[ "$(in_backups 'find /backups/daily -name "openhockey-202001*" -mtime +1 -mtime -5')" = "/backups/daily/openhockey-20200103.sql.gz.age" ] || { echo "Alte Sicherung fehlt, ist zu neu oder die abgelaufene ist noch da"; exit 1; }
[ -z "$(in_backups 'find /backups/{last,daily,weekly,monthly} -type f ! -perm 600')" ] || { echo "Eine verschlüsselte Sicherung ist für andere lesbar"; exit 1; }
# Ohne und mit falschem Schlüssel bleibt alles, wie es ist; mit dem richtigen geht die Wiederherstellung
docker compose run --rm -T api pnpm club:create --name "Nach age" --admin-email age@example.org --admin-name Age >/dev/null
if scripts/restore.sh "$enc" --yes; then echo "restore.sh ohne Schlüssel lief durch"; exit 1; fi
if scripts/restore.sh "$enc" --identity "$keys/falsch" --yes; then echo "restore.sh mit falschem Schlüssel lief durch"; exit 1; fi
[ "$(psql_q "select count(*) from clubs where name = 'Nach age'")" = "1" ] || { echo "restore.sh ohne passenden Schlüssel hat Daten verändert"; exit 1; }
scripts/restore.sh "$enc" --identity "$keys/richtig" --yes
[ "$(psql_q "select count(*) from clubs where name in ('Nach age', 'Smoke Verein')")" = "1" ] || { echo "Wiederherstellung aus verschlüsselter Sicherung stimmt nicht"; exit 1; }
# Scheitert der Dump, bleibt keine Datei liegen und das Skript meldet den Fehler
before=$(in_backups 'ls /backups/last | wc -l')
docker compose stop db
if scripts/backup-now.sh; then echo "backup-now.sh ohne Datenbank meldet Erfolg"; exit 1; fi
[ "$(in_backups 'ls /backups/last | wc -l')" = "$before" ] || { echo "Abgebrochene Sicherung liegt noch da"; exit 1; }
docker compose --profile dev up -d --wait --wait-timeout 180 db api web backup
rm -rf "$keys"

# 9. Geordnetes Herunterfahren: init + Shutdown-Hooks, kein Warten auf den harten Abbruch nach 10 s.
#    Die Zeitgrenze ist hier das geprüfte Verhalten (Docker bricht nach 10 s hart ab), kein Warten auf ein Signal.
start=$(date +%s)
docker compose stop api
took=$(( $(date +%s) - start ))
[ "$took" -lt 8 ] || { echo "docker compose stop api dauerte ${took} s (erwartet < 8 s)"; exit 1; }

echo "Smoke-Test bestanden."
