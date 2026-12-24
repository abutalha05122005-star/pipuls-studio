# Changelog

## 3.0.1

- GPIO pins were not shown when `pinctrl` is in `/usr/local/bin` and needs root, as on Kali.

## 3.0.0

A rebuild with the same purpose and features as PiPulse Mobile.

### Changed

- "Sign in with Gmail" is now a vault on the phone. The old sign-in never contacted Google, and the notes were never in a cloud. You can still name the vault after your email address.
- You type directly in the terminal, so programs such as `nano`, `htop` and `top` work.
- The app asks before it trusts a new device, and refuses to connect if a trusted device shows another identity.
- An input pin is only turned into an output after you confirm it.
- Needs Android 10 or newer.

### Added

- A full terminal with colours, a cursor and scrollback, and more keys.
- Notice when a file changed on the device while you were editing it.
- Stop a transfer, and choose before files are replaced.
- A wait after wrong PINs, and automatic locking.
- Pull state and header pin number for every GPIO pin.
- Signed, smaller release builds.

### Fixed

- A stopped or failed upload no longer leaves a half-written file in place of the old one.
