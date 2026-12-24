#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "=== Instalacja zależności QuestDo (wersja lokalna offline) ==="

if [ ! -d ".venv" ]; then
  echo "[1/3] Tworzenie środowiska Python (.venv)..."
  python3 -m venv .venv
fi

echo "[2/3] Instalacja backendu (fastapi, uvicorn, sqlalchemy)..."
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r backend/requirements.txt

echo "[3/3] Budowanie frontendu..."
cd frontend
npm install
npm run build
cd "$APP_DIR"

echo "=== Gotowe! Możesz uruchomić aplikację poleceniem: ./start_questdo.sh ==="
