#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8000}"
HOST="${HOST:-127.0.0.1}"
URL="http://${HOST}:${PORT}"
OPEN_BROWSER=1

for arg in "$@"; do
  case "$arg" in
    --no-browser) OPEN_BROWSER=0 ;;
  esac
done

if [ ! -x "${APP_DIR}/.venv/bin/python" ]; then
  echo "Brak środowiska .venv — uruchamiam setup_questdo.sh..."
  "${APP_DIR}/setup_questdo.sh"
fi

if [ ! -f "${APP_DIR}/frontend/dist/index.html" ]; then
  echo "Brak zbudowanego frontendu (frontend/dist) — buduję..."
  (cd "${APP_DIR}/frontend" && npm install && npm run build)
fi

cd "${APP_DIR}/backend"

SERVER_PID=""
cleanup() {
  if [ -n "${SERVER_PID}" ] && kill -0 "${SERVER_PID}" 2>/dev/null; then
    echo ""
    echo "Zatrzymywanie QuestDo..."
    kill "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Uruchamiam QuestDo Local na ${URL} ..."
echo "Baza danych SQLite: ${APP_DIR}/backend/questdo_local.db"
echo "Aby zamknąć serwer, naciśnij Ctrl+C."

PORT="${PORT}" HOST="${HOST}" "${APP_DIR}/.venv/bin/python" main.py &
SERVER_PID=$!

# Czekamy aż serwer odpowie na /health
for _ in $(seq 1 40); do
  if ! kill -0 "${SERVER_PID}" 2>/dev/null; then
    echo "Błąd: serwer backendu nie uruchomił się." >&2
    exit 1
  fi
  if curl -fsS "${URL}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

if [ "${OPEN_BROWSER}" -eq 1 ]; then
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1 &
  fi
fi

echo "QuestDo działa! Otwórz w przeglądarce: ${URL}"
wait "${SERVER_PID}"
