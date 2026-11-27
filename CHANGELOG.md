# Changelog

All notable changes to **PiPulse Studio** are documented in this file.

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
