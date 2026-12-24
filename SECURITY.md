# Security

## Reporting a problem

Please report security problems privately to the maintainer, not in a public issue. Open a [private security advisory](https://github.com/abutalha05122005-star/pipuls-studio/security/advisories/new) with the steps to reproduce it.

The Android app has its own page: [mobile-app/SECURITY.md](mobile-app/SECURITY.md). Version 2 gets no more fixes.

## How PiPulse Studio protects you

- **Saved passwords** are encrypted with Windows DPAPI under your Windows account. If secure storage is not available, the app refuses to save them. Other programs running under your own Windows account could still decrypt them, as with any app that uses DPAPI.
- **Device identity.** The first time you connect, the app shows the device's key fingerprint and asks. If the key changes later, the connection is refused until you accept the new one.
- **sudo passwords** are kept in memory for the open connection only. They are sent on standard input and never appear in a command line, in history or in a log.
- **No local web server.** Version 2 listened on port 3847. Version 3 opens no port, except the tunnels you create, and those listen on 127.0.0.1 only.
- **The interface is isolated.** It runs sandboxed, without Node.js, under a strict content security policy, and can only make the calls in `src/shared/contract.ts`. Every input is validated before it is used.
- **Commands are built safely.** Paths, names and other values are checked and quoted before they reach a shell on the device.
- **Network traffic** goes to the devices you connect to, and to your own network when you start a scan. The app contacts no other server.

## What it does not protect against

- Someone who can use your unlocked Windows session can use the app and show saved passwords.
- Commands you run have the full rights of the account you sign in with, and root rights when you use `sudo`.
