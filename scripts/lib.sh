#!/usr/bin/env bash
# Prüfung: shellcheck -x scripts/*.sh docker/backup/* (läuft auch in der CI)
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

# Wert einer Variable aus .env (letzte Zeile gewinnt, ohne Anführungszeichen), leer wenn nicht gesetzt.
env_value() { if [ -f .env ]; then sed -n "s/^$1=//p" .env | tail -n 1 | tr -d "\"' \r"; fi; }

# Ältere .env-Dateien enthalten WEB_PORT=3000: die Web-App ist dann ohne TLS von überall erreichbar, am Proxy vorbei.
warn_open_port() {
  local port url
  port=${WEB_PORT:-$(env_value WEB_PORT)}; url=${WEB_URL:-$(env_value WEB_URL)}
  case "$url" in https://*) ;; *) return 0 ;; esac
  case "$port" in
    0.0.0.0:*|"[::]:"*) ;;
    ""|*:*) return 0 ;;
  esac
  echo "Warnung: WEB_PORT=$port in .env macht die Web-App ohne TLS von außen erreichbar, am Proxy vorbei." >&2
  echo "  Läuft der Proxy auf diesem Server: WEB_PORT=127.0.0.1:3000 eintragen und docker compose up -d ausführen." >&2
}

die() { echo "Fehler: $*" >&2; exit 1; }
