#!/usr/bin/env bash
# Stellt die Datenbank aus einer Sicherung (.sql.gz) wieder her. ALLES seit dieser Sicherung geht verloren, außer Löschungen und
# Widerrufen: die werden nachgeholt, sonst wären gelöschte Personen und Gesundheitsdaten wieder da.
# Aufruf im Verzeichnis mit docker-compose.yml: scripts/restore.sh <datei> [--yes] [--ohne-loeschliste]
#   --yes               ohne Rückfrage zum Einspielen (nur für automatische Tests)
#   --ohne-loeschliste  auch dann einspielen, wenn es keine Löschliste gibt (neuer Server, Datenbank kaputt), ohne zweite Rückfrage
# Ablauf: Datei prüfen (bevor irgendetwas gelöscht wird), api/web/backup stoppen, Löschliste aus der laufenden Datenbank schreiben
# (<Sicherungsordner>/pending, nur IDs), Datenbank leer neu anlegen, einspielen (Abbruch beim ersten Fehler), Migrationen auf den
# Stand des Codes bringen, Löschungen nachholen, alles wieder starten. Bricht es unterwegs ab: einfach erneut aufrufen, die
# Löschliste bleibt liegen. Nach dem Erfolg kommt sie nach pending/erledigt und gilt für weitere Wiederherstellungen mit, bis die
# Rotation der Sicherungen durch ist (aufgeräumt von scripts/backup-now.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

file=""; yes=0; without_list=0
for a in "$@"; do
  case "$a" in
    --yes) yes=1 ;;
    --ohne-loeschliste) without_list=1 ;;
    -*) die "Unbekannte Option: $a" ;;
    *) [ -z "$file" ] || die "Nur eine Datei angeben."; file=$a ;;
  esac
done
[ -n "$file" ] || die "Aufruf: scripts/restore.sh <sicherung.sql.gz> [--yes] [--ohne-loeschliste]"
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
# Kann der installierte Stand Löschungen nachholen? Auch das vor dem Löschen prüfen.
docker compose run --rm --no-deps -T --entrypoint test api -f src/erasures-apply.ts < /dev/null \
  || die "Das API-Image passt nicht zu diesem Skript. Erst: docker compose build. Es wurde nichts verändert."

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

# Löschliste: im Sicherungsordner (gehört root, daher über den Container), 600/700. Vorhandene Listen eines abgebrochenen Versuchs
# bleiben liegen und werden mit angewendet, nie überschrieben: nach dem Löschen wäre eine neue Liste leer.
in_pending() { docker compose run --rm --no-deps -T --entrypoint sh backup -c "umask 077 && mkdir -p /backups/pending && cd /backups/pending && $1"; }
psql_db() { docker compose exec -T db psql -U openhockey -d openhockey -v ON_ERROR_STOP=1 -qtA "$@"; }
# Eine leere Datenbank (neuer Server, abgebrochener Versuch) hat keine Löschungen zu melden und zählt nicht als Liste.
if [ "$(psql_db -c 'select exists (select 1 from clubs)' < /dev/null 2>/dev/null || true)" = "t" ]; then
  echo "Schreibe die Löschliste (nur IDs) ..."
  list="erasures-$(date -u +%Y%m%dT%H%M%SZ)-$$.jsonl"
  # Erst unter anderem Namen, dann umbenennen: eine abgeschnittene Liste darf nie als vollständig gelten.
  psql_db < scripts/erasures-export.sql | in_pending "cat > '$list.tmp' && tail -n 1 '$list.tmp' | grep -q '\"end\"' && mv '$list.tmp' '$list'" \
    || die "Die Löschliste konnte nicht geschrieben werden. Die Datenbank ist unverändert, api, web und backup sind gestoppt (starten: docker compose up -d)."
fi
lists=$(in_pending "ls erasures-*.jsonl 2>/dev/null || true" < /dev/null | tr -d '\r')
if [ -z "$lists" ] && [ "$without_list" -ne 1 ]; then
  echo "ACHTUNG: Die alte Datenbank ist leer oder nicht lesbar, und es gibt keine Löschliste. Wer seit der Sicherung gelöscht wurde"
  echo "oder eine Einwilligung widerrufen hat, ist nach dem Einspielen mit allen Daten wieder da. Das muss danach von Hand wiederholt"
  echo "werden (docs/Betrieb.md, Wiederherstellen). Auf einem neuen Server ist diese Meldung normal."
  printf 'Zum Fortfahren OHNE-LOESCHLISTE eingeben: '
  answer=""; read -r answer || true
  [ -t 0 ] || echo "$answer"
  [ "$answer" = "OHNE-LOESCHLISTE" ] || die "Abgebrochen. Die Datenbank ist unverändert, api, web und backup sind gestoppt (starten: docker compose up -d)."
fi

echo "Lege die Datenbank leer neu an ..."
docker compose exec -T db dropdb -U openhockey --force --if-exists openhockey
docker compose exec -T db createdb -U openhockey -O openhockey openhockey
echo "Spiele $base ein ..."
in_backup sh -c 'gunzip -c "$RESTORE_FILE"' | docker compose exec -T db psql -U openhockey -d openhockey -v ON_ERROR_STOP=1 -q -o /dev/null \
  || die "Einspielen fehlgeschlagen. Die Datenbank ist unvollständig. Nicht starten; Ursache prüfen und erneut wiederherstellen."
echo "Bringe das Datenbankschema auf den Stand des Codes ..."
docker compose run --rm migrate < /dev/null
if [ -n "$lists" ] || [ -n "$(in_pending 'ls erledigt/erasures-*.jsonl 2>/dev/null || true' < /dev/null)" ]; then
  echo "Hole Löschungen und Widerrufe nach ..."
  # Vor dem Start der API: sonst wären gelöschte Daten kurz wieder sichtbar.
  # Auch die Listen früherer Wiederherstellungen: Diese Sicherung kann etwas enthalten, das in der damals eingespielten noch fehlte.
  # shellcheck disable=SC2016 # $f gehört der Shell im Container
  in_pending 'for f in erasures-*.jsonl erledigt/erasures-*.jsonl; do [ ! -e "$f" ] || cat "$f" || exit 1; done' < /dev/null | docker compose run --rm --no-deps -T api pnpm --silent erasures:apply \
    || die "Löschungen konnten nicht nachgeholt werden. OpenHockey bleibt gestoppt, bitte NICHT von Hand starten: gelöschte Daten wären wieder sichtbar. Ursache beheben und scripts/restore.sh erneut aufrufen, die Löschliste liegt in $(backup_dir)/pending."
  # shellcheck disable=SC2016 # $f gehört der Shell im Container
  in_pending 'rm -f erasures-*.jsonl.tmp && mkdir -p erledigt && for f in erasures-*.jsonl; do [ ! -e "$f" ] || mv "$f" erledigt/; done' < /dev/null
else
  # Auch ohne Löschliste: Anmeldungen, Links zum Passwort-Setzen und ungesendete Mails aus der Sicherung dürfen nicht wieder gelten.
  docker compose run --rm --no-deps -T api pnpm --silent erasures:apply --ohne-liste < /dev/null \
    || die "Alte Anmeldungen und Links konnten nicht entfernt werden. OpenHockey bleibt gestoppt, bitte NICHT von Hand starten. Ursache beheben und scripts/restore.sh erneut aufrufen."
fi
echo "Starte OpenHockey und warte, bis alle Dienste bereit sind ..."
# Dienste ausdrücklich nennen (wie im Smoke-Test): "migrate" ist einmalig und beendet sich, das soll --wait nicht als Fehler werten.
docker compose up -d --wait --wait-timeout 300 api web backup \
  || die "Die Datenbank ist wiederhergestellt, aber nicht alle Dienste sind bereit. Prüfen mit: docker compose ps und docker compose logs api web"
echo "Wiederherstellung abgeschlossen, OpenHockey ist wieder erreichbar."
