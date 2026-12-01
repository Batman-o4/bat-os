#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
APP_ASAR="${BATOS_APP_ASAR:-$REPO/eDEX-UI/resources/app.asar}"
APP_SOURCE="${BATOS_APP_SOURCE:-$REPO/bat-os-assistant-source}"
APP_STAGE="$ROOT/work/app"

python3 "$ROOT/prepare_linux_app.py" \
  --archive "$APP_ASAR" \
  --source "$APP_SOURCE" \
  --output "$APP_STAGE"

cd "$APP_STAGE"
npm install --no-audit --no-fund
npm run build:linux
