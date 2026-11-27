# Contributing to PiPulse Studio

Thank you for your interest in contributing to **PiPulse Studio**! This document covers setting up your development environment, building the native Windows launcher, and running the verification suite.

---

## 🛠️ Development Environment Setup

### Prerequisites
- **OS**: Windows 10 or Windows 11 (x64 / ARM64)
- **Node.js**: v18.0.0 or newer
- **.NET Framework C# Compiler**: Included natively in Windows (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`) for compiling `PiPulseStudio.exe`

### Clone & Install
```powershell
git clone https://github.com/abutalha05122005-star/pipuls-studio.git
cd pipuls-studio
npm install
```

---

## 🚀 Running in Development Mode

```powershell
# Start the local Express + WebSocket backend server on 127.0.0.1:3847
npm run server
```

Open `http://127.0.0.1:3847` in your browser, or run `npm start` to launch inside Electron if installed.

---

## 🔨 Building `PiPulseStudio.exe` and Icons

Whenever you modify `src/native/PiPulseLauncher.cs` or `src/native/generate-icon.js`, rebuild the native Windows executable:

```powershell
# Regenerates assets/pipulse.ico, assets/pipulse.png, and compiles PiPulseStudio.exe
npm run build:exe
```

---

## 🧪 Running the Integration Test Suite

Before submitting a Pull Request, ensure all **28/28** automated integration checks pass:

```powershell
npm test
```

The test suite (`tests/verify-all.js`) spins up an isolated backend instance, connects to the built-in **Raspberry Pi 5 Live Simulator**, and verifies:
1. Profile CRUD & LAN Discovery Scanner
2. Real-time Hardware Telemetry & `vcgencmd` throttling decoder
3. 40-Pin GPIO direction (`IN`/`OUT`) & logic level (`HIGH`/`LOW`) mutations
4. Bidirectional SFTP upload, download, remote editing, `chmod`, and deletion
5. Systemd service control, Process Task Manager, Cron scheduling, and SSH Port Tunnels
6. Interactive WebSocket PTY terminal stream execution
7. Native PE32+ executable (`PiPulseStudio.exe`) header & asset integrity

---

## 📐 Code Style & Architecture Guidelines

- **Zero Unnecessary Bloat**: Keep the backend lightweight (`express`, `ssh2`, `ws`) so cold-start from `PiPulseStudio.exe` stays under 500ms.
- **Pi 5 + Legacy Pi Compatibility**: Hardware commands in `src/backend/pi-ops.js` must support both Bookworm/Pi 5 tools (`pinctrl`, `/boot/firmware/config.txt`) and legacy Bullseye/Pi 4 fallbacks (`raspi-gpio`, `/sys/class/gpio`, `/boot/config.txt`).
- **Simulator Parity**: Every new hardware or system endpoint must work seamlessly in both real SSH mode and the built-in Pi 5 Simulator (`src/backend/ssh-manager.js`).
