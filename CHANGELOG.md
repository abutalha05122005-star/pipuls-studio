# Changelog

From version 3 on, the Android app has [its own changelog](mobile-app/CHANGELOG.md).

## 3.0.2

Fixes from a search for faults in 3.0.1.

### Nothing gets lost
- Closing the window or quitting asks first when a file or schedule has unsaved text.
- Reconnecting, or a schedule that changed on the device, no longer throws away a schedule you are editing, and neither does looking at another screen.
- Uploading two files with the same name from different folders keeps both. Before, one replaced the other.
- A file that is already being copied to a folder can't be copied there a second time at the same moment.

### Terminal and commands
- `sudo` typed on the command line works like in a terminal, also with `cd`, pipes and several commands in a line, and in the shells `fish`, `zsh` and `tcsh`.
- A user who may not use `sudo` is told so, instead of being asked for the password again and again.
- A refused login password is tried only once for `sudo`, so it does not lock the account.
- Closing a tab while its shell still starts no longer leaves that shell running on the device.
- The command history keeps what you had typed.

### Display
- An error from before a reconnect no longer stays on Health.
- A folder path you are typing in Files is no longer replaced when a folder finishes loading.
- Errors in Files stay visible until the next action, and the folder is refreshed after a transfer that failed halfway.
- Messages appear above dialogs, and success is only reported after it happened.
- The Ctrl+C button no longer wraps in a small window.
- The bars for processor cores and disks reach their full length. In a wide window they showed less than the number next to them.
- In a small window, the buttons to stop a process and to make a new file no longer go off the screen or onto a line of their own.
- Deleting a device closes its tabs and stops a connection that is still being made.

### Polish
- Dialogs start in the field you have to fill in, so you can type a password or a name straight away. A dialog that deletes, or that trusts a new device, starts on **Cancel**.
- The result of a command has a **Close** button.
- Disks show their name and size above a longer bar, and the health screen keeps an even layout in small windows.
- The form for a new tunnel fits on one line.
- Checkboxes and lists match the rest of the app. The temperature is left out at the top when the device has no sensor.

### Other
- A GPIO pin on a Raspberry Pi 5 can go back to **Not used**.
- **Find devices** no longer shows some other makers' devices as a Raspberry Pi, and knows one more Raspberry Pi address range.
- A clear message when the device allows no more sessions at once.

## 3.0.1

Fixes from the first run on Windows 11 with a Raspberry Pi 5.

- GPIO pins were not shown when `pinctrl` is in `/usr/local/bin` and needs root, as on Kali.
- Small disks such as `/boot/firmware` showed a rounded size.
- **Desktop**, **Documents** and **Pictures** in Files open the right folder when OneDrive moved it.
- **Find devices** searches up to 1,022 addresses instead of 254, which covers larger home networks.
- Small display faults in the import message, the search results, the open ports and the empty device list.

## 3.0.0

A full rebuild with the same features as version 2.

### Changed
- Ships as one Windows installer. Node.js is no longer needed.
- There is no local web server any more, so the tray items "Open in browser" and "Restart backend" are gone.
- Data moved from the app folder to `%APPDATA%\PiPulse Studio\data`, away from OneDrive. Devices can be imported from version 2.
- Passwords are encrypted with Windows DPAPI, instead of a key file stored next to them.
- Unknown devices are only trusted after you confirm the fingerprint.
- Closing the window quits the app. It asks first while tunnels or transfers are running.
- To drag a file from a device to Explorer, choose **Drag to Explorer** first, which prepares a copy.
- `Ctrl+K` and `Ctrl+1` to `Ctrl+5` go to the shell while you type in a terminal. Use `Ctrl+Shift+P` and `Alt+1` to `Alt+5` there.

### Fixed
- A damaged data file is kept and reported. Version 2 treated it as empty and then overwrote it.
- Files are written in full before they replace the old one, so a crash can't leave half a file.
- Saving a file or schedule that changed on the device in the meantime asks before overwriting.
- A Pi setting that can't be read is shown as unavailable. Version 2 showed it as off.

## [2.0.0] - 2026-11-29 — Final Polished Release (Zero-Bloat Desktop + Standalone Android)

### Fixed & Upgraded (Backend & SSH Reliability)
- **Persistent SFTP Channel & SSH Concurrency Guard (`src/backend/ssh-manager.js`)**:
  - Replaced per-operation SFTP session setup with a persistent cached SFTP channel per real SSH session (with automatic recovery on close/error).
  - Added per-session SSH exec concurrency semaphore (`MAX_CONCURRENT_EXECS = 4`) to prevent exhausting OpenSSH's `MaxSessions=10`.
  - Added password-assisted `sudo` fallback (`execSudoCommand`) for non-passwordless Raspberry Pi / Ubuntu / Kali users across GPIO, services, process kill, `raspi-config`, Tailscale SSH, and `sudo` remote file edits (kept strictly in-memory, never serialized, wiped on disconnect).
  - Fixed real-SSH `$HOME` detection on connect so custom usernames (e.g., `talha`) automatically resolve their true home directory.
- **Accurate Real-Hardware Telemetry & System Parsers (`src/backend/pi-ops.js`, `src/backend/server.js`)**:
  - Real per-core CPU delta sampling (`/proc/stat`), live per-interface `rxKbps`/`txKbps` (`/proc/net/dev`), hwmon/Pi 5 PWM fan RPM (`null` when absent instead of fake `0`), and `wlan0` Wi-Fi signal `dBm`.
  - Fixed `ps` process parsing for commands with spaces, filtered phantom `not-found` systemd units, and fixed listening socket address formatting (`localAddress:port` instead of `0.0.0.0`).
  - Added loopback-only `POST /api/fs/local/reveal` (native `explorer.exe`) and `GET /api/fs/local/ssh-keys` (`~/.ssh` key picker) so desktop features work seamlessly in Edge/Chrome App Mode via `PiPulseStudio.exe`.

### Visual Polish & UI Decluttering
- **File Manager (`src/frontend/file-manager.js`)**:
  - Switched both file tables to `table-layout: fixed` with explicit `<colgroup>` widths and ellipsis truncation — eliminating all horizontal overflow and column clipping at `1440×900` and `1080×720`.
  - Collapsed the 4-row pane header into a sleek 2-row layout (Quick-Jump dropdown + Up button + Path + Filter), added remote **Rename**, **Local File Editor**, clickable octal `chmod` pills, safe delete confirmation modals, and a responsive `<880px` horizontal transfer bridge.
- **Terminal (`src/frontend/terminal-deck.js`)**:
  - Upgraded to live interactive PTY keystroke streaming (arrow history, tab completion, `Ctrl+D`/`Ctrl+Z`, hidden `sudo` passwords) + `ResizeObserver` automatic `term:resize`.
  - Converted **⚡ Macros & History** in Workspace split mode (and `<1180px`) into an in-pane slide-over overlay so it never gets clipped by the split divider.
  - Fixed disconnected tab dots (slate when offline, glowing emerald only when connected).
- **Hardware & GPIO (`src/frontend/hardware-gpio.js`) & System Studio (`src/frontend/system-studio.js`)**:
  - Replaced full-DOM 2-second redraws with flicker-free in-place telemetry patching so GPIO button clicks and scroll position are never disrupted.
  - Split overloaded **Tailscale & Net** into clean **Tunnels & Net** and **Tailscale & Scan** tabs, lazy-loaded each tab on demand, decluttered Services row actions, and unified centered empty-state cards with 1-click saved-device connect buttons.
- **Titlebar, Theme & Modals (`src/frontend/index.html`, `styles.css`, `app.js`)**:
  - Added `color-scheme: dark` across `:root` and all `<select>` elements (eliminating white native dropdown popups), fixed emerald/cyan button hover contrast, hid disconnected telemetry ghosts and Electron-only window buttons in browser/App Mode, synced modal `aria-hidden`, and fixed Security modal scrolling & masking.

### Standalone Android App (`mobile-app/PiPulseMobile.apk`)
- Added automatic password-assisted `sudo` fallback in `PiSshClient.kt` for `controlService()` and `setGpioLevel()`.
- Fixed interactive shell race condition in `MainViewModel.kt` so commands wait for the SSH shell channel to open before transmitting.
- Added width constraint on top bar device pill in `MainActivity.kt` to prevent long hostnames from crowding the header.

### Verification
- Updated `tests/verify-all.js` to verify clean no-bloat production defaults (zero demo profiles, demo connect blocked, `/mobile` removed from PC backend) alongside full end-to-end integration, security hardening, `PiPulseStudio.exe`, and `mobile-app/PiPulseMobile.apk`.

## [1.3.1] - 2026-11-28 — Hardened Security Vault View/Copy & Responsive Titlebar Polish

### Added & Improved
- **Security & Encryption Center Secret Masking (`👁️ View` / `🙈 Hide` + `📋 Copy` + 15s Auto-Hide)**:
  - Saved vault passwords, active session host-key `SHA-256` fingerprints, and `known_hosts` fingerprints are now masked by default in the Security & Encryption Center (`🛡️ AES-256 • HARDENED`).
  - Added per-item **`👁️ View` / `🙈 Hide`** toggles with an automatic **15-second auto-hide** timer and **`📋 Copy`** clipboard buttons.
- **Loopback-Only Secret Reveal Endpoint (`POST /api/security/reveal-secret`)**:
  - Enforces strict `127.0.0.1` / `localhost` loopback verification before decrypting or unmasking a requested profile secret or host-key fingerprint on demand.
- **Polished Responsive Titlebar (`src/frontend/styles.css`, `src/frontend/index.html`)**:
  - Fixed overlapping titlebar buttons across desktop and laptop viewport widths with clean flex wrapping, spacing, and responsive breakpoints.
- **43/43 End-to-End Verification Suite (`tests/verify-all.js`)**:
  - Expanded automated verification coverage to **43/43 passing checks**, validating loopback secret reveal, secret masking, responsive UI/API integrity, Mobile PWA + Gmail Sync, Tailscale/Kali NetSec, and `PiPulseStudio.exe`.

## [1.3.0] - 2026-11-27 — PiPulse Mobile Phone App & Gmail Cloud Sync Edition

### Added
- **PiPulse Mobile Phone App (`/mobile` Installable PWA — `src/frontend/mobile.html`, `mobile.css`, `mobile.js`, `manifest.json`, `sw.js`)**:
  - Dedicated touch-first mobile application designed for iOS and Android phones with a 5-tab frosted-glass bottom thumb navigation bar (`🏠 Hub`, `⚡ Terminal`, `📁 Files`, `🎛️ Control`, `👤 Account`), installable Web App Manifest (`manifest.json`), and network-first Service Worker (`sw.js`).
  - Live 2×2 Vitals Bento Grid (CPU load, SoC temperature & health badge, RAM usage, disk & `tailscale0` throughput), 1-tap device switching between Raspberry Pi 5 and Kali Linux Tailscale VM, and 6 quick-action hardware tiles.
- **Gmail Sign-In & Encrypted Per-User Workspace Sync (`src/backend/mobile-auth.js`)**:
  - Strict `@gmail.com` / `@googlemail.com` authentication (`POST /api/mobile/auth/gmail`) with 1-tap preset accounts, optional 4–6 digit salted SHA-256 vault PIN, and HMAC-SHA256 signed session tokens.
  - Per-user encrypted workspace vault (`data/mobile-users.json`) syncing saved **Raspberry Pi & Kali Tailscale profiles**, **Favorite Quick Macros**, **Gmail Cloud Clipboard & Notes** (with 1-tap copy and terminal execution), and **Pinned Remote Files** (`GET /api/mobile/auth/me`, `GET / POST /api/mobile/workspace`).
- **Touch SSH Terminal with Tactile Accessory Key Bar**:
  - Full-duplex mobile WebSocket PTY terminal with automatic REST `/api/exec` fallback, command history, and a tactile horizontal key bar (`ESC`, `TAB`, `CTRL+C`, `SUDO`, `▲ UP`, `▼ DOWN`, `tailscale status`, `nmap -F`, `htop`, `clear`) with haptic feedback (`navigator.vibrate`).
- **Mobile SFTP File Browser & Phone Camera/File Upload**:
  - Touch-friendly remote SFTP explorer with path bookmark chips (`/home/pi`, `/home/kali`, `/boot/firmware`, `/etc`, `/var/log`, `/tmp`), direct phone photo/file upload (`POST /api/fs/upload-drop`), 1-tap file download, bottom-sheet remote code editor with **`sudo` Save**, and 1-tap Gmail file pinning.
- **Pocket 40-Pin GPIO, Tailscale Mesh & Kali NetSec Control**:
  - Segmented mobile control deck for **Tailscale & Kali** (WireGuard peer ping, SSH switch, Tailscale SSH enablement, mobile Nmap port recon), **40-Pin GPIO** (touch `IN`/`OUT` and `HIGH 3.3V`/`LOW 0V` toggles), and **Services & Tasks** (1-tap `systemd` service start/stop/restart/logs and process termination).
- **Desktop QR Code Pairing & Live Phone Emulator (`src/frontend/index.html`, `src/frontend/app.js`)**:
  - New **`📱 Phone App`** titlebar button and Command Palette action opening the **PiPulse Mobile Phone App & Gmail Sync Modal** (`#mobile-pairing-modal`).
  - Zero-dependency inline SVG QR code generator (`GET /api/mobile/pairing`), copyable **Tailscale Mesh** (`http://100.x.y.z:3847/mobile`) and **Wi-Fi LAN** (`http://192.168.x.x:3847/mobile`) mobile URLs, active Gmail mobile session revocation, and an embedded interactive iPhone/Android live preview frame (`#mobile-preview-iframe`).
- **42/42 End-to-End Verification Suite (`tests/verify-all.js`)**:
  - Added Section 7 (**PiPulse Mobile App & Gmail Auth Verification Suite**) testing mobile PWA asset serving & `node --check src/frontend/mobile.js`, non-Gmail HTTP 400 rejection, valid Gmail Sign-In & synced profiles, Cloud Note & Pinned File workspace persistence, QR pairing SVG generation, and session logout/token revocation.

## [1.2.0] - 2026-11-27

### Added & Hardened
- **AES-256-GCM Encrypted Credential Vault (`src/backend/profile-store.js`)**:
  - Automatic encryption at rest (`enc:gcm:v1:<iv>:<authTag>:<ciphertext>`) for all saved profile passwords and SSH key passphrases in `data/profiles.json` using `aes-256-gcm` with a `crypto.scryptSync` key derived from `data/.vault.key` and host identity.
  - Full secret redaction across REST APIs (`GET /api/profiles`, `POST /api/profiles`) so passwords and passphrases are never exposed to browser memory (`password: ""`, `hasPassword: true`, `vaultEncrypted: true`), while `sshManager.connect()` transparently decrypts saved credentials in backend memory.
- **SSH-2.0 Host Key Verification & TOFU `SHA-256` Fingerprint Vault (`data/known_hosts.json`)**:
  - Trust-On-First-Use (TOFU) `SHA-256` fingerprint verification during SSH handshakes to block Man-in-the-Middle (MITM) host key mismatches, plus `GET /api/security/status` and `DELETE /api/security/known-hosts/:id` endpoints to inspect and revoke trusted host keys.
- **Anti-CSRF Cross-Origin, Anti-DNS-Rebinding & Strict CSP Hardening (`src/backend/server.js`)**:
  - Loopback `Host` header guard (`127.0.0.1` / `localhost`) and `Origin` header CSRF protection blocking external cross-origin requests with `HTTP 403 Forbidden` across REST and WebSocket (`/ws`) endpoints.
  - Hardened security headers on every response (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy`).
- **Shell Command Injection & SFTP Path Traversal Prevention (`src/backend/pi-ops.js`, `src/backend/sftp-transfer.js`)**:
  - Strict identifier allowlists, integer PID/GPIO validation, flag-injection blocking, and single-quote shell argument escaping across process termination, systemd controls, GPIO mutations, `raspi-config`, Tailscale ping, and Kali NetSec port auditing.
  - SFTP relative path sanitization blocking `..` path traversal and null bytes (`\0`) in multipart drop uploads and native drag staging.
- **Security & Encryption Center UI & Obsidian Theme Polish (`src/frontend/*`)**:
  - New **`🛡️ AES-256 • HARDENED`** titlebar badge and **Security & Encryption Center** modal displaying the live `A+ (Hardened)` security posture grade, 6 security pillars, active session `SHA256:...` transport fingerprint, and trusted `known_hosts` management table.
  - Polished dark obsidian cards with crisp top-edge specular highlights, smooth focus states, `🔒 AES-256 Vault` profile badges, and strict `escapeHtml()` DOM XSS sanitization.
- **38/38 End-to-End Verification Suite (`tests/verify-all.js`)**:
  - Added Section 6 (**Security & Hardening Verification Suite**) testing AES-256-GCM on-disk encryption & redaction, CSP/nosniff/DENY security headers, `/api/security/status` posture, HTTP 403 CSRF blocking, and command injection rejection across 4 attack vectors.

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
