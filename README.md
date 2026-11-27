# PiPulse Studio — Raspberry Pi Windows Control Center

**PiPulse Studio** is a native Windows desktop application and full-stack control center for managing Raspberry Pi boards over SSH and SFTP. Built with a zero-dependency Node.js backend, modern dark-glass cockpit UI, and a compiled native Win32 launcher (`PiPulseStudio.exe`), it includes a built-in **Raspberry Pi 5 Live Simulator** so you can test every feature even without physical hardware connected.

---

## ✨ Key Features

### 1. 🖥️ Interactive SSH Terminal & Quick Command Deck
- **Full PTY Terminal**: Real-time interactive ANSI/xterm terminal over WebSocket (`ws://`) backed by `ssh2` shell streams (or an interactive Bash simulator).
- **1-Click Command Deck**: Instant shortcuts for system updates (`apt update && apt upgrade`), network diagnostics (`ip -br addr`), disk/memory health, top processes, kernel logs (`dmesg`), and reboot/shutdown controls.
- **Command History & Snippets**: Persistent command history with searchable quick-launch macros.

### 2. 📂 4-Way Drag & Drop SFTP File Manager
- **Dual-Pane Explorer**: Side-by-side **Local Windows PC** and **Remote Raspberry Pi (SFTP)** file browsers with breadcrumb navigation, file permissions, and size indicators.
- **4-Way Drag & Drop**:
  1. Drag files from **Local Pane → Remote Pane** to upload via SFTP.
  2. Drag files from **Remote Pane → Local Pane** to download directly to your Windows directory.
  3. Drag files directly from **Windows File Explorer → Remote Pane** to upload external files.
  4. Drag files from **Windows File Explorer → Local Pane** to copy into your active workspace.
- **Built-in Remote Code Editor**: View, edit, and save remote config files (`/boot/firmware/config.txt`, `.bashrc`, scripts, systemd units) directly in the studio, plus create folders, rename, chmod, and delete files.

### 3. 📊 Live Hardware Telemetry & 40-Pin GPIO Header Controller
- **Real-Time Telemetry**: Live gauges and sparklines for CPU Load, SoC Temperature (`vcgencmd measure_temp`), RAM & Swap usage, Disk usage, Network RX/TX throughput, throttling flags, and uptime.
- **Interactive 40-Pin GPIO Header**: Visual Raspberry Pi 40-pin physical header map (BCM & Physical pin numbering) with 1-click direction toggle (`IN` / `OUT` / `PWM`, `raspi-gpio` / `pinctrl` compatible) and `HIGH`/`LOW` state switching.

### 4. ⚙️ System Studio (Processes, Systemd, SSH Tunnels, Cron & Raspi-Config)
- **Process Manager**: Live process table with CPU/Memory sorting, search filter, and 1-click `SIGTERM` / `SIGKILL`.
- **Systemd Service Manager**: Inspect, start, stop, restart, enable, disable, and view `journalctl` logs for system services (`ssh`, `docker`, `nginx`, ` Mosquitto`, custom daemons).
- **SSH Port Forwarding & Tunnels**: Create and manage Local (`-L`) and Remote (`-R`) SSH tunnels with active port status tracking.
- **Cron Job Scheduler & Raspi-Config Toggles**: Manage crontab entries visually and toggle hardware interfaces (SSH, I2C, SPI, Serial, VNC, 1-Wire, Camera, Fan speed).

### 5. 🧪 Built-in Raspberry Pi 5 Live Simulator
- **Instant Demo Mode**: Connect in **Simulator Mode** (`Raspberry Pi 5 Model B Rev 1.0 - 8GB RAM`) with realistic CPU/thermal telemetry, virtual filesystem (`/home/pi`, `/etc`, `/var/log`, `/boot/firmware`), interactive GPIO state machine, systemd services, and simulated shell commands (`neofetch`, `vcgencmd`, `htop`, `pinout`, `pinctrl`, `df`, `free`, `ls`, `cat`, `gpio`).

---

## 🚀 Quick Start (Windows)

### Option A: Launch Native Windows Executable (`PiPulseStudio.exe`)
Double-click **`PiPulseStudio.exe`** in the root folder.
- Automatically locates Node.js, starts the local backend service on an available port (`127.0.0.1:3847+`), and launches the native app window (Edge/Chrome App Mode or Electron) with a Windows system tray icon.
- Run **`Install-PiPulse-Shortcuts.bat`** to create **Desktop** and **Start Menu** shortcuts with the custom PiPulse icon.

### Option B: Run from Command Line
```powershell
# Install dependencies
npm install

# Start the server and open the studio
npm run server
```
Then open `http://127.0.0.1:3847` in your browser, or run **`Launch-PiPulse.bat`**.

---

## 🛠️ Building the Native `.exe` & Icon

PiPulse Studio compiles a standalone Win32 launcher (`PiPulseStudio.exe`) using the built-in Windows .NET Framework C# compiler (`csc.exe`) with zero external build tools required:

```powershell
# Regenerate assets/pipulse.ico and compile PiPulseStudio.exe
npm run build:exe

# Run automated verification suite (API, SFTP, Terminal WS, GPIO, Native EXE)
npm test
```

---

## 📁 Project Structure

```text
├── PiPulseStudio.exe             # Compiled Native Windows Launcher (System Tray + App Window)
├── Install-PiPulse-Shortcuts.bat # Creates Desktop & Start Menu shortcuts
├── Launch-PiPulse.bat            # CLI batch launcher
├── Launch-PiPulse-Silent.vbs     # Windowless background VBScript launcher
├── main.js                       # Electron main process entry
├── preload.js                    # Electron contextBridge preload
├── assets/
│   ├── pipulse.ico               # Multi-resolution Windows icon (16px, 32px, 48px, 256px PNG)
│   └── pipulse.png               # High-res application icon
├── src/
│   ├── backend/
│   │   ├── server.js             # Express REST API + WebSocket PTY Terminal Server
│   │   ├── ssh-manager.js        # Real SSH2 + SFTP + Port Tunneling & Pi 5 Live Simulator
│   │   ├── sftp-transfer.js      # Bidirectional SFTP & local filesystem operations
│   │   ├── pi-ops.js             # Hardware telemetry, GPIO, Systemd, Cron, & Raspi-Config ops
│   │   ├── lan-scanner.js        # Automatic LAN Raspberry Pi subnet discovery
│   │   └── profile-store.js      # Persistent connection profiles & command history store
│   ├── frontend/
│   │   ├── index.html            # Single-page Studio UI layout
│   │   ├── styles.css            # Dark-glass cockpit theme & responsive grid
│   │   ├── app.js                # Core application controller & profile connection manager
│   │   ├── terminal-deck.js      # Interactive PTY terminal + Quick Command Deck
│   │   ├── file-manager.js       # 4-Way Drag & Drop Dual-Pane SFTP File Manager + Editor
│   │   ├── hardware-gpio.js      # Live Telemetry Gauges + 40-Pin Interactive GPIO Header
│   │   └── system-studio.js      # Processes, Systemd Services, SSH Tunnels, Cron & Config
│   └── native/
│       ├── PiPulseLauncher.cs    # C# Win32 Native Launcher + Tray Icon + Single-Instance Guard
│       └── generate-icon.js      # Programmatic ICO & PNG asset generator
└── tests/
    └── verify-all.js             # End-to-end integration test suite
```

---

## 📜 License

MIT License
