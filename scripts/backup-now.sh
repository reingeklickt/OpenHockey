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
# Die Endung kennt der Dienst selbst: .sql.gz oder, mit BACKUP_AGE_RECIPIENT, .sql.gz.age.
# shellcheck disable=SC2016 # $BACKUP_SUFFIX gehört der Shell im Container
name=$(docker compose exec -T backup sh -c 'ls -t /backups/last/openhockey-[0-9]*"${BACKUP_SUFFIX:-.sql.gz}" 2>/dev/null | head -n 1' | tr -d '\r')
[ -n "$name" ] || die "Keine Sicherungsdatei gefunden."
case "$name" in
  # Ohne den geheimen Schlüssel (er liegt nicht auf dem Server) lässt sich nur der Kopf prüfen, nicht der Inhalt.
  *.age) check="[ \"\$(head -c 21 '$name')\" = age-encryption.org/v1 ]" ;;
  *) check="test -s '$name' && gzip -t '$name'"
     if [ -n "$(env_value BACKUP_AGE_RECIPIENT)" ]; then
       echo "Warnung: BACKUP_AGE_RECIPIENT steht in .env, gilt aber noch nicht. Bitte docker compose up -d --build ausführen." >&2
     else
       echo "Hinweis: Diese Sicherung ist nicht verschlüsselt. Einschalten: docs/Betrieb.md, Abschnitt Sicherungen verschlüsseln." >&2
     fi ;;
esac
docker compose exec -T backup sh -c "$check" || die "Sicherungsdatei $name ist leer oder beschädigt."
# Löschlisten früherer Wiederherstellungen (scripts/restore.sh) sind überflüssig, sobald keine Sicherung mehr so alt sein kann.
docker compose exec -T backup sh -c '
  [ -d /backups/pending/erledigt ] || exit 0
  # Längste der drei Aufbewahrungen in Tagen, plus ein Monat Reserve.
  keep=$BACKUP_KEEP_DAYS
  for d in $((BACKUP_KEEP_WEEKS * 7)) $((BACKUP_KEEP_MONTHS * 31)); do [ "$d" -le "$keep" ] || keep=$d; done
  find /backups/pending/erledigt \( -name "erasures-*.jsonl" -o -name "finance-*.jsonl" \) -mtime "+$((keep + 31))" -delete' >&2 \
  || echo "Warnung: Alte Lösch- und Nummernlisten unter pending/erledigt konnten nicht aufgeräumt werden." >&2
echo "Sicherung erstellt:" >&2
echo "$(backup_dir)/last/$(basename "$name")"
