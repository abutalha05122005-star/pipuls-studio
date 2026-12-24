# PiPulse Studio

A Windows desktop app for managing Raspberry Pi and other Linux machines over SSH: terminal, files, live health, GPIO pins and system settings in one window.

PiPulse connects straight from your PC to the device. It has no account, no cloud service and no usage tracking. It is not affiliated with Raspberry Pi Ltd.

There is also a separate Android app that works without the PC. It is in [mobile-app](mobile-app/README.md).

![The GPIO view, with the 40-pin header and the settings of one pin](docs/images/desktop-gpio.png)

## What it does

- **Devices.** Save machines with a password, a key file or Tailscale SSH. Scan your network and tailnet to find new ones.
- **Terminal.** Several tabs per device, find, copy and paste, saved commands and command history. After a lost connection, reconnect with one click.
- **Files.** Your PC and the device side by side. Upload, download, rename, delete, change permissions, and edit text files, with `sudo` when a file needs it. Drag files in from Explorer.
- **GPIO & Health.** CPU per core, temperature, throttling, memory, disks, network and fan speed. A 40-pin header where you set mode, level and pull.
- **System.** Processes, services and their logs, SSH tunnels, open ports, Tailscale, port scan, scheduled jobs, Raspberry Pi settings, restart and shut down.
- **Security.** Shows which device identities you trust and which passwords are saved.

## Install

Published installers are under [Releases](https://github.com/abutalha05122005-star/pipuls-studio/releases). If there is none for this version yet, build it as described under [Develop](#develop).

Run `PiPulse-Studio-Setup-3.0.1.exe`. It installs for your Windows account and needs no administrator rights.

Builds that are not code signed make Windows SmartScreen show "Windows protected your PC". Choose **More info**, then **Run anyway**, only if you got the file from someone you trust.

The device needs an SSH server. On Raspberry Pi OS, turn it on with `sudo raspi-config`, **Interface Options**, **SSH**.

### Coming from version 2

Open **Devices** and choose **Import from PiPulse 2**, then pick the old app's folder. Devices, saved commands and trusted identities are copied. The old folder is only read, never changed. Passwords can only be imported on the PC and Windows account that saved them.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl+K`, or `Ctrl+Shift+P` inside a terminal | Search devices, screens and commands |
| `Ctrl+1` to `Ctrl+5`, or `Alt+1` to `Alt+5` inside a terminal | Workspace, Terminal, Files, GPIO & Health, System |
| `Ctrl+Shift+F` | Find in the terminal |
| `Ctrl+C` with text selected, `Ctrl+V` | Copy and paste in the terminal |
| `Ctrl+S` | Save the open file |

## Where your data is

Saved devices, commands, history and trusted identities are in `%APPDATA%\PiPulse Studio\data`. They stay there if you uninstall. Delete that folder to remove them.

Passwords are encrypted with Windows DPAPI, so only your Windows account on this PC can read them. See [SECURITY.md](SECURITY.md).

## Develop

You need Node.js 22.12 or newer.

```sh
npm ci
npm run dev        # run the app and reload on changes
npm run typecheck
npm test           # unit tests, no server needed
npm run dist       # build the installer into dist/
```

| Tests | What they need |
| --- | --- |
| `npm test` | Nothing |
| `npm run test:ssh` | `tests/ssh/server.sh`, which starts a real OpenSSH server. Use a disposable Linux container only |
| `npm run test:app` | The same server, and `npm run build` first. Clicks through the real app |
| `npm run check:device` | A real Raspberry Pi. See the top of `tests/device/device.test.ts` |

The code has three parts. `src/main` holds SSH, files and storage. `src/renderer` is the interface. `src/shared/contract.ts` lists every call between them, and each call is validated there.

Before a release, go through [docs/release-checklist.md](docs/release-checklist.md).

## Licence

MIT. The licences of bundled software are installed next to the app in `THIRD-PARTY-LICENSES.md`.
