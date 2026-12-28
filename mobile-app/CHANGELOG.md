# Changelog

## 3.0.2

Fixes from a search for faults in 3.0.1.

- A text file you are editing stays open with everything you typed when the connection drops. Reconnect and save it.
- A tap next to a note no longer closes it and throws the text away.
- Replacing a file keeps its permissions. If the file is a link, the file it points to is replaced, not the link.
- Links to large files, devices and pipes are recognised, so opening one can't fill the memory.
- **Cancel** while connecting no longer ends in "Connection failed", also when you started another connection in the meantime.
- **Try again** uses the settings you just corrected.
- A device deleted while it connects does not come back.
- A refused login password is tried only once for `sudo`, and a user who may not use `sudo` is told so.
- A terminal that ends at once is shown as ended.
- An unexpected error ends one action with a message, not the whole app.
- After the last vault is deleted, the app offers to create a new one.

Polish:

- **Add device** and **Upload** stand out, and other buttons no longer look switched off.
- A high GPIO pin is green, as in the Windows app. It was the colour of a warning before.
- Services are Running, Stopped, Failed or Blocked, instead of the words systemd uses.
- Tailscale devices that are offline say so, and can't be pinged.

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
