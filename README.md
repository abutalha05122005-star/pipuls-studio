<div align="center">

![PiPulse Studio Hero Banner](assets/hero-banner.svg)

[![Version: 2.0.0 Final](https://img.shields.io/badge/Release-v2.0.0%20Final-ff2a6d?style=for-the-badge)](CHANGELOG.md)
[![Platform: Windows 10/11](https://img.shields.io/badge/Desktop-Windows%2010%20%2F%2011%20(x64)-0078D4?style=for-the-badge&logo=windows&logoColor=white)](#-getting-started--installation)
[![Mobile: Native Android APK](https://img.shields.io/badge/Mobile-Native%20Android%20APK-3ddc84?style=for-the-badge&logo=android&logoColor=white)](#-standalone-android-app-mobile-app)
[![Targets: Raspberry Pi 5 / 4 / Zero 2W](https://img.shields.io/badge/Targets-Raspberry%20Pi%205%20%7C%204B%20%7C%20Zero%202W-C51A4A?style=for-the-badge&logo=raspberrypi&logoColor=white)](#4-real-time-telemetry-thermal-throttling-decoder--interactive-40-pin-physical-gpio-header)
[![Tailscale Mesh & Linux VMs](https://img.shields.io/badge/Tailscale%20Mesh-100.x.y.z%20%26%20Linux%20VMs-06b6d4?style=for-the-badge&logo=tailscale&logoColor=white)](#5-system-studio-processes-systemd-tunnels-tailscale--cron)
[![Security: AES-256-GCM + A+ Hardened](https://img.shields.io/badge/Security-AES--256--GCM%20%2B%20TOFU%20SHA--256-10b981?style=for-the-badge&logo=letsencrypt&logoColor=white)](#6-security--hardening-architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8?style=for-the-badge)](LICENSE)

**A clean, zero-bloat Windows desktop studio (`PiPulseStudio.exe`) — plus a standalone native Android app (`mobile-app/PiPulseMobile.apk`) — for managing Raspberry Pi boards, Tailscale Mesh nodes, and Linux VMs over direct SSH2 & SFTP.**

</div>

---

## 🍓 What is PiPulse Studio?

Managing a headless Raspberry Pi from Windows usually means juggling PuTTY, WinSCP, pinout charts, and repetitive `vcgencmd` / `systemctl` commands.

**PiPulse Studio v2.0.0** unifies that workflow into a clean, dark-glass Windows desktop control center (`PiPulseStudio.exe`) built for real hardware — with zero demo bloatware, persistent SFTP channels, password-assisted `sudo` elevation, interactive PTY terminal, live SoC telemetry, 40-pin J8 GPIO control, and a full System Studio.

For on-the-go management from a phone, the repository also includes a **completely separate native Android app** (`mobile-app/PiPulseMobile.apk`, Jetpack Compose + direct JSch SSH/SFTP) that connects directly to your Raspberry Pi without needing a PC server.

---

## 📸 Visual Interface Tour

### 1. Mission Workspace — Split-View SSH Terminal & Dual-Pane SFTP Studio
![PiPulse Studio Mission Workspace Preview](assets/ui-workspace-preview.svg)

### 2. Real-Time Hardware Telemetry & Interactive 40-Pin Physical J8 GPIO Studio
![PiPulse Studio Telemetry and 40-Pin GPIO Preview](assets/ui-gpio-telemetry-preview.svg)

---

## ⚡ Core Capabilities

### 1. 🔌 Connection Manager & LAN / Tailscale Discovery
- **AES-256-GCM Encrypted Profile Vault**: Save multiple Raspberry Pi, Kali Linux, or Linux VM hosts with password, SSH private key (with built-in `~/.ssh` key picker), or Tailscale SSH authentication.
- **1-Click Network Auto-Discovery**: Scans your local LAN subnet on port `22` and local Tailscale daemon (`tailscale status --json`) for reachable hosts.
- **Smart Non-`pi` Home Path Detection**: Automatically detects `$HOME` on connect so custom usernames (e.g. `talha`, `ubuntu`, `kali`) open directly to their real home directory.

### 2. 🖥️ Multi-Tab Interactive SSH Terminal & Macros Overlay
- **Real Interactive WebSocket PTY**: Full keystroke streaming (arrow keys, Bash tab completion, `Ctrl+C`/`Ctrl+D`/`Ctrl+Z`/`Ctrl+L`, masked `sudo` prompts, and automatic `ResizeObserver` terminal resizing).
- **Slide-Over Macros & History Drawer**: Collapsed by default behind **⚡ Macros & History** — opens as a crisp slide-over overlay in split workspace mode without crowding the shell.

### 3. 📂 4-Way Bidirectional SFTP File Manager + Local & Remote Code Editors
- **Side-by-Side Local Windows ⇄ Remote SFTP Explorer**: Fixed-layout tables with zero column clipping, quick-jump drive/bookmark dropdowns, parent directory navigation, instant filename filtering, and safe delete confirmations.
- **True 4-Way Drag & Drop**: Drag files between Local Windows, Remote SFTP, and external Windows File Explorer.
- **Persistent SFTP Channels & Local/Remote Editors**: Reuses a persistent SSH SFTP channel per session for fast browsing; double-click local text files or remote files to edit inline (with `sudo` elevation support on remote files and visual octal `chmod` matrix).
- **Windows Explorer Integration**: One-click **Explorer** button opens the active local file or directory natively via `explorer.exe`.

### 4. 📊 Real-Time Telemetry & Interactive 40-Pin Physical GPIO Header
- **Flicker-Free In-Place Live Metrics**: Per-core `/proc/stat` CPU deltas, SoC temperature sparkline, RAM/Swap bar, storage partitions, live `/proc/net/dev` RX/TX throughput, Wi-Fi signal strength (`dBm`), PWM fan RPM, and `vcgencmd get_throttled` bitmask health badges.
- **Interactive 2×20 Physical J8 Header**: Click any GPIO pin (`GPIO2–GPIO27`) to toggle `INPUT`/`OUTPUT`, `HIGH (3.3V)`/`LOW (0V)`, and Pull-Up/Pull-Down via `pinctrl` (with automatic `raspi-gpio` / sysfs & `sudo` fallback).

### 5. ⚙️ System Studio (Processes, Systemd, Tunnels, Tailscale & Cron)
- **Lazy-Loaded Sub-Tabs**: Loads data on demand per active tab so SSH sessions stay fast and never saturate OpenSSH `MaxSessions`.
- **Processes**: Sortable CPU/RAM table with `SIGTERM` / `SIGKILL` controls.
- **Services**: Clean contextual `Start` / `Stop` / `Restart`, `Enable` / `Disable`, and live `journalctl` log viewer.
- **Tunnels & Net**: Local SSH port forwarding (`-L`) with one-click browser launch + parsed listening socket table.
- **Tailscale & Scan**: Tailnet peer table with WireGuard ping, Tailscale SSH activation, and on-demand Nmap / socket port scanning.
- **Cron & Pi Config**: Visual crontab editor + `raspi-config` interface toggles (I2C, SPI, UART, 1-Wire, SSH, VNC, Camera, PWM Fan) and safe reboot/shutdown.

### 6. 🛡️ Security & Hardening Architecture
- **AES-256-GCM Credential Vault (`data/profiles.json`)**: Passwords and key passphrases are encrypted at rest (`enc:gcm:v1:...`) with a 256-bit key derived via `crypto.scryptSync`. API responses strictly redact secrets.
- **Loopback-Only Isolation (`127.0.0.1:3847`)**: Rejects non-loopback traffic, cross-origin CSRF (`Origin`), and DNS-rebinding (`Host`) requests with `HTTP 403`.
- **TOFU `SHA-256` SSH Host Key Vault (`data/known_hosts.json`)**: Detects unexpected host key changes (MITM protection) with inspection and revocation in the **Security** modal.
- **On-Demand Masked Secret Reveal**: Saved secrets and host-key fingerprints remain masked until explicitly toggled via loopback-only `POST /api/security/reveal-secret` (with 15-second auto-hide).

---

## 📱 Standalone Android App (`mobile-app/`)

`mobile-app/` is a completely independent native Android application (Kotlin + Jetpack Compose + JSch) packaged as **`mobile-app/PiPulseMobile.apk`**. It connects directly from your Android phone to any Raspberry Pi over Wi-Fi LAN or Tailscale with:
- Direct SSH2 / SFTP (no Windows PC intermediary required)
- Live telemetry dashboard, interactive shell (race-free auto-open), remote SFTP browser & editor, 40-pin GPIO controls, and systemd service management (with automatic password-assisted `sudo` fallback).

To build the APK from source:
```powershell
cd mobile-app
.\gradlew.bat testDebugUnitTest assembleDebug
```

---

## 🚀 Getting Started & Installation

### Option 1: Native Windows Executable (`PiPulseStudio.exe`)
1. Double-click **`PiPulseStudio.exe`** in the project root.
   - Starts the local loopback engine on `127.0.0.1:3847`, places **PiPulse Studio** in the Windows System Tray, and opens a clean native desktop app window.
2. *(Optional)* Run **`Install-PiPulse-Shortcuts.bat`** to create Desktop and Start Menu shortcuts.

### Option 2: Developer CLI
```powershell
npm install
npm run server      # Starts http://127.0.0.1:3847
```

### Rebuilding `PiPulseStudio.exe`
Compiles directly using the built-in Windows .NET Framework C# compiler (`csc.exe`):
```powershell
npm run build:exe
```

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Open **Global Command Palette** |
| <kbd>Ctrl</kbd> + <kbd>1</kbd> … <kbd>5</kbd> | Switch between **Workspace**, **Terminal**, **Files**, **GPIO & Health**, and **System** |
| <kbd>Esc</kbd> | Close active modal or drawer |

---

## 🧪 Verification & Testing

Run the full automated verification suite (`tests/verify-all.js`):
```powershell
npm test
```

---

## 📜 License

Released under the **[MIT License](LICENSE)** — Copyright © 2026 Abutalha.
