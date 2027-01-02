#!/usr/bin/env bash
# Aktualisiert OpenHockey auf eine Version (Git-Tag), mit Sicherung direkt davor.
# Aufruf im Verzeichnis mit docker-compose.yml: scripts/update.sh <tag>   (Beispiel: scripts/update.sh v0.14.1)
# Migrationen laufen nur vorwärts. Geht etwas schief, nennt das Skript die Sicherung und die Befehle zum Zurückgehen.
# Es spielt nichts automatisch zurück: das löscht alles seit der Sicherung, das entscheidet ein Mensch.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib.sh

# Alles in einer Funktion: bash liest sie vollständig ein, bevor `git checkout` diese Datei austauscht.
main() {
tag=${1:-}
[ -n "$tag" ] || die "Aufruf: scripts/update.sh <tag>  (vorhandene Versionen: git tag --list)"
{ git diff --quiet && git diff --cached --quiet; } || die "Es gibt lokale Änderungen im Arbeitsverzeichnis. Bitte erst sichern oder zurücksetzen (git status)."
old=$(git describe --tags --always)
warn_open_port

echo "Sichere die Datenbank vor dem Update ..."
backup=$(scripts/backup-now.sh | tail -n 1)
echo "Sicherung: $backup"

rollback_hint() {
  echo "" >&2
  echo "Das Update auf $tag ist fehlgeschlagen. Protokolle: docker compose logs --tail 200 migrate api web" >&2
  echo "Zurück zur vorherigen Version ($old):" >&2
  echo "  git checkout $old && GIT_COMMIT=\$(git rev-parse --short=7 HEAD) docker compose up -d --build" >&2
  echo "Falls die Migration die Datenbank schon verändert hat, zusätzlich die Sicherung von eben einspielen:" >&2
  case "$backup" in
    *.age) echo "  scripts/restore.sh $backup --identity <schlüsseldatei>" >&2 ;;
    *) echo "  scripts/restore.sh $backup" >&2 ;;
  esac
  echo "(Die Datei liegt 24 Stunden unter last/, danach als Tagessicherung unter daily/.)" >&2
}
trap 'rollback_hint' ERR

git fetch --tags --quiet
git checkout --quiet "refs/tags/$tag" 2>/dev/null || { trap - ERR; die "Version $tag nicht gefunden (git tag --list). Es wurde nichts verändert außer der Sicherung."; }
want=$(tr -d '[:space:]' < VERSION)
echo "Baue Version $want ..."
GIT_COMMIT=$(git rev-parse --short=7 HEAD) docker compose build
docker compose up -d
echo "Warte auf die neue Version (höchstens 3 Minuten) ..."
for _ in $(seq 1 90); do
  if grep -q "\"version\":\"$want\"" <<<"$(curl -fsS http://127.0.0.1:3001/health 2>/dev/null)"; then
    trap - ERR
    echo "Update auf $tag abgeschlossen (Version $want läuft)."
    exit 0
  fi
  sleep 2
done
false # löst den Hinweis zum Zurückgehen aus
}
main "$@"
