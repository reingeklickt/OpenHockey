#!/usr/bin/env bash
# Gemeinsame Hilfen für smoke-compose.sh, backup-now.sh, restore.sh und update.sh. Wird per `source` eingebunden.

# Wartet, bis eine URL mit 2xx antwortet (höchstens $2 Sekunden, Standard 120).
wait_for() { # url [sekunden]
  local url=$1 max=${2:-120} waited=0
  until curl -fsS -o /dev/null "$url"; do
    waited=$((waited + 2))
    if [ "$waited" -ge "$max" ]; then echo "Nicht erreichbar nach ${max} s: $url" >&2; return 1; fi
    sleep 2
  done
}

# Sicherungsordner auf dem Host: BACKUP_DIR aus der Umgebung, sonst aus .env, sonst ./backups (wie im Compose).
backup_dir() {
  local dir=${BACKUP_DIR:-}
  if [ -z "$dir" ] && [ -f .env ]; then dir=$(sed -n 's/^BACKUP_DIR=//p' .env | tail -n 1); fi
  echo "${dir:-./backups}"
}

die() { echo "Fehler: $*" >&2; exit 1; }
