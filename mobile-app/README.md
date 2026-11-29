# PiPulse Mobile (Android)

Native Kotlin & Jetpack Compose Android companion app for connecting directly from your phone to your **Raspberry Pi** or **Kali Linux VM** over **Wi-Fi LAN** or **Tailscale (`100.x.y.z` / `.ts.net`)** via real **SSH2 & SFTP**.

## Key Features
- **Gmail Vault Sign-In (`AES-256-GCM`)**: Sign in with `@gmail.com` / `@googlemail.com` (or pick a Google account from your phone) with an optional 4–6 digit Vault PIN. All saved SSH passwords, private keys, devices, quick commands, and cloud notes are encrypted on-device using the **Android Keystore**.
- **Devices**: Add and manage Raspberry Pi and Kali Linux SSH targets (Password or Private Key PEM), connect in one tap, and inspect live hardware vitals (`CPU %`, `TEMP °C`, `RAM`, `DISK %`, uptime, kernel, and Tailscale IP).
- **Interactive SSH Terminal**: Full PTY shell (`xterm`) with automatic channel-ready synchronization, quick accessory keys (`CTRL+C`, `TAB`, `SUDO`, `Clear`), and a collapsible **Quick Commands (`⚡`)** sheet.
- **SFTP File Browser**: Browse remote directories with clickable breadcrumbs, **Upload from Phone**, **Download to `Downloads/PiPulse/`**, create folders, view/edit remote text & config files, and delete entries.
- **Control**: Segmented controls for **Services (`systemctl`)**, **Tailscale & Network (`tailscale status` / `ip`)**, and **GPIO (`pinctrl` / `raspi-gpio`)** — with automatic password-assisted `sudo` fallback for non-passwordless hosts.

---

## Install `PiPulseMobile.apk` on Android

### Option A — Copy APK directly to your phone
1. Transfer [`PiPulseMobile.apk`](./PiPulseMobile.apk) to your Android phone (USB, Drive, Nearby Share, etc.).
2. Tap `PiPulseMobile.apk` in your phone's **Files** app.
3. If prompted, enable **Install unknown apps** for your file manager and tap **Install**.

### Option B — Install via ADB (USB / Wireless Debugging)
```bash
adb install -r mobile-app/PiPulseMobile.apk
```

---

## First-Time Setup
1. Open **PiPulse** on your Android phone.
2. Tap **Choose Phone Google Account** or type your `@gmail.com` address, display name, and optional 4–6 digit Vault PIN.
3. On the **Devices** tab, tap **+ Add Device**, enter your Raspberry Pi or Kali VM LAN IP (`192.168.x.x` / `raspberrypi.local`) or Tailscale address (`100.x.y.z` / `*.ts.net`), SSH username, and password or PEM private key.
4. Tap **Connect** to view live vitals and access Terminal, Files, and Control.

---

## Build from Source
```powershell
$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-17.0.19.10-hotspot"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd mobile-app
.\gradlew.bat testDebugUnitTest assembleDebug
Copy-Item app\build\outputs\apk\debug\app-debug.apk PiPulseMobile.apk -Force
```
