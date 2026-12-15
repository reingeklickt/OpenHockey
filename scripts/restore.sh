#!/usr/bin/env bash
# Stellt die Datenbank aus einer Sicherung (.sql.gz) wieder her. ALLES seit dieser Sicherung geht verloren.
# Aufruf im Verzeichnis mit docker-compose.yml: scripts/restore.sh <datei> [--yes]
#   --yes  ohne Rückfrage (nur für automatische Tests)
# Ablauf: Datei prüfen (bevor irgendetwas gelöscht wird), api/web/backup stoppen, Datenbank leer neu anlegen, einspielen
# (Abbruch beim ersten Fehler), Migrationen auf den Stand des Codes bringen, alles wieder starten.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

file=""; yes=0
for a in "$@"; do
  case "$a" in
    --yes) yes=1 ;;
    -*) die "Unbekannte Option: $a" ;;
    *) [ -z "$file" ] || die "Nur eine Datei angeben."; file=$a ;;
  esac
done
[ -n "$file" ] || die "Aufruf: scripts/restore.sh <sicherung.sql.gz> [--yes]"
# Echte Datei auflösen (die Sicherung legt "latest" als Verweis an).
real=$(readlink -f -- "$file" 2>/dev/null || true)
# Ohne Leserecht auf den Ordner (Sicherungen sind 700/600, Aufruf ohne sudo) gelingt das nicht: dann nur den Ordner auflösen.
# Ob die Datei existiert, prüft der Container unten; einen Verweis innerhalb des Ordners folgt er dort selbst.
[ -n "$real" ] || real="$(realpath -m -- "$(dirname -- "$file")")/$(basename -- "$file")"
dir=$(dirname -- "$real"); base=$(basename -- "$real")
[ -d "$dir" ] || die "Ordner nicht gefunden: $dir"
case "$base" in *.sql.gz) ;; *) die "Erwartet wird eine Sicherung *.sql.gz: $file" ;; esac

# Gelesen wird über einen Container (Docker darf den Sicherungsordner lesen, auch wenn er nur root gehört).
# Der Dateiname geht als Umgebungsvariable hinein, nie in den Befehlstext (Sonderzeichen im Namen).
# stdin bleibt zu (< /dev/null): sonst verschluckt "docker compose run -T" eine per Pipe übergebene Bestätigung
# (echo WIEDERHERSTELLEN | scripts/restore.sh …), und die Rückfrage unten liest nur noch eine leere Zeile.
in_backup() { docker compose run --rm --no-deps -T -v "$dir:/restore:ro" -e RESTORE_FILE="/restore/$base" --entrypoint "$1" backup "${@:2}" < /dev/null; }
in_backup sh -c 'test -s "$RESTORE_FILE" && gzip -t "$RESTORE_FILE" && zcat "$RESTORE_FILE" | grep -q "PostgreSQL database dump complete"' \
  || die "Datei fehlt, ist leer, beschädigt oder keine vollständige Sicherung: $real. Es wurde nichts verändert."

if [ "$yes" -ne 1 ]; then
  echo "ACHTUNG: Die Datenbank wird gelöscht und aus $real wiederhergestellt."
  echo "Alles, was seit dieser Sicherung eingetragen wurde, geht verloren. OpenHockey ist währenddessen nicht erreichbar."
  # read -p zeigt die Frage nur am Terminal; per Pipe erscheint sie hier ausdrücklich.
  printf 'Zum Fortfahren WIEDERHERSTELLEN eingeben: '
  answer=""; read -r answer || true
  [ -t 0 ] || echo "$answer"
  [ "$answer" = "WIEDERHERSTELLEN" ] || die "Abgebrochen (Eingabe war nicht WIEDERHERSTELLEN). Es wurde nichts verändert."
fi

echo "Stoppe api, web und backup ..."
docker compose stop api web backup
docker compose up -d --wait db
echo "Lege die Datenbank leer neu an ..."
docker compose exec -T db dropdb -U openhockey --force --if-exists openhockey
docker compose exec -T db createdb -U openhockey -O openhockey openhockey
echo "Spiele $base ein ..."
in_backup sh -c 'gunzip -c "$RESTORE_FILE"' | docker compose exec -T db psql -U openhockey -d openhockey -v ON_ERROR_STOP=1 -q -o /dev/null \
  || die "Einspielen fehlgeschlagen. Die Datenbank ist unvollständig. Nicht starten; Ursache prüfen und erneut wiederherstellen."
echo "Bringe das Datenbankschema auf den Stand des Codes ..."
docker compose run --rm migrate < /dev/null
echo "Starte OpenHockey und warte, bis alle Dienste bereit sind ..."
# Dienste ausdrücklich nennen (wie im Smoke-Test): "migrate" ist einmalig und beendet sich, das soll --wait nicht als Fehler werten.
docker compose up -d --wait --wait-timeout 300 api web backup \
  || die "Die Datenbank ist wiederhergestellt, aber nicht alle Dienste sind bereit. Prüfen mit: docker compose ps und docker compose logs api web"
echo "Wiederherstellung abgeschlossen, OpenHockey ist wieder erreichbar."
