# Changelog

All notable changes to **PiPulse Studio** are documented in this file.

## [1.1.0] - 2026-11-27

### Added
- **Tailscale Mesh VPN (`100.x.y.z` / MagicDNS) Integration**:
  - Automatic Tailnet peer discovery (`GET /api/tailscale/peers` and enhanced `GET /api/scan`) probing local Windows `tailscale status --json`, `100.64.0.0/10` CGNAT interfaces, and fallback Mesh Simulator nodes.
  - Full Tailscale status & topology engine (`GET /api/tailscale/status`) reporting node Tailscale IPv4 (`100.x.y.z`), IPv6 (`fd7a:115c:a1e0::`), MagicDNS hostname (`*.tailnet.ts.net`), WireGuard Direct P2P vs. DERP relay path, and live `tailscale0` RX/TX counters.
  - One-click **WireGuard Peer Ping** (`POST /api/tailscale/ping`) measuring direct P2P vs. DERP relay latency, and one-click **Enable Tailscale SSH** (`POST /api/tailscale/enable-ssh`, running `sudo tailscale up --ssh`).
- **Kali Linux VM & Remote Linux VM Support (`osType: 'kali-linux' | 'linux-vm'`)**:
  - Built-in **Kali Linux VM (Tailscale Mesh Simulator)** profile (`demo-kali-ts`, `kali@100.104.28.64`, `kali-vm.tailnet.ts.net`) running cleanly alongside the Raspberry Pi 5 simulator (`demo-pi5`, `pi@raspberrypi.local` / `100.88.14.12`) in concurrent multi-session mode.
  - Authentic Kali Linux Rolling virtual filesystem (`/home/kali/recon`, `/etc/tailscale`, Nmap scan reports, target manifests) and interactive shell simulator supporting `tailscale status`, `tailscale ip`, `tailscale netcheck`, `tailscale ping`, `tailscale up --ssh`, `nmap`, `nikto`, `gobuster`, `hydra`, `msfconsole`, `searchsploit`, `tcpdump`, `ip`, `ss`, and `ufw`.
  - **Kali Linux Port & Service Recon Scanner** (`POST /api/netsec/audit`) inside System Studio's new **🔗 Tailscale Mesh & Kali NetSec** tab for running Quick Top-Port and Service/Banner Nmap & socket audits across Tailnet or LAN targets.
- **Studio UI Upgrades Across All Decks**:
  - Header session badges and terminal banners indicating `🍓 Raspberry Pi` vs. `🐉 Kali Linux VM` and `🔗 Tailscale Mesh (100.x.y.z)` vs. `LAN` routing.
  - New **Tailscale Mesh** and **Kali NetSec** categories in the Quick Command Deck (25+ built-in macros) and quick-send terminal pills (`tailscale status`, `tailscale netcheck`, `nmap -F 127.0.0.1`, `ip -br a`).
  - Telemetry **Tailscale Mesh & Tunnel Status Card** plus **Virtual Hardware Emulation Mode** badge on the 40-Pin GPIO Header when connected to a Kali Linux or generic Linux VM.
- **Expanded Automated Verification Suite**:
  - Upgraded `tests/verify-all.js` from **28/28** to **34/34** end-to-end checks verifying Tailscale peer discovery, Kali Linux VM simulator sessions, Tailscale & Nmap CLI execution, ping/SSH enablement, and NetSec port auditing.

## [1.0.0] - 2026-11-27

### Added
- **Native Windows Executable (`PiPulseStudio.exe`)**:
  - Compiled Win32 C# launcher (`src/native/PiPulseLauncher.cs`) with single-instance mutex guard, automatic Node.js port allocation (`127.0.0.1:3847+`), native window hosting (Edge/Chrome App Mode & Electron support), and Windows System Tray icon integration.
  - Programmatic multi-resolution Windows `.ico` and `.png` generator (`src/native/generate-icon.js`) and 1-click desktop/Start Menu shortcut installer (`Install-PiPulse-Shortcuts.bat`).
- **Mission Workspace & Connection Manager**:
  - Persistent Raspberry Pi connection profile vault (`data/profiles.json`) supporting password and SSH private key (`id_rsa`, `id_ed25519`, `.pem`) authentication.
  - Automatic LAN subnet scanner (`src/backend/lan-scanner.js`) that probes port `22` across local interfaces to discover Raspberry Pi boards on the network.
  - Built-in **Raspberry Pi 5 Live Simulator** (`Raspberry Pi 5 Model B Rev 1.0 - 8GB RAM`) providing an in-memory virtual filesystem, live telemetry generator, GPIO state machine, systemd service table, and interactive shell simulator.
- **Interactive Multi-Tab SSH Terminal & 17-Macro Command Deck**:
  - Full-duplex WebSocket PTY terminal (`ws://127.0.0.1:3847/ws/terminal`) with multi-tab session management, search bar, and persistent command history.
  - 17 built-in one-click hardware and system macros plus custom user-defined macros.
- **4-Way Bidirectional Drag-and-Drop SFTP File Studio**:
  - Side-by-side Local Windows PC and Remote Raspberry Pi SFTP file explorers.
  - 4-way drag-and-drop file transfer (Local → Remote, Remote → Local, Windows File Explorer → Remote, Windows File Explorer → Local) with real-time throughput progress bars.
  - Built-in remote code editor with `sudo` elevation support for protected system files (`/boot/firmware/config.txt`, `/etc/systemd/system/*`) and visual octal `chmod` permission matrix.
- **Real-Time Telemetry & Interactive 40-Pin Physical J8 GPIO Header**:
  - Live per-core CPU bars, SoC thermal sparkline (`vcgencmd measure_temp`), RAM/Swap gauges, disk usage, and `vcgencmd get_throttled` bitmask health decoder.
  - Interactive 2x20 physical 40-pin GPIO map compatible with both Raspberry Pi 5 (`pinctrl`) and Pi 4/3/Zero (`raspi-gpio` / `/sys/class/gpio`) for live `IN`/`OUT` and `HIGH`/`LOW` toggling.
- **System Studio**:
  - Live Process Task Manager with CPU/RAM sorting and `SIGTERM`/`SIGKILL` controls.
  - Systemd Service Manager (`start`, `stop`, `restart`, `enable`, `disable`, and live `journalctl` log viewer).
  - SSH Port Forwarding Manager (`-L` Local and `-R` Remote tunnels).
  - Visual Cron Job Scheduler and `raspi-config` hardware interface toggles (SSH, I2C, SPI, Serial, VNC, 1-Wire, Camera, PWM Fan).
- **Automated Verification Suite**:
  - 28/28 end-to-end integration tests (`tests/verify-all.js`) covering REST APIs, SFTP transfers, WebSocket PTY streams, GPIO toggles, and native `.exe` compilation.
