# Contributing to PiPulse Studio

Thank you for your interest in contributing to **PiPulse Studio**! This document covers setting up your development environment, building both deliverables (`PiPulseStudio.exe` and `mobile-app/PiPulseMobile.apk`), and running the verification suites.

---

## 🛠️ Development Environment Setup

### Desktop Prerequisites (Windows)
- **OS**: Windows 10 or Windows 11 (x64 / ARM64)
- **Node.js**: v18.0.0 or newer
- **.NET Framework C# Compiler**: Included natively in Windows (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`) for compiling `PiPulseStudio.exe`

### Android Prerequisites (Optional — `mobile-app/`)
- **JDK**: JDK 17 (`JAVA_HOME`)
- **Android SDK**: API 36 / Build-Tools 36.0.0 (`ANDROID_HOME`)

### Clone & Install
```powershell
git clone https://github.com/abutalha05122005-star/pipuls-studio.git
cd pipuls-studio
npm install
```

---

## 🚀 Running in Development Mode

```powershell
# Start the local loopback Express + WebSocket backend on 127.0.0.1:3847
npm run server
```

Open `http://127.0.0.1:3847` in your browser, or double-click `PiPulseStudio.exe` to open the native Windows desktop app window + System Tray icon.

---

## 🔨 Building Deliverables

### 1. Windows Desktop Launcher (`PiPulseStudio.exe`)
Whenever you modify `src/native/PiPulseLauncher.cs` or `src/native/generate-icon.js`, rebuild the executable:
```powershell
npm run build:exe
```

### 2. Standalone Native Android App (`mobile-app/PiPulseMobile.apk`)
```powershell
cd mobile-app
.\gradlew.bat testDebugUnitTest assembleDebug
Copy-Item app\build\outputs\apk\debug\app-debug.apk PiPulseMobile.apk -Force
```

---

## 🧪 Running the Verification Suite

Before submitting a Pull Request, ensure all **39/39** automated integration & security checks pass:

```powershell
npm test
```

The verification suite (`tests/verify-all.js`) verifies:
1. Syntax validation (`node --check`) across all backend and frontend modules + v2.0.0 DOM contracts
2. **Clean Production No-Bloat Check**: Confirms zero demo profiles are exposed and simulator connections are blocked unless `PIPULSE_TEST_MODE=1` is set
3. Local Windows FS endpoints (`/api/fs/local/*`, `/api/fs/local/reveal`, `/api/fs/local/ssh-keys`)
4. Remote SFTP operations (list, mkdir, write, read, rename, chmod, delete) and 4-way bidirectional transfers
5. Live Hardware Telemetry, `vcgencmd` throttling decoder, and 40-pin GPIO state mutations
6. System Studio (Processes, Systemd Services & Logs, SSH Port Tunnels, Tailscale Mesh, NetSec Audit, Cron, `raspi-config`)
7. Interactive WebSocket PTY (`term:open`, `term:resize`, `term:input`, `term:data`) and live telemetry streaming
8. Security Hardening (AES-256-GCM vault at rest, API redaction, loopback-only secret reveal, anti-CSRF/loopback guards, command injection prevention)
9. Deliverable integrity for both `PiPulseStudio.exe` and `mobile-app/PiPulseMobile.apk`

---

## 📐 Architecture Guidelines

- **Zero Demo Bloat in Production**: Never ship pre-seeded fake devices in `data/profiles.json` or `GET /api/scan`. Any test simulator code must remain strictly gated behind `PIPULSE_TEST_MODE=1`.
- **Keep PC and Android Strictly Separate**: The Windows desktop backend binds strictly to `127.0.0.1` loopback; the Android app in `mobile-app/` connects directly to target devices over SSH2/SFTP.
- **Pi 5 + Legacy Pi Compatibility**: Hardware helpers in `src/backend/pi-ops.js` must support both Raspberry Pi 5 (`pinctrl`, `/boot/firmware/config.txt`) and legacy Pi 4/3/Zero fallbacks (`raspi-gpio`, `/sys/class/gpio`, `/boot/config.txt`), plus automatic `sudo` fallback via `sshManager.execSudoCommand`.
- **Respect OpenSSH Session Limits**: Keep real SSH sessions lightweight with the persistent SFTP channel, `MAX_CONCURRENT_EXECS` concurrency queue, and lazy-loaded UI tabs.
