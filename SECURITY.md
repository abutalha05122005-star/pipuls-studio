# Security Policy & Architecture

## 🛡️ A+ Hardened Local & SSH Security Architecture

**PiPulse Studio v2.0.0** is engineered as a hardened, local-first Windows desktop control center for Raspberry Pi boards, Kali Linux VMs, and Tailscale Mesh VPN nodes, paired with a standalone native Android app (`mobile-app/`). It enforces defense-in-depth across six core security pillars:

### 1. 🔒 AES-256-GCM Encrypted Credential Vault & Memory Redaction
- **At-Rest Encryption (`AES-256-GCM`)**: All saved profile passwords and SSH key passphrases in `data/profiles.json` are encrypted at rest using **AES-256-GCM** (`enc:gcm:v1:<iv>:<authTag>:<ciphertext>`) with a 96-bit random IV, 128-bit authentication tag, and a 256-bit key derived via `crypto.scryptSync` from a local machine master key (`data/.vault.key`) bound to the Windows host and OS user context.
- **Zero Plaintext on Disk**: Plaintext credentials are never written to `data/profiles.json`. Any legacy plaintext entry is automatically upgraded to `enc:gcm:v1:...` on load.
- **API Redaction & Loopback-Only On-Demand Reveal**: `GET /api/profiles` and `POST /api/profiles` redact all `password` and `passphrase` values (`password: ""`, `hasPassword: true`, `vaultEncrypted: true`). Unmasking secrets in the **Security** modal uses loopback-only `POST /api/security/reveal-secret` with an automatic 15-second auto-hide timer.
- **Ephemeral In-Memory `sudo` Handling**: When password-assisted `sudo` elevation (`execSudoCommand`) is needed for non-passwordless Linux hosts, the password is kept strictly in backend session memory (`_sudoPassword`), never serialized into API responses, and wiped immediately on disconnect.
- **Standalone Android Vault**: The native Android app (`mobile-app/`) encrypts saved credentials and notes locally on-device with **Android Keystore AES-256-GCM** and an optional Vault PIN.

### 2. 🏠 Strict `127.0.0.1` Loopback Isolation
- The embedded Express REST API and WebSocket PTY server bind exclusively to the local loopback interface (`127.0.0.1:3847`).
- All requests — including local desktop helpers (`POST /api/fs/local/reveal`, `GET /api/fs/local/ssh-keys`, `POST /api/security/reveal-secret`) — reject non-loopback sources with `HTTP 403 Forbidden`.

### 3. 🛡️ Anti-CSRF Cross-Origin & Anti-DNS-Rebinding Guard
- **Host Header Verification (Anti-DNS-Rebinding)**: Every incoming HTTP request is validated against an allowlist of local loopback `Host` headers (`127.0.0.1` / `localhost`). External domain `Host` headers are rejected with `HTTP 403 Forbidden`.
- **Origin Verification (Anti-CSRF)**: Cross-origin requests from external websites (e.g. `Origin: https://evil.attacker.com`) are blocked with `HTTP 403 Forbidden` across both REST endpoints and WebSocket (`/ws`) handshakes (WebSocket policy violation code `1008`).

### 4. 🔑 SSH-2.0 Host Key Verification (TOFU `SHA-256` Fingerprint Vault)
- Connections use **Trust-On-First-Use (TOFU) `SHA-256` Host Key Verification** backed by `data/known_hosts.json`.
- During the SSH handshake, the remote server's host key is hashed with `SHA-256` (`SHA256:...`) and compared against the trusted host key vault. Unexpected host key changes abort the connection (MITM protection) until explicitly reviewed or revoked in the **Security** modal.

### 5. 🧱 Shell Metacharacter & SFTP Path Traversal Prevention
- **Strict Command & Identifier Validation**: All operational parameters passed to remote SSH helpers (`killProcess`, `controlService`, `getServiceLogs`, `setGpioPin`, `setRaspiConfig`, `pingTailscalePeer`, `runNetSecAudit`) enforce strict regex allowlists, integer bounds, and single-quote shell escaping. Any payload containing shell metacharacters (`;`, `&`, `|`, `` ` ``, `$`, `(`, `)`, `<`, `>`, newlines, null bytes, or leading `-` flag injection) is rejected before execution.
- **SFTP & Local Path Traversal Guard**: Relative file paths in multipart drop uploads and native drag staging are sanitized to reject `..` traversal segments and null bytes (`\0`).

### 6. 📜 Strict Content-Security-Policy (CSP), Hardened Headers & DOM XSS Sanitization
- Every HTTP response enforces:
  - `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss: http: https:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
- All dynamic filenames, process rows, service units, and host metadata rendered in the frontend pass through HTML entity escaping (`escapeHtml`) to prevent DOM XSS.

---

## 🛡️ Supported Versions

| Version | Supported          | Security Posture |
| ------- | ------------------ | ---------------- |
| 2.0.x   | :white_check_mark: | `A+ (Hardened)` — Zero-Bloat Loopback Desktop, AES-256-GCM Vault, In-Memory `sudo` Wipe, TOFU SHA-256, Standalone Android Keystore Vault |
| 1.3.x   | :x:                | Superseded by 2.0.0 |
| 1.2.x   | :x:                | Superseded by 2.0.0 |

---

## 🚨 Reporting a Vulnerability

If you discover a security vulnerability in PiPulse Studio (such as local loopback bypass, command injection in SSH shell helpers, or credential leakage):

1. **Do not open a public GitHub issue** with exploit details.
2. Open a private security advisory via the [GitHub Security Advisories tab](https://github.com/abutalha05122005-star/pipuls-studio/security/advisories/new) or contact the maintainer directly through GitHub.
3. Include steps to reproduce, affected OS/Node/Android versions, and potential impact. We aim to respond within 48 hours.
