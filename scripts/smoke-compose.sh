#!/usr/bin/env bash
# Smoke-Test für `docker compose up --build`: baut alle Images, startet den Stack wie in der Doku beschrieben,
# legt den Dummy-Verein an und prüft Anmeldung und Mailversand über den echten Weg (Web-Proxy → API → Datenbank → SMTP).
# Läuft in der CI, lokal mit: scripts/smoke-compose.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME=openhockey-smoke
WEB=http://localhost:3000
MAILPIT=http://localhost:8025

[ ! -e .env ] || { echo "Abbruch: .env existiert bereits und würde überschrieben. Bitte zuerst sichern oder verschieben." >&2; exit 1; }

cat > .env <<ENV
POSTGRES_PASSWORD=smoke-test-passwort
APP_SECRET=smoke-test-secret-smoke-test-secret
WEB_URL=https://localhost:3000
SMTP_URL=smtp://mailpit:1025
ENV

cleanup() { status=$?; if [ $status -ne 0 ]; then docker compose --profile dev logs --no-color | tail -n 200; fi; docker compose --profile dev down -v >/dev/null 2>&1 || true; rm -f .env; exit $status; }
trap cleanup EXIT

docker compose --profile dev up --build -d --wait --wait-timeout 300 api web mailpit
docker compose --profile dev ps

# Dummy-Verein anlegen (Seed ist in Produktion gesperrt, hier ausdrücklich erlaubt).
docker compose run --rm -e ALLOW_SEED=1 migrate pnpm --filter @openhockey/db seed

wait_for() { # url
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "$1" && return 0; sleep 2; done
  echo "Nicht erreichbar: $1" >&2; return 1
}
wait_for "$WEB/"

# 1. Anmeldung über den Web-Proxy (Origin muss zu WEB_URL passen)
jar=$(mktemp)
code=$(curl -sS -o /dev/null -w '%{http_code}' -D "$jar" -X POST "$WEB/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H 'Origin: https://localhost:3000' \
  -d '{"email":"eltern@dummy.test","password":"dummy-passwort"}')
[ "$code" = "200" ] || { echo "Anmeldung: HTTP $code (erwartet 200)"; cat "$jar"; exit 1; }
cookie=$(grep -i '^set-cookie:' "$jar" | sed -E 's/^[^:]+: *([^;]+);.*/\1/' | paste -sd'; ' -)
[ -n "$cookie" ] || { echo "Kein Sitzungs-Cookie erhalten"; exit 1; }

# 2. Geschützte Daten über Proxy → API → Datenbank
me=$(curl -fsS "$WEB/api/me" -H "Cookie: $cookie")
echo "$me" | grep -q '"Petra Elternteil"' || { echo "/me ohne erwarteten Nutzer: $me"; exit 1; }
curl -fsS "$WEB/api/me/events" -H "Cookie: $cookie" >/dev/null

# 3. Falsches Passwort wird abgelehnt
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$WEB/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H 'Origin: https://localhost:3000' \
  -d '{"email":"eltern@dummy.test","password":"falsch-falsch-falsch"}')
[ "$code" = "401" ] || { echo "Falsches Passwort: HTTP $code (erwartet 401)"; exit 1; }

# 4. Ohne Anmeldung kein Zugriff
code=$(curl -sS -o /dev/null -w '%{http_code}' "$WEB/api/me")
[ "$code" = "401" ] || { echo "/me ohne Sitzung: HTTP $code (erwartet 401)"; exit 1; }

# 5. Passwort vergessen: Mail kommt per SMTP bei Mailpit an
curl -fsS -X POST "$WEB/api/auth/request-password-reset" -H 'content-type: application/json' -H 'Origin: https://localhost:3000' \
  -d '{"email":"eltern1@dummy.test","redirectTo":"https://localhost:3000/reset"}' >/dev/null
for _ in $(seq 1 30); do
  curl -fsS "$MAILPIT/api/v1/messages" | grep -q 'Passwort zur' && { echo "Smoke-Test bestanden."; exit 0; }
  sleep 1
done
echo "Keine Reset-Mail bei Mailpit angekommen"; exit 1
