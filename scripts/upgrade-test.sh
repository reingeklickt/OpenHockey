#!/usr/bin/env bash
# #457: Update einer älteren Datenbank, auch mit Unterbrechung, und Einspielen einer verschlüsselten alten Sicherung. Läuft in der CI (Job „upgrade“).
# Aufruf: TEST_DATABASE_URL=postgres://oh:oh@localhost:5432/openhockey_test scripts/upgrade-test.sh
# Braucht psql, pg_dump (Hauptversion wie der Server, sonst lässt sich die Sicherung nicht einspielen), age, pnpm und die Tags der alten Versionen (fehlen sie, holt das Skript sie).
# Legt auf diesem Server nur Datenbanken openhockey_upgrade_* an und löscht sie am Ende. Nur erfundene Daten, Wegwerf-Schlüssel, kein Mailversand.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

OLD=v0.12.1     # letzte Migration 0058
BEFORE=v0.13.0  # letzte Migration 0064, letzte Version vor 0066_vereinskonto
[ -n "${TEST_DATABASE_URL:-}" ] || die "TEST_DATABASE_URL fehlt (siehe README, Tests)."
for tool in psql pg_dump age age-keygen pnpm; do command -v "$tool" > /dev/null || die "$tool fehlt."; done

base=${TEST_DATABASE_URL%/*}
server=$(psql "$base/postgres" -qtAc "select current_setting('server_version_num')::int / 10000")
dump=$(pg_dump --version | grep -oE '[0-9]+' | head -n 1)
[ "$server" = "$dump" ] || die "pg_dump $dump passt nicht zum Server $server. Nötig ist dieselbe Hauptversion, wie im Betrieb."
work=$(mktemp -d)
drop_all() {
  local db
  for db in $(psql "$base/postgres" -qtAc "select datname from pg_database where datname ~ '^openhockey_upgrade_[a-z0-9_]+$'"); do
    psql "$base/postgres" -qc "drop database if exists $db with (force)"
  done
}
trap 'rm -rf -- "$work"; drop_all' EXIT
drop_all

for tag in "$OLD" "$BEFORE"; do
  git rev-parse -q --verify "refs/tags/$tag" > /dev/null || git fetch -q --depth=1 origin "refs/tags/$tag:refs/tags/$tag"
  mkdir "$work/$tag"
  git archive "$tag" | tar -x -C "$work/$tag"
  echo "Installiere $tag ($(git rev-parse --short=7 "$tag^{commit}")) ..."
  (cd "$work/$tag" && pnpm install --frozen-lockfile --prefer-offline --silent --filter '@openhockey/api...')
  mkdir "$work/$tag/apps/api/upgrade"
  cp apps/api/upgrade/old-data.ts "$work/$tag/apps/api/upgrade/"
done
old() { # version datenbank befehl…
  (cd "$work/$1/apps/api" && DATABASE_URL="$base/openhockey_upgrade_$2" node --import tsx upgrade/old-data.ts "${@:3}")
}
create() { psql "$base/postgres" -qc "create database openhockey_upgrade_$1 ${2:+template openhockey_upgrade_$2}"; }

echo "Lege den erfundenen Bestand mit dem Code von $OLD und $BEFORE an ..."
create v0121; old "$OLD" v0121 seed > "$work/v0121.json"
create v0130; old "$BEFORE" v0130 seed > "$work/v0130.json"
# #449: Nach „Zurück auf die alte Version“ anonymisiert der Verein mit einem Stand, der Pass und Karriere nicht kennt.
create zurueck v0130; old "$OLD" zurueck erase Finn > /dev/null
cp "$work/v0130.json" "$work/zurueck.json"

report="$work/protokoll.md"
status=0
UPGRADE_WORK="$work" UPGRADE_BASE_URL="$base" pnpm --filter @openhockey/api exec vitest run --config upgrade/vitest.config.ts || status=$?
if [ -f "$report" ]; then
  cat "$report"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || cat "$report" >> "$GITHUB_STEP_SUMMARY"
fi
exit "$status"
