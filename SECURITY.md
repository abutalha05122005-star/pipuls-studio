# Security Policy

## 🔒 Security Architecture

**PiPulse Studio** is designed as a local-first Windows desktop control plane for Raspberry Pi hardware:

1. **Loopback-Only Control Engine (`127.0.0.1`)**:
   - The embedded Express REST API and WebSocket PTY server bind exclusively to `127.0.0.1` (localhost). They are never exposed to external network interfaces.
2. **Direct SSH2 & SFTP Transport**:
   - All communication with your Raspberry Pi happens directly from your Windows machine over encrypted SSH-2 (`ssh2`) and SFTP channels. No third-party cloud relays or external telemetry servers are used.
3. **Credential & Key Handling**:
   - Connection profiles are stored locally on your Windows machine in `data/profiles.json` (which is excluded from Git tracking via `.gitignore`).
   - SSH private keys (`~/.ssh/id_ed25519`, `id_rsa`, or custom `.pem` paths) are read locally at connection time and never transmitted outside the SSH handshake.
4. **Explicit `sudo` Elevation**:
   - Remote file edits in protected directories (such as `/boot/firmware/config.txt` or `/etc/systemd/system/`) only invoke `sudo tee` when explicitly toggled by the user in the Remote Code Editor.

---

## 🛡️ Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |

---

## 🚨 Reporting a Vulnerability

If you discover a security vulnerability in PiPulse Studio (such as local loopback bypass, command injection in SSH shell helpers, or credential leakage):

1. **Do not open a public GitHub issue** with exploit details.
2. Open a private security advisory via the [GitHub Security Advisories tab](https://github.com/abutalha05122005-star/pipuls-studio/security/advisories/new) or contact the maintainer directly through GitHub.
3. Include steps to reproduce, affected OS/Node versions, and potential impact. We aim to respond within 48 hours.
