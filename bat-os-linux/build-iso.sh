#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_IMAGE="${BATOS_APPIMAGE:-$ROOT/work/app/dist/Bat-os-Linux-x86_64.AppImage}"

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "Build the ISO on a Linux host with Debian live-build installed." >&2
  exit 2
fi
if ! command -v lb >/dev/null 2>&1; then
  echo "Debian live-build (lb) is required. Install it on the Linux build host first." >&2
  exit 2
fi
if [[ ! -f "$APP_IMAGE" ]]; then
  echo "Bat-os AppImage not found. Run 'bash build-app.sh' first or set BATOS_APPIMAGE." >&2
  exit 2
fi

mkdir -p "$ROOT/config/includes.chroot/opt/bat-os" "$ROOT/build"
chmod 0755 "$ROOT/config/includes.chroot/usr/local/bin/bat-os" "$ROOT/config/includes.chroot/usr/local/bin/bat-os-session"
APP_EXTRACT_TMP="$(mktemp -d "$ROOT/work/appimage-extract.XXXXXX")"
trap 'rm -rf "$APP_EXTRACT_TMP"' EXIT
(
  cd "$APP_EXTRACT_TMP"
  "$APP_IMAGE" --appimage-extract >/dev/null
)
if [[ ! -x "$APP_EXTRACT_TMP/squashfs-root/AppRun" ]]; then
  echo "Could not extract the Bat-os application image." >&2
  exit 1
fi
rm -f "$ROOT/config/includes.chroot/opt/bat-os/Bat-os.AppImage"
rm -rf "$ROOT/config/includes.chroot/opt/bat-os/app"
mv "$APP_EXTRACT_TMP/squashfs-root" "$ROOT/config/includes.chroot/opt/bat-os/app"
chmod -R a+rX "$ROOT/config/includes.chroot/opt/bat-os/app"
cd "$ROOT"
lb config \
  --distribution stable \
  --architectures amd64 \
  --binary-images iso-hybrid \
  --debian-installer live \
  --archive-areas "main contrib non-free-firmware" \
  --bootappend-live "boot=live components username=batman hostname=bat-os quiet splash loglevel=0 systemd.show_status=false vt.global_cursor_default=0"
lb clean --chroot
lb clean --binary
lb build
mkdir -p "$ROOT/build"
find "$ROOT" -maxdepth 1 -type f -name '*.iso' -exec mv -f {} "$ROOT/build/Bat-os-amd64.iso" \;
