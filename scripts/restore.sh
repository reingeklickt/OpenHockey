#!/usr/bin/env bash
# Stellt die Datenbank aus einer Sicherung (.sql.gz oder .sql.gz.age) wieder her. ALLES seit dieser Sicherung geht verloren, außer Löschungen und
# Widerrufen: die werden nachgeholt, sonst wären gelöschte Personen und Gesundheitsdaten wieder da.
# Aufruf im Verzeichnis mit docker-compose.yml: scripts/restore.sh <datei> [--identity <schlüsseldatei>] [--yes] [--ohne-loeschliste]
#   --identity <datei>  geheimer age-Schlüssel für eine verschlüsselte Sicherung (.age); wird nur gelesen, nie kopiert
#   --yes               ohne Rückfrage zum Einspielen (nur für automatische Tests)
#   --ohne-loeschliste  auch dann einspielen, wenn es keine Löschliste gibt (neuer Server, Datenbank kaputt), ohne zweite Rückfrage
# Ablauf: Datei prüfen (bevor irgendetwas gelöscht wird), api/web/backup stoppen, Löschliste aus der laufenden Datenbank schreiben
# (<Sicherungsordner>/pending, nur IDs) und die Nummernliste der Finanzen (nur Nummern, Datum, Betrag), Datenbank leer neu anlegen, einspielen (Abbruch beim ersten Fehler), Migrationen auf den
# Stand des Codes bringen, Löschungen nachholen, alles wieder starten. Bricht es unterwegs ab: einfach erneut aufrufen, die
# Löschliste bleibt liegen. Nach dem Erfolg kommt sie nach pending/erledigt und gilt für weitere Wiederherstellungen mit, bis die
# Rotation der Sicherungen durch ist (aufgeräumt von scripts/backup-now.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

file=""; key=""; yes=0; without_list=0; want_key=0
for a in "$@"; do
  if [ "$want_key" -eq 1 ]; then key=$a; want_key=0; continue; fi
  case "$a" in
    --identity) want_key=1 ;;
    --identity=*) key=${a#--identity=} ;;
    --yes) yes=1 ;;
    --ohne-loeschliste) without_list=1 ;;
    -*) die "Unbekannte Option: $a" ;;
    *) [ -z "$file" ] || die "Nur eine Datei angeben."; file=$a ;;
  esac
done
[ -n "$file" ] || die "Aufruf: scripts/restore.sh <sicherung.sql.gz[.age]> [--identity <schlüsseldatei>] [--yes] [--ohne-loeschliste]"
# Echte Datei auflösen (die Sicherung legt "latest" als Verweis an).
real=$(readlink -f -- "$file" 2>/dev/null || true)
# Ohne Leserecht auf den Ordner (Sicherungen sind 700/600, Aufruf ohne sudo) gelingt das nicht: dann nur den Ordner auflösen.
# Ob die Datei existiert, prüft der Container unten; einen Verweis innerhalb des Ordners folgt er dort selbst.
[ -n "$real" ] || real="$(realpath -m -- "$(dirname -- "$file")")/$(basename -- "$file")"
dir=$(dirname -- "$real"); base=$(basename -- "$real")
[ -d "$dir" ] || die "Ordner nicht gefunden: $dir"
[ "$want_key" -eq 0 ] || die "Nach --identity fehlt die Schlüsseldatei."
key_mount=()
case "$base" in
  *.sql.gz) ;;
  *.sql.gz.age)
    [ -n "$key" ] || die "Die Sicherung ist verschlüsselt. Bitte den geheimen Schlüssel angeben: scripts/restore.sh $file --identity <schlüsseldatei>"
    { [ -f "$key" ] && [ -r "$key" ]; } || die "Schlüsseldatei nicht gefunden oder nicht lesbar: $key"
    # Nur lesend in den Container, der die Sicherung liest; der Schlüssel kommt in kein Volume und in keinen Befehlstext.
    key_mount=(-v "$(readlink -f -- "$key"):/run/age-key:ro") ;;
  *) die "Erwartet wird eine Sicherung *.sql.gz oder *.sql.gz.age: $file" ;;
esac

# Gelesen wird über einen Container (Docker darf den Sicherungsordner lesen, auch wenn er nur root gehört).
# Der Dateiname geht als Umgebungsvariable hinein, nie in den Befehlstext (Sonderzeichen im Namen).
# stdin bleibt zu (< /dev/null): sonst verschluckt "docker compose run -T" eine per Pipe übergebene Bestätigung
# (echo WIEDERHERSTELLEN | scripts/restore.sh …), und die Rückfrage unten liest nur noch eine leere Zeile.
in_backup() { docker compose run --rm --no-deps -T -v "$dir:/restore:ro" ${key_mount[@]+"${key_mount[@]}"} -e RESTORE_FILE="/restore/$base" --entrypoint "$1" backup "${@:2}" < /dev/null; }
# Gibt den Inhalt als SQL aus, entschlüsselt bei Bedarf. pipefail: ein Fehler von age oder gunzip muss durchschlagen.
# shellcheck disable=SC2016 # $RESTORE_FILE gehört der Shell im Container
read_sql='set -o pipefail; plain() { case "$RESTORE_FILE" in *.age) age -d -i /run/age-key "$RESTORE_FILE" ;; *) cat "$RESTORE_FILE" ;; esac; }; plain | gunzip -c'
# grep -c statt -q: -q hört beim ersten Treffer auf, dann bliebe ein beschädigtes Ende unbemerkt.
in_backup bash -c "$read_sql | grep -c 'PostgreSQL database dump complete' > /dev/null" \
  || die "Datei fehlt, ist leer, beschädigt oder keine vollständige Sicherung, oder der Schlüssel passt nicht: $real. Es wurde nichts verändert."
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
  # M29: Ohne die Nummern der alten Datenbank vergäbe OpenHockey Rechnungsnummern doppelt.
  numbers="${list/erasures/finance}"
  psql_db < scripts/finance-export.sql | in_pending "cat > '$numbers.tmp' && tail -n 1 '$numbers.tmp' | grep -q '\"end\"' && mv '$numbers.tmp' '$numbers'" \
    || die "Die Nummernliste der Finanzen konnte nicht geschrieben werden. Die Datenbank ist unverändert, api, web und backup sind gestoppt (starten: docker compose up -d)."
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

# M29: Waren die alten Nummern nicht lesbar, hält das eine eigene Liste fest, bevor die Datenbank weg ist. Bricht das Einspielen ab, hielte der
# nächste Aufruf sonst die halb eingespielte Sicherung für die alte Datenbank und vergäbe Rechnungsnummern doppelt.
if [ -z "$(in_pending 'ls finance-*.jsonl 2>/dev/null || true' < /dev/null)" ]; then
  printf '{"type":"begin"}\n{"type":"unknown"}\n{"type":"end"}\n' | in_pending "cat > finance-unbekannt.tmp && mv finance-unbekannt.tmp 'finance-unbekannt-$(date -u +%Y%m%dT%H%M%SZ)-$$.jsonl'" \
    || die "Der Vermerk zum Nummernstand konnte nicht geschrieben werden. Die Datenbank ist unverändert, api, web und backup sind gestoppt (starten: docker compose up -d)."
fi

echo "Lege die Datenbank leer neu an ..."
docker compose exec -T db dropdb -U openhockey --force --if-exists openhockey
docker compose exec -T db createdb -U openhockey -O openhockey openhockey
echo "Spiele $base ein ..."
in_backup bash -c "$read_sql" | docker compose exec -T db psql -U openhockey -d openhockey -v ON_ERROR_STOP=1 -q -o /dev/null \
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
# M29: nach den Löschungen, vor dem Start. Fehlt dem installierten Stand der Befehl (Rückweg auf eine ältere Version), gibt es dort auch keine Finanzen.
if docker compose run --rm --no-deps -T --entrypoint test api -f src/finance-hold.ts < /dev/null; then
  echo "Prüfe die Rechnungsnummern ..."
  hold_failed="Der Nummernstand der Finanzen konnte nicht geprüft werden. OpenHockey bleibt gestoppt, bitte NICHT von Hand starten: Rechnungsnummern könnten doppelt vergeben werden. Ursache beheben und scripts/restore.sh erneut aufrufen, die Nummernliste liegt in $(backup_dir)/pending."
  # shellcheck disable=SC2016 # $f gehört der Shell im Container
  in_pending 'for f in finance-*.jsonl; do cat "$f" || exit 1; done' < /dev/null | docker compose run --rm --no-deps -T api pnpm --silent finance:hold || die "$hold_failed"
  # shellcheck disable=SC2016 # $f gehört der Shell im Container
  in_pending 'rm -f finance-*.tmp && mkdir -p erledigt && for f in finance-*.jsonl; do mv "$f" erledigt/; done' < /dev/null
fi
echo "Starte OpenHockey und warte, bis alle Dienste bereit sind ..."
# Dienste ausdrücklich nennen (wie im Smoke-Test): "migrate" ist einmalig und beendet sich, das soll --wait nicht als Fehler werten.
docker compose up -d --wait --wait-timeout 300 api web backup \
  || die "Die Datenbank ist wiederhergestellt, aber nicht alle Dienste sind bereit. Prüfen mit: docker compose ps und docker compose logs api web"
echo "Wiederherstellung abgeschlossen, OpenHockey ist wieder erreichbar."
