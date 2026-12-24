# Security

## Reporting a problem

Please report security problems privately to the maintainer, not in a public issue. Open a [private security advisory](https://github.com/abutalha05122005-star/pipuls-studio/security/advisories/new) with the steps to reproduce it.

## How PiPulse protects you

- **The vault** is encrypted with AES-256-GCM. Its key is sealed by a key in the Android Keystore that can't leave the phone, so a copied vault file can't be opened elsewhere.
- **The PIN** adds a second lock. The vault key is first encrypted with a key made from the PIN (PBKDF2-HMAC-SHA256, 300,000 rounds). After five wrong PINs the app waits 30 seconds, and the wait doubles with every further mistake, up to one hour.
- **Device identity.** The first time you connect, the app shows the device's key fingerprint and asks. If the key changes later, the connection is refused until you accept the new one.
- **sudo passwords** are kept in memory for the open connection only. They are sent on standard input and never appear in a command line or a log.
- **Commands are built safely.** Paths and names are checked and quoted before they reach a shell on the device.
- **Network traffic** goes only to the devices you connect to. The app asks for no permission except internet access.
- **Backups** are turned off, so vaults don't end up in cloud backups.

## What it does not protect against

- Someone who can use your unlocked phone can open a vault that has no PIN.
- On a rooted or compromised phone, other software may read what the app has open.
- Commands you run have the full rights of the account you sign in with, and root rights when you use `sudo`.
