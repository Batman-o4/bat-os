#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
APP_ASAR="${BATOS_APP_ASAR:-$REPO/Bat-os/resources/app.asar}"
APP_SOURCE="${BATOS_APP_SOURCE:-$REPO/bat-os-assistant-source}"
APP_STAGE="$ROOT/work/app"

python3 "$ROOT/prepare_linux_app.py" \
  --archive "$APP_ASAR" \
  --source "$APP_SOURCE" \
  --output "$APP_STAGE"

cd "$APP_STAGE"
npm install --no-audit --no-fund --ignore-scripts
# node-pty ships its compiled native module in `build/`, which its npm
# package allowlist omits. Include that generated folder so electron-builder
# can place the ABI-matched Linux module outside app.asar.
python3 - "$APP_STAGE/node_modules/node-pty/package.json" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, encoding="utf-8") as f:
    package = json.load(f)
files = package.setdefault("files", [])
if "build/**" not in files:
    files.append("build/**")
with open(path, "w", encoding="utf-8") as f:
    json.dump(package, f, indent=2)
    f.write("\n")
PY
npm_config_openssl_fips='' "$APP_STAGE/node_modules/.bin/electron-rebuild" --force --version 12.1.0 --which-module node-pty
if ldd "$APP_STAGE/node_modules/node-pty/build/Release/pty.node" | grep -q 'libnode\.so'; then
  echo "node-pty was linked to the host Node runtime, not Electron." >&2
  exit 1
fi
npm_config_openssl_fips='' npm run build:linux
