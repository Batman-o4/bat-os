# Bat-os Linux system

Bat-os boots on the Linux kernel and uses the kernel's scheduler, threading, memory management, hardware drivers, and standard system services. Its visible desktop is the existing Bat-os sci-fi interface. Debian Live supplies the bootable Linux base; XFCE or another general-purpose desktop is not installed. Windows remains untouched.

## What is here

- `prepare_linux_app.py` assembles the current customized app from the installed ASAR plus `bat-os-assistant-source`, then adds Linux packaging metadata.
- `build-app.sh` builds a Linux AppImage on a Linux build host.
- `build-iso.sh` extracts the AppImage into the Debian Live filesystem before creating a bootable x86_64 ISO, so the live session does not have to unpack it at first boot.
- `config/` contains the minimal X server packages and direct fullscreen Bat-os session startup. There is no desktop panel, window manager, or desktop login screen.

The Linux app bridge now looks for Chromium/Chrome on Linux, uses XDG folders for local file actions, and discovers installed `.desktop` launcher entries. The browser keeps using its isolated Bat-os profile.

Bat-os's local desktop commands and capability help work without cloud credentials. Open-ended Gemini replies and voice transcription require a Gemini API key entered from the AI status control; the app checks that the key can reach the selected Gemini model before marking the connection ready. The key stays in the local Bat-os settings and is not included in the source or ISO. A live session stores settings in its temporary overlay, so they do not survive a reboot unless persistent storage is configured.

NetworkManager and Intel Wi-Fi firmware are included. Physical hardware uses its normal graphics acceleration. In a virtual machine, Bat-os switches to lighter charts and software rendering automatically; CPU-only QEMU emulation can still feel slow because it emulates the processor as well as the graphics.

To join Wi-Fi on the live system, open the Terminal tab and run `nmtui`. NetworkManager stores the connection in the live session; a normal live boot forgets it at shutdown unless persistent storage is configured.

## Current boundary

This is a custom Bat-os live system built on the Debian Linux distribution and Linux kernel, not a new kernel written from scratch. The Windows checkout does not contain a Linux Electron runtime or Linux native `node-pty` binary. Building the AppImage and ISO requires a Linux build host and package downloads.

The current app is based on the upstream 2.2.8 / Electron 12.1 generation. Treat this as a development image foundation, not a secure daily-driver OS. Before daily use, update the Electron runtime/dependencies, port remaining Windows-only app operations, and review the assistant's desktop-action boundaries.

## Build

On a Linux x86_64 build machine, from this folder:

```bash
bash build-app.sh
sudo bash build-iso.sh
```

The first command assembles and packages Bat-os. The second uses Debian `live-build` and writes the ISO under `build/`. The live boot selects Bat-os automatically, then the session autologins on tty1, starts a minimal X server, runs the Bat-os boot animation, and opens the Bat-os interface fullscreen. It does not show a Debian desktop or stop at a Debian boot menu.
