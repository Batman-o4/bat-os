# Bat-os Linux system

Bat-os boots on the Linux kernel and uses the kernel's scheduler, threading, memory management, hardware drivers, and standard system services. Its visible desktop is the existing Bat-os sci-fi interface. Debian Live supplies the bootable Linux base; XFCE or another general-purpose desktop is not installed. Windows remains untouched.

## What is here

- `prepare_linux_app.py` assembles the current customized app from the installed ASAR plus `bat-os-assistant-source`, then adds Linux packaging metadata.
- `build-app.sh` builds a Linux AppImage on a Linux build host.
- `build-iso.sh` places that AppImage in a Debian Live filesystem and creates a bootable x86_64 ISO.
- `config/` contains the minimal X server packages and direct fullscreen Bat-os session startup. There is no desktop panel, window manager, or desktop login screen.

The Linux app bridge now looks for Chromium/Chrome on Linux, uses XDG folders for local file actions, and discovers installed `.desktop` launcher entries. The browser keeps using its isolated Bat-os profile.

## Current boundary

This is a custom Bat-os live system built on the Debian Linux distribution and Linux kernel, not a new kernel written from scratch. The Windows checkout does not contain a Linux Electron runtime or Linux native `node-pty` binary. Building the AppImage and ISO requires a Linux build host and package downloads.

The current app is based on the upstream 2.2.8 / Electron 12.1 generation. Treat this as a development image foundation, not a secure daily-driver OS. Before daily use, update the Electron runtime/dependencies, port remaining Windows-only app operations, and review the assistant's desktop-action boundaries.

## Build

On a Linux x86_64 build machine, from this folder:

```bash
bash build-app.sh
sudo bash build-iso.sh
```

The first command assembles and packages Bat-os. The second uses Debian `live-build` and writes the ISO under `build/`. The live session autologins on tty1, starts a minimal X server, runs the Bat-os boot animation, and opens the Bat-os interface fullscreen. It does not show a Debian desktop.
