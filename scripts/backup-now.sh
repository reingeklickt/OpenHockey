#!/usr/bin/env bash
# Sofort sichern (zusätzlich zur nächtlichen Sicherung), z. B. vor einem Update. Gibt den Pfad der neuen Datei aus (letzte Zeile).
# Aufruf im Verzeichnis mit docker-compose.yml: scripts/backup-now.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

# Here-String statt Pipe: mit pipefail zählt sonst auch der Abbruch von docker, wenn grep -q nach dem ersten Treffer aufhört.
grep -qx backup <<<"$(docker compose ps --status running --services)" || die "Der Dienst \"backup\" läuft nicht. Erst: docker compose up -d"
# umask ausdrücklich: `docker compose exec` läuft mit umask 0000, die Datei wäre sonst für alle lesbar und schreibbar.
docker compose exec -T backup bash -c 'umask 077 && exec /backup.sh' >&2 || die "Sicherung fehlgeschlagen (Ausgabe oben)."
name=$(docker compose exec -T backup sh -c 'ls -t /backups/last/openhockey-[0-9]*.sql.gz 2>/dev/null | head -n 1' | tr -d '\r')
[ -n "$name" ] || die "Keine Sicherungsdatei gefunden."
docker compose exec -T backup sh -c "test -s '$name' && gzip -t '$name'" || die "Sicherungsdatei $name ist leer oder beschädigt."
# Löschlisten früherer Wiederherstellungen (scripts/restore.sh) sind überflüssig, sobald keine Sicherung mehr so alt sein kann.
docker compose exec -T backup sh -c '
  [ -d /backups/pending/erledigt ] || exit 0
  # Längste der drei Aufbewahrungen in Tagen, plus ein Monat Reserve.
  keep=$BACKUP_KEEP_DAYS
  for d in $((BACKUP_KEEP_WEEKS * 7)) $((BACKUP_KEEP_MONTHS * 31)); do [ "$d" -le "$keep" ] || keep=$d; done
  find /backups/pending/erledigt -name "erasures-*.jsonl" -mtime "+$((keep + 31))" -delete' >&2 \
  || echo "Warnung: Alte Löschlisten unter pending/erledigt konnten nicht aufgeräumt werden." >&2
echo "Sicherung erstellt:" >&2
echo "$(backup_dir)/last/$(basename "$name")"
