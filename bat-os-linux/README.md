# Bat-os Linux image foundation

This folder is the first bootable-system layer for Bat-os. It defines a lightweight Debian Live desktop that starts the existing Bat-os interface automatically after login. Windows remains untouched.

## What is here

- `prepare_linux_app.py` assembles the current customized app from the installed ASAR plus `bat-os-assistant-source`, then adds Linux packaging metadata.
- `build-app.sh` builds a Linux AppImage on a Linux build host.
- `build-iso.sh` places that AppImage in a Debian Live filesystem and creates a bootable x86_64 ISO.
- `config/` contains the desktop packages and the Bat-os auto-start entry.

The Linux app bridge now looks for Chromium/Chrome on Linux, uses XDG folders for local file actions, and discovers installed `.desktop` launcher entries. The browser keeps using its isolated Bat-os profile.

## Current boundary

This is build source, not a finished ISO. The Windows checkout does not contain a Linux Electron runtime or Linux native `node-pty` binary. Building the AppImage and ISO later requires a Linux build host and package downloads. Neither build nor hardware testing has been run yet.

The current app is based on the archived eDEX-UI 2.2.8 / Electron 12.1 generation. Treat this as a development image foundation, not a secure daily-driver OS. Before daily use, update the Electron runtime/dependencies, port remaining Windows-only app operations, and review the assistant's desktop-action boundaries.

## Build later

On a Linux x86_64 build machine, from this folder:

```bash
bash build-app.sh
sudo bash build-iso.sh
```

The first command assembles and packages Bat-os. The second uses Debian `live-build` and writes the ISO under `build/`. Test the resulting ISO on a spare USB first; do not replace the Windows installation until hardware, recovery, and installer flows have been checked.
