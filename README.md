<div align="center">

![PiPulse Studio Hero Banner](assets/hero-banner.svg)

[![Platform: Windows 10/11](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/abutalha05122005-star/pipuls-studio/releases)
[![Targets: Raspberry Pi 5 / 4 / Zero 2W](https://img.shields.io/badge/Targets-Raspberry%20Pi%205%20%7C%204B%20%7C%20Zero%202W-C51A4A?style=for-the-badge&logo=raspberrypi&logoColor=white)](#4-real-time-telemetry-thermal-throttling-decoder--interactive-40-pin-physical-gpio-header)
[![Tailscale Mesh & Kali Linux VM](https://img.shields.io/badge/Tailscale%20Mesh-Kali%20Linux%20VM%20%26%20100.x.y.z-06b6d4?style=for-the-badge&logo=tailscale&logoColor=white)](#6--tailscale-mesh-vpn--kali-linux-vm-netsec-studio-new-in-v110)
[![Mobile PWA: Gmail Cloud Sync](https://img.shields.io/badge/Mobile%20App-iOS%20%26%20Android%20PWA%20%2B%20Gmail%20Sync-ea4335?style=for-the-badge&logo=gmail&logoColor=white)](#8--pipulse-mobile-phone-app--gmail-cloud-sync-new-in-v130)
[![Security: AES-256-GCM + A+ Hardened](https://img.shields.io/badge/Security-AES--256--GCM%20%2B%20TOFU%20SHA--256-10b981?style=for-the-badge&logo=letsencrypt&logoColor=white)](#7-️-security--hardening-architecture-new-in-v120)
[![Native Executable: PiPulseStudio.exe](https://img.shields.io/badge/Launcher-Native%20Win32%20.EXE-ff2a6d?style=for-the-badge&logo=dotnet&logoColor=white)](#-getting-started--installation)
[![Engine: Node.js + SSH2 + SFTP](https://img.shields.io/badge/Engine-Node.js%20%2B%20SSH2%20%2B%20WS%20PTY-10b981?style=for-the-badge&logo=node.js&logoColor=white)](#-system-architecture)
[![Integration Tests: 43/43 Passing](https://img.shields.io/badge/Tests-43%2F43%20Passing-22c55e?style=for-the-badge&logo=checkmarx&logoColor=white)](#-verification--testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8?style=for-the-badge)](LICENSE)

**The all-in-one native Windows desktop cockpit and companion mobile phone app (`/mobile` PWA) for Raspberry Pi boards, Kali Linux VMs, and Tailscale Mesh VPN nodes — uniting a multi-tab interactive SSH terminal, 4-way drag-and-drop SFTP file studio, Gmail-synced mobile pocket studio, live SoC telemetry, interactive 40-pin physical GPIO header, Tailnet topology & Kali NetSec port recon studio, AES-256-GCM encrypted credential vault, systemd service manager, SSH port tunnels, and built-in Raspberry Pi 5 + Kali Linux Tailscale Live Simulators.**

[⬇️ **Download `PiPulseStudio.exe` (Latest Release)**](https://github.com/abutalha05122005-star/pipuls-studio/releases/latest) · [📸 **Visual Interface Tour**](#-visual-interface-tour) · [⚡ **Deep-Dive Features**](#-deep-dive-feature-breakdown) · [📱 **Mobile Phone App**](#8--pipulse-mobile-phone-app--gmail-cloud-sync-new-in-v130) · [🛡️ **Security Architecture**](#7-️-security--hardening-architecture-new-in-v120) · [🏗️ **Architecture**](#-system-architecture) · [🚀 **Quick Start**](#-getting-started--installation)

</div>

---

## 🍓 What is PiPulse Studio?

Managing a headless Raspberry Pi from Windows traditionally forces developers to juggle **4 or 5 disconnected utilities** at once: PuTTY for SSH, WinSCP or FileZilla for SFTP file transfers, terminal cheatsheets for `vcgencmd` and `pinctrl` GPIO commands, and manual `systemctl` / `crontab` commands.

**PiPulse Studio** replaces that entire fragmented workflow with a single **dark-glass Windows desktop control center (`PiPulseStudio.exe`)** purpose-built for Raspberry Pi hardware engineering. Even if you don't have a physical Raspberry Pi plugged in yet, PiPulse Studio ships with a **Built-in Raspberry Pi 5 Live Simulator (8GB RAM, BCM2712)** so you can explore every terminal command, SFTP transfer, GPIO pin toggle, and systemd service out of the box.

### Why PiPulse Studio vs. Traditional Tools?

| Capability | Legacy Setup (PuTTY + WinSCP + Cheatsheets) | 🍓 **PiPulse Studio (Single Native App)** |
| :--- | :--- | :--- |
| **SSH Terminal & SFTP Explorer** | Separate windows, duplicate logins | **Unified Split-View Mission Workspace** sharing one SSH connection |
| **File Transfers** | Manual path browsing or SCP CLI commands | **4-Way Drag & Drop** (`Windows Explorer ⇄ Local Pane ⇄ Remote Pi SFTP`) |
| **Protected Config Editing** | Terminal `sudo nano /boot/firmware/config.txt` | **Built-in Remote Code Editor** with 1-click `sudo tee` elevation & visual `chmod` |
| **40-Pin GPIO Control** | Looking up pinout diagrams + typing `pinctrl` / `raspi-gpio` | **Interactive 2×20 Physical J8 Header** with live `IN`/`OUT` & `HIGH`/`LOW` toggles |
| **SoC Telemetry & Undervoltage** | Manually running `vcgencmd get_throttled` & decoding hex | **Live Per-Core CPU, Thermal Sparklines & Bitmask Health Badges (`0x0`)** |
| **Systemd, Tunnels & Cron** | Memorizing `systemctl`, `journalctl`, and `ssh -L` flags | **Visual System Studio** for Processes, Services, Logs, SSH Tunnels & Cron |
| **Tailscale Mesh & Kali Linux VMs** | Manual `tailscale status` CLI, separate Kali VM windows & Nmap terminals | **Built-in Tailnet Peer Topology, 1-Click WireGuard Ping/SSH & Kali NetSec Port Recon** |
| **Mobile Phone Access & Cloud Sync** | Heavy third-party SSH apps with manual host re-entry & no file/GPIO sync | **Built-in `/mobile` Phone PWA with Gmail Sign-In, Encrypted Workspace Sync & QR Pairing** |
| **Offline Testing / Demo** | Impossible without a powered Pi on the LAN | **Dual Built-in Live Simulators** (Raspberry Pi 5 + Kali Linux Tailscale Mesh VM) |

---

## 📸 Visual Interface Tour

### 1. Mission Workspace — Split-View SSH Terminal, Macro Deck & 4-Way SFTP Studio
> Run interactive shell sessions and 1-click hardware macros in the top pane while dragging and dropping files between your Windows PC and Raspberry Pi SFTP in the bottom pane.

![PiPulse Studio Mission Workspace Preview](assets/ui-workspace-preview.svg)

---

### 2. Real-Time Hardware Telemetry & Interactive 40-Pin Physical J8 GPIO Studio
> Monitor per-core ARM Cortex-A76 load, SoC temperature curves, power supply throttling bitmasks, and toggle physical GPIO pins (`pinctrl` / `raspi-gpio`) with immediate visual feedback.

![PiPulse Studio Telemetry and 40-Pin GPIO Preview](assets/ui-gpio-telemetry-preview.svg)

---

## ⚡ Deep-Dive Feature Breakdown

### 1. 🔌 Connection Manager, LAN Auto-Discovery & Live Pi 5 Simulator
- **Persistent Profile Vault**: Save multiple Raspberry Pi boards with custom nicknames, host/IP, SSH port, username, password, or SSH Private Key (`~/.ssh/id_ed25519`, `id_rsa`, `.pem`).
- **1-Click LAN Subnet Discovery**: Automatically scans your active Windows network subnet on TCP port `22` to locate headless Raspberry Pi boards without opening your router admin page.
- **Built-in Raspberry Pi 5 Live Simulator**: Select **Simulator Mode** to boot an instant in-memory `Raspberry Pi 5 Model B Rev 1.0 (8GB LPDDR4X, Debian 12 Bookworm, Kernel 6.6.31+rpt-rpi-2712)` complete with:
  - Realistic fluctuating CPU/SoC thermal curves and network RX/TX counters
  - Virtual filesystem (`/home/pi`, `/boot/firmware/config.txt`, `/etc/systemd/system`, `/var/log`)
  - Interactive 40-pin GPIO state machine and simulated shell commands (`vcgencmd`, `pinctrl`, `pinout`, `neofetch`, `htop`, `df`, `free`, `ls`, `cat`, `uname`, `systemctl`, `docker`).

### 2. 🖥️ Multi-Tab Interactive SSH Terminal & 17-Macro Quick Command Deck
- **Full-Duplex WebSocket PTY**: Responsive ANSI terminal (`ws://127.0.0.1:3847/ws/terminal`) supporting multiple concurrent tabs, live resize, terminal text search, and output export.
- **17 Built-in Hardware & OS Macros + Custom Macro Builder**:
  - **System & Packages**: `apt update && apt upgrade -y`, OS/Kernel release check, EEPROM bootloader version (`rpi-eeprom-update`)
  - **Thermal & Power**: `vcgencmd measure_temp`, `vcgencmd get_throttled`, clock frequencies (`vcgencmd measure_clock arm`), voltage rails
  - **Networking & Storage**: `ip -br addr`, active listening sockets (`ss -tulnp`), Wi-Fi signal quality, disk mounts (`df -hT && lsblk`)
  - **Peripherals & Containers**: `pinout`, `pinctrl`, `lsusb && lspci`, `dmesg -T | tail -25`, `docker ps`, safe reboot & shutdown.

### 3. 📂 4-Way Bidirectional Drag-and-Drop SFTP File Manager + `sudo` Code Editor
- **Side-by-Side Dual Explorer**: Browse your **Local Windows PC** (`C:\Users\...`) on the left and your **Remote Raspberry Pi (SFTP)** (`/home/pi/...`) on the right with path breadcrumbs, quick bookmark pills (`/home/pi`, `/boot/firmware`, `/etc`, `/var/log`), and live search filters.
- **True 4-Way Drag & Drop**:
  1. **Local Pane ➔ Remote Pane**: Drag local files straight onto the remote Pi pane to upload over SFTP.
  2. **Remote Pane ➔ Local Pane**: Drag remote Pi files onto your local Windows pane to download them.
  3. **Windows File Explorer ➔ Remote Pane**: Drag external files from your Windows Desktop/Explorer directly into the remote Pi directory.
  4. **Windows File Explorer ➔ Local Pane**: Drag external files into your active local project directory.
- **Built-in Remote Code Editor with `sudo` Elevation**: Open remote scripts, `.bashrc`, Python daemons, or `/boot/firmware/config.txt` in the integrated syntax editor. Toggle **`sudo` Save** to write protected root-owned files seamlessly via `sudo tee`.
- **Visual `chmod` Matrix**: Click any file's permission badge (e.g., `0755` / `-rwxr-xr-x`) to toggle Owner/Group/Public Read-Write-Execute bits visually or type an octal mode.

### 4. 📊 Real-Time Telemetry, Thermal Throttling Decoder & Interactive 40-Pin Physical GPIO Header
- **Live Hardware Dashboard**:
  - Per-core CPU utilization bars & clock frequency (`MHz`)
  - Live SoC Temperature (`°C`) area sparkline with thermal zone coloring (`Cool < 55°C`, `Warm 55–75°C`, `Hot > 75°C`)
  - RAM & Swap memory usage gauges, Root `/` & `/boot/firmware` partition bars, and live network RX/TX throughput
  - **`vcgencmd get_throttled` Bitmask Decoder**: Translates raw hexadecimal status flags into clear health badges (*Under-Voltage Detected*, *Arm Frequency Capped*, *Currently Throttled*, *Soft Temp Limit Active*).
- **Interactive 40-Pin Physical J8 Header**:
  - Accurate 2×20 physical header layout displaying Physical Pin (`1–40`), BCM GPIO number (`GPIO2–GPIO27`), power rails (`3.3V`, `5V`, `GND`), and special bus roles (`I2C1 SDA/SCL`, `SPI0 MOSI/MISO/SCLK`, `UART TX/RX`, `PWM`).
  - Click any GPIO pin to inspect it, switch direction (`IN` / `OUT`), and toggle logic state (`HIGH 3.3V` / `LOW 0V`) using Raspberry Pi 5 `pinctrl` (with automatic fallback to `raspi-gpio` and `/sys/class/gpio` on Pi 4/3/Zero).

### 5. ⚙️ System Studio (Processes, Systemd Services, SSH Tunnels, Cron & `raspi-config`)
- **Process Task Manager**: Inspect running Linux processes sorted by CPU% or Memory%, filter by process name/PID, and send `SIGTERM` (graceful stop) or `SIGKILL` (force kill) with 1 click.
- **Systemd Service Manager & Journal Viewer**: View active/inactive daemon units (`ssh`, `docker`, `nginx`, `mosquitto`, `cron`, `bluetooth`, `NetworkManager`), trigger `start` / `stop` / `restart` / `enable` / `disable`, and inspect live `journalctl -u <service>` logs.
- **SSH Port Forwarding Tunnels**: Create Local (`-L`) and Remote (`-R`) port forwards (e.g., forward `127.0.0.1:8080` on Windows to `localhost:80` or `:1883` on your Pi) and open forwarded web services directly in your browser.
- **Visual Cron Job Scheduler**: Add, toggle, and delete user crontab entries with preset schedule templates (`@reboot`, `*/5 * * * *`, daily backup).
- **`raspi-config` Hardware Toggles**: Enable or disable **SSH**, **I2C**, **SPI**, **Serial UART**, **1-Wire**, **Camera**, **VNC**, and **PWM Fan Speed** without navigating ncurses menus.

### 6. 🔗 Tailscale Mesh VPN & Kali Linux VM NetSec Studio *(New in v1.1.0)*
- **Zero-Config Tailnet Peer Discovery (`100.x.y.z` & MagicDNS)**:
  - Queries your local Windows Tailscale daemon (`tailscale status --json`) and `100.64.0.0/10` CGNAT interfaces via `GET /api/tailscale/peers` and `GET /api/scan` to auto-discover Raspberry Pi boards, Kali Linux VMs, and remote Linux servers across your Tailnet.
  - Displays live **Direct WireGuard P2P** vs. **DERP Relay** tunnel status, MagicDNS hostnames (`kali-vm.tailnet.ts.net`), and `tailscale0` RX/TX throughput right inside the Telemetry Dashboard and System Studio.
  - One-click **Ping Peer** (`POST /api/tailscale/ping`), **Enable Tailscale SSH** (`sudo tailscale up --ssh`), and **Connect SSH / Switch Session** straight from the Tailnet Peers table.
- **First-Class Kali Linux VM & Remote Linux VM Support**:
  - Dedicated OS profiles (`osType: 'kali-linux' | 'linux-vm' | 'raspberry-pi'`) and connection transport modes (`connectionVia: 'tailscale' | 'lan'`).
  - Built-in **Kali Linux VM (Tailscale Mesh Simulator)** (`demo-kali-ts`, `kali@100.104.28.64`, `kali-vm.tailnet.ts.net`) that can stay connected **simultaneously** alongside the Raspberry Pi 5 simulator (`demo-pi5`) for multi-session switching.
  - Supports full Kali NetSec & Tailscale CLI workflows (`tailscale status`, `tailscale netcheck`, `nmap -sV`, `nikto`, `gobuster`, `hydra`, `msfconsole`, `searchsploit`, `tcpdump`, `ss -tulnp`, `ufw status`) plus automatic **Virtual Hardware Emulation Mode** on the 40-Pin GPIO deck.
- **Kali Linux Port & Service Recon Scanner (`POST /api/netsec/audit`)**:
  - Run **Quick Top Ports** or **Service & Banner Audit** Nmap/socket scans against any Tailnet peer or LAN target directly from System Studio and inspect structured open-port tables alongside raw console output.

### 7. 🛡️ Security & Hardening Architecture *(New in v1.2.0 • Enhanced in v1.3.1)*
- **AES-256-GCM Encrypted Credential Vault (`data/profiles.json`)**:
  - Saved passwords and SSH private key passphrases are encrypted at rest with **AES-256-GCM** (`enc:gcm:v1:<iv>:<authTag>:<ciphertext>`) using a 256-bit key derived via `crypto.scryptSync` from `data/.vault.key` and local host identity.
  - All API responses (`GET /api/profiles`, `POST /api/profiles`) redact secrets (`password: ""`, `hasPassword: true`) so credentials never sit in browser memory.
- **Hidden-by-Default Secrets with Loopback-Only Reveal (`POST /api/security/reveal-secret`)**:
  - Inside the **`🛡️ AES-256 • HARDENED` Security & Encryption Center**, saved profile passwords, active session host-key `SHA-256` fingerprints, and `known_hosts` fingerprints are **masked by default** (`••••••••••••`).
  - Dedicated **`👁️ View` / `🙈 Hide`** (with automatic **15-second auto-hide** timer) and **`📋 Copy`** buttons unmask or copy secrets on demand exclusively from `127.0.0.1` loopback requests.
- **127.0.0.1 Loopback Isolation & Anti-CSRF / Anti-DNS-Rebinding Guard**:
  - The backend control engine binds strictly to `127.0.0.1:3847` and validates `Host` and `Origin` headers on every REST and WebSocket (`/ws`) request, blocking cross-origin CSRF or DNS-rebinding attempts with `HTTP 403 Forbidden`.
- **SSH-2.0 Host Key Verification (TOFU `SHA-256` Fingerprint Vault)**:
  - Verifies and records remote SSH host key `SHA-256` fingerprints (`data/known_hosts.json`) on first connection and aborts if a remote host key changes unexpectedly (MITM protection), with live key inspection and revocation in the Security Center.
- **Shell Metacharacter & SFTP Path Traversal Prevention**:
  - Enforces strict identifier allowlists, integer bounds, flag-injection blocking, and single-quote shell escaping across all remote SSH operational helpers (`pi-ops.js`), plus `..` and null-byte path traversal sanitization on SFTP uploads and native drag staging (`sftp-transfer.js`).
- **Strict Content-Security-Policy (CSP), Hardened Desktop Sandbox & Responsive Titlebar**:
  - Serves strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (and `SAMEORIGIN` for the desktop live phone emulator), `Referrer-Policy: no-referrer`, and `Cross-Origin-Resource-Policy: same-origin` headers alongside a sandboxed Electron `contextIsolation: true` renderer and a **polished responsive titlebar** with zero overlapping buttons across desktop and laptop widths.

### 8. 📱 PiPulse Mobile Phone App & Gmail Cloud Sync *(New in v1.3.0)*
- **Installable iOS & Android Progressive Web App (`/mobile` PWA)**:
  - Dedicated touch-first mobile interface (`src/frontend/mobile.html`, `mobile.css`, `mobile.js`, `manifest.json`, `sw.js`) with a frosted-glass bottom thumb navigation bar (`🏠 Hub`, `⚡ Terminal`, `📁 Files`, `🎛️ Control`, `👤 Account`), smooth haptic feedback, and offline-ready PWA service worker caching.
- **Gmail Sign-In & Encrypted Per-User Workspace Sync (`src/backend/mobile-auth.js`)**:
  - Sign in with any `@gmail.com` / `@googlemail.com` account (or 1-tap preset accounts plus optional 4–6 digit vault PIN) to unlock your personal AES-256-GCM encrypted **Gmail Workspace** (`data/mobile-users.json`) protected by HMAC-SHA256 signed session tokens.
  - Automatically syncs all saved **Raspberry Pi & Kali Linux Tailscale profiles**, **Favorite Quick Macros**, **Gmail Cloud Clipboard & Notes** (copy or execute notes directly in the terminal), and **Pinned Remote Files** between your phone and Windows desktop.
- **Touch SSH Terminal with Tactile Accessory Key Bar**:
  - Full-duplex mobile WebSocket PTY terminal with graceful REST `/api/exec` fallback and a horizontal scrollable **Touch Key Bar** (`ESC`, `TAB`, `CTRL+C`, `SUDO`, `▲ UP`, `▼ DOWN`, `tailscale status`, `nmap -F`, `htop`, `clear`) plus 1-tap favorite macro execution.
- **Mobile SFTP File Browser & Phone Camera/File Upload**:
  - Browse remote directories on your phone with quick bookmark chips (`/home/pi`, `/home/kali`, `/boot/firmware`, `/etc`, `/var/log`, `/tmp`), upload photos or files straight from your phone camera/storage (`POST /api/fs/upload-drop`), download files to your phone, edit remote scripts in the bottom-sheet code editor with **`sudo` Save**, and pin files to your Gmail account.
- **Pocket 40-Pin GPIO, Tailscale Mesh & Kali NetSec Control**:
  - Toggle physical GPIO pins (`IN`/`OUT`, `HIGH 3.3V`/`LOW 0V`) with 1 tap, ping or connect to Tailnet peers (`100.x.y.z`), run mobile Kali Nmap port recon scans, and start/stop/restart `systemd` services or terminate runaway processes from your phone.
- **Desktop QR Code Pairing & Live Interactive Phone Emulator (`📱 Phone App`)**:
  - Click **`📱 Phone App`** in the Windows desktop titlebar (or press <kbd>Ctrl</kbd>+<kbd>K</kbd>) to scan the generated inline SVG QR code for instant Wi-Fi LAN (`http://192.168.x.x:3847/mobile`) or Tailscale Mesh (`http://100.x.y.z:3847/mobile`) pairing, manage active Gmail mobile sessions, or test the phone app live inside the embedded iPhone/Android device frame.

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Win["💻 Windows 10 / 11 Desktop Host"]
        EXE["PiPulseStudio.exe\n(Win32 Native Launcher + Tray Icon)"]
        UI["Dark-Glass Studio UI\n(Workspace • Terminal • SFTP • GPIO • System)"]
        MOB["📱 PiPulse Mobile PWA (/mobile)\n(iOS & Android + Live Desktop Emulator)"]
        API["Loopback + Mobile Auth Gateway\n(Express REST + WebSocket PTY)\nPort 3847"]
        STORE[("AES-256-GCM Profile & Gmail Vault\ndata/profiles.json • mobile-users.json")]
    end

    subgraph Transport["🔒 Encrypted SSH2 Transport"]
        PTY["SSH2 PTY Shell Stream"]
        SFTP["SFTP v3 File Subsystem"]
        EXEC["Telemetry & GPIO Exec Channel"]
        TUN["TCP Port Forwarding (-L / -R)"]
    end

    subgraph Target["🍓🐉 Target Hardware, Tailscale Mesh or Simulator"]
        PI["Physical Raspberry Pi 5 / 4 / 3 / Zero 2W\n(LAN or Tailscale 100.x.y.z • vcgencmd • pinctrl)"]
        KALI["Kali Linux VM / Remote Linux VM\n(Tailscale Mesh 100.x.y.z • MagicDNS • Nmap Recon)"]
        SIM["Built-in Pi 5 + Kali Tailscale Live Simulators\n(In-Memory 8GB Pi 5 & Kali Rolling VM • 40-Pin State)"]
    end

    EXE -->|"Spawns & Guards"| API
    EXE -->|"Hosts Native Window"| UI
    UI <-->|"REST JSON + WS PTY"| API
    MOB <-->|"Gmail Bearer JWT over LAN / Tailscale"| API
    API <--> STORE
    API <--> PTY & SFTP & EXEC & TUN
    PTY & SFTP & EXEC & TUN <-->|"Port 22 LAN / Tailscale WireGuard"| PI & KALI
    API <-->|"Zero-Hardware Dual Simulator Mode"| SIM
```

---

## 🚀 Getting Started & Installation

### Option 1: Native Windows Executable (`PiPulseStudio.exe`) — *Recommended*
1. Download or clone this repository (or grab **`PiPulseStudio.exe`** from the [**Releases Sidebar**](https://github.com/abutalha05122005-star/pipuls-studio/releases/latest)).
2. Double-click **`PiPulseStudio.exe`** in the project root:
   - Automatically starts the local loopback backend engine (`127.0.0.1:3847`), places the **PiPulse** icon in your Windows System Tray, and opens the frameless native desktop window.
3. *(Optional)* Double-click **`Install-PiPulse-Shortcuts.bat`** to install **Desktop** and **Windows Start Menu** shortcuts with the custom multi-resolution `assets/pipulse.ico` icon.

### Option 2: Developer CLI / Node.js Workflow
```powershell
# 1. Clone the repository
git clone https://github.com/abutalha05122005-star/pipuls-studio.git
cd pipuls-studio

# 2. Install dependencies
npm install

# 3. Start the backend server (http://127.0.0.1:3847)
npm run server

# 4. Or launch inside Electron desktop shell
npm start
```

### Rebuilding `PiPulseStudio.exe` from Source
PiPulse Studio compiles its native Win32 launcher directly using the built-in Windows .NET Framework C# compiler (`csc.exe`) with zero external toolchains required:
```powershell
npm run build:exe
```

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Open **Global Command Palette** (jump to any studio, run macros, switch Pi profile) |
| <kbd>Ctrl</kbd> + <kbd>1</kbd> … <kbd>5</kbd> | Switch between **Mission Workspace**, **SSH Terminal**, **SFTP Studio**, **Telemetry & GPIO**, and **System Studio** |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>T</kbd> | Open a new **Interactive SSH Terminal Tab** |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | Save active file in the **Remote Code Editor** (supports `sudo` elevation) |
| <kbd>Ctrl</kbd> + <kbd>R</kbd> | Refresh active SFTP dual-pane directory listings or telemetry snapshot |
| <kbd>Esc</kbd> | Close active modal, Command Palette, or Pin Inspector drawer |

---

## 🔌 REST & WebSocket API Reference (`127.0.0.1:3847`)

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/status` | `GET` | Connection status, active profile, simulator mode flag, and uptime |
| `/api/profiles` | `GET / POST / DELETE` | List, create, update, or remove saved Raspberry Pi connection profiles |
| `/api/connect` / `/api/disconnect` | `POST` | Establish SSH2 + SFTP session (or start Pi 5 Live Simulator) |
| `/api/discover` | `GET` | Scan local Windows LAN subnet for Raspberry Pi SSH hosts on port `22` |
| `/api/telemetry` | `GET` | Live CPU per-core load, SoC temperature, RAM/Swap, disk, network & `get_throttled` flags |
| `/api/gpio` / `/api/gpio/set` | `GET / POST` | Read all 40 physical J8 pins or mutate pin mode (`IN`/`OUT`) & state (`HIGH`/`LOW`) |
| `/api/sftp/list` / `/api/local/list` | `GET` | List remote Raspberry Pi SFTP directory or local Windows directory |
| `/api/sftp/transfer` | `POST` | Bidirectional file transfer between Local Windows PC and Remote Pi SFTP |
| `/api/sftp/read` / `/api/sftp/write` | `GET / POST` | Read or write remote file contents (with optional `sudo: true` elevation) |
| `/api/sftp/chmod` | `POST` | Modify remote file/folder octal permissions (`0755`, `0644`, etc.) |
| `/api/system/processes` | `GET / POST` | Live process table and `SIGTERM` / `SIGKILL` process termination |
| `/api/system/services` | `GET / POST` | Systemd service list, `start`/`stop`/`restart`/`enable`, and `journalctl` logs |
| `/api/tunnels` | `GET / POST / DELETE` | Create, list, or close Local (`-L`) and Remote (`-R`) SSH port forwarding tunnels |
| `/api/system/cron` / `/api/system/config` | `GET / POST` | Manage crontab jobs and `raspi-config` hardware interface toggles |
| `/api/tailscale/status` | `GET` | Active node & remote session Tailscale IPv4/IPv6, MagicDNS, DERP relay & peer matrix |
| `/api/tailscale/peers` | `GET` | Discover Tailnet peers (`100.x.y.z`) from local Windows Tailscale CLI + simulator |
| `/api/tailscale/ping` | `POST` | Ping a Tailscale peer over WireGuard P2P / DERP and measure latency |
| `/api/tailscale/enable-ssh` | `POST` | Enable Tailscale SSH (`sudo tailscale up --ssh`) on the active node |
| `/api/netsec/audit` | `POST` | Run Kali Linux Nmap / socket port & service recon audit against a target IP/host |
| `/api/security/status` | `GET` | Live `A+ (Hardened)` security posture report, masked session `SHA256` fingerprint & `known_hosts` vault |
| `/api/security/reveal-secret` | `POST` | Loopback-only (`127.0.0.1`) on-demand reveal of saved vault passwords & host-key `SHA256` fingerprints |
| `/api/security/known-hosts/:id` | `DELETE` | Revoke / reset a trusted SSH host key fingerprint from `data/known_hosts.json` |
| `/mobile` / `/manifest.json` / `/sw.js` | `GET` | Serve the installable **PiPulse Mobile Phone PWA**, Web App Manifest & Service Worker |
| `/api/mobile/auth/gmail` | `POST` | Authenticate with a `@gmail.com` account (+ optional PIN) and issue a signed HMAC-SHA256 Bearer token |
| `/api/mobile/auth/me` | `GET` | Validate mobile Bearer token and return user profile, synced Gmail workspace, profiles & macros |
| `/api/mobile/auth/logout` | `POST` | Revoke active mobile Gmail Bearer token and terminate mobile session |
| `/api/mobile/workspace` | `GET / POST` | Read or update the user's encrypted Gmail workspace (`cloudNotes`, `pinnedFiles`, `favoriteSnippetIds`) |
| `/api/mobile/pairing` | `GET` | Generate inline SVG QR code, Wi-Fi LAN / Tailscale mobile URLs & active Gmail session list |
| `/api/mobile/sessions/:id` | `DELETE` | Revoke a specific connected mobile device session from the desktop Pairing Center |
| `ws://127.0.0.1:3847/ws` | `WebSocket` | Full-duplex interactive ANSI/xterm PTY shell & live telemetry stream |

---

## 🧪 Verification & Testing

Run the automated end-to-end verification suite (`tests/verify-all.js`) to test all **43/43** subsystem checks across REST APIs, 4-Way SFTP transfers, GPIO mutations, systemd controls, Tailscale Mesh discovery, Kali Linux VM NetSec recon, AES-256-GCM credential vault encryption & loopback secret reveal, CSRF/command-injection guards, Mobile PWA assets, Gmail Sign-In authentication, encrypted Gmail Cloud Workspace sync, QR pairing & session management, WebSocket PTY streams, and the compiled `PiPulseStudio.exe` binary:

```powershell
npm test
```

---

## 📁 Project Structure

```text
pipuls-studio/
├── PiPulseStudio.exe                 # Compiled Native Windows Launcher (System Tray + App Window)
├── Install-PiPulse-Shortcuts.bat     # 1-Click Desktop & Start Menu Shortcut Installer
├── Launch-PiPulse.bat                # CLI Batch Launcher
├── Launch-PiPulse-Silent.vbs         # Windowless Background VBScript Launcher
├── main.js                           # Electron Main Process Entry
├── preload.js                        # Electron ContextBridge Preload
├── assets/
│   ├── hero-banner.svg               # README Hero Banner Graphic
│   ├── ui-workspace-preview.svg      # Mission Workspace Split-Pane Visual Preview
│   ├── ui-gpio-telemetry-preview.svg # Telemetry & 40-Pin GPIO Studio Visual Preview
│   ├── pipulse.ico                   # Multi-Resolution Windows Icon (16px, 32px, 48px, 256px)
│   └── pipulse.png                   # High-Resolution Application Emblem
├── src/
│   ├── backend/
│   │   ├── server.js                 # Express REST API + WebSocket PTY + Mobile Auth Gateway
│   │   ├── mobile-auth.js            # Gmail Sign-In, HMAC-SHA256 Tokens, Encrypted Workspace & SVG QR Pairing
│   │   ├── ssh-manager.js            # Real SSH2 + SFTP + Port Tunneling & Pi 5 / Kali Live Simulators
│   │   ├── sftp-transfer.js          # Bidirectional SFTP & Local Windows Filesystem Operations
│   │   ├── pi-ops.js                 # Hardware Telemetry, GPIO, Systemd, Cron, Tailscale & NetSec Ops
│   │   ├── lan-scanner.js            # Automatic LAN & Tailscale Subnet Discovery
│   │   └── profile-store.js          # AES-256-GCM Encrypted Connection Profiles & Macro Store
│   ├── frontend/
│   │   ├── index.html                # Desktop Single-Page Studio UI + Mobile QR Pairing & Live Emulator Modal
│   │   ├── styles.css                # Obsidian Dark-Glass Cockpit Theme & Responsive Grid
│   │   ├── app.js                    # Core Desktop Controller, Split-View, Command Palette & Pairing Bridge
│   │   ├── terminal-deck.js          # Multi-Tab Interactive PTY Terminal + 25+ Macro Command Deck
│   │   ├── file-manager.js           # 4-Way Drag & Drop Dual-Pane SFTP File Manager + Sudo Editor
│   │   ├── hardware-gpio.js          # Live Telemetry Gauges + 40-Pin Interactive GPIO Header
│   │   ├── system-studio.js          # Processes, Systemd, SSH Tunnels, Tailscale Mesh & Kali NetSec
│   │   ├── mobile.html               # PiPulse Mobile Phone App Layout (Gmail Login + 5-Tab Touch Shell)
│   │   ├── mobile.css                # Mobile Frosted-Glass Dark UI Theme & Touch Feedback Styles
│   │   ├── mobile.js                 # Mobile App Controller (Gmail Auth, Touch Terminal, SFTP, GPIO, Notes)
│   │   ├── manifest.json             # Progressive Web App (PWA) Installable Web Manifest
│   │   └── sw.js                     # PWA Offline & Network-First Service Worker
│   └── native/
│       ├── PiPulseLauncher.cs        # C# Win32 Native Launcher + System Tray + Single-Instance Guard
│       └── generate-icon.js          # Programmatic Multi-Res ICO & PNG Asset Generator
├── tests/
│   └── verify-all.js                 # 43-Check End-to-End Integration, Security & Mobile PWA Verification Suite
├── CHANGELOG.md                      # Release History & v1.3.1 / v1.3.0 / v1.2.0 / v1.1.0 / v1.0.0 Notes
├── CONTRIBUTING.md                   # Developer Setup & Build Guide
├── SECURITY.md                       # A+ Hardened Loopback, AES-256-GCM Vault & SSH2 Security Policy
└── LICENSE                           # MIT License
```

---

## 📜 License

Released under the **[MIT License](LICENSE)** — Copyright © 2026 Abutalha.
