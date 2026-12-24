#!/usr/bin/env bash
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8000}"
HOST="${HOST:-127.0.0.1}"
URL="http://${HOST}:${PORT}"

# Jeśli serwer już działa, po prostu otwórz przeglądarkę
if curl -fsS "${URL}/health" >/dev/null 2>&1; then
  /usr/bin/distrobox-enter -n arch -- /usr/bin/thorium-browser-avx2 --app="${URL}" &
  exit 0
fi

# Uruchom serwer w tle (bez terminala)
"${APP_DIR}/start_questdo.sh" --no-browser > /tmp/questdo.log 2>&1 &

# Czekaj aż serwer odpowie
for _ in $(seq 1 40); do
  if curl -fsS "${URL}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

/usr/bin/distrobox-enter -n arch -- /usr/bin/thorium-browser-avx2 --app="${URL}" &
