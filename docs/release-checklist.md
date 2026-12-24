# Release checklist

Automatic tests can't cover Windows itself or real hardware. Go through this list on a Windows 10 or 11 PC with a Raspberry Pi on the same network.

## Automatic checks

- [ ] `npm run typecheck` and `npm test` pass
- [ ] `npm run test:ssh` and `npm run test:app` pass in a Linux container
- [ ] `npm run check:device` passes against a real Pi

## Windows

- [ ] The installer runs without administrator rights, and the app opens from the Start menu
- [ ] The window can be moved, minimised, maximised, snapped and closed
- [ ] A saved password still works after the app is restarted
- [ ] **Import from PiPulse 2** brings devices over, and the old folder is unchanged
- [ ] The tray icon opens the window, disconnects a device and quits
- [ ] A deleted local file is in the Recycle Bin
- [ ] Files dropped from Explorer upload, and **Drag to Explorer** saves a file to the desktop
- [ ] A tunnel opens in the browser
- [ ] Closing the window during a transfer asks first
- [ ] Installing over an older version keeps saved devices
- [ ] Uninstalling removes the app and keeps `%APPDATA%\PiPulse Studio\data`

## Raspberry Pi

- [ ] **Scan network** finds the Pi
- [ ] The fingerprint matches `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the Pi
- [ ] Temperature, throttling, fan and Wi-Fi values match `vcgencmd` and `iw` on the Pi
- [ ] With an LED on a free pin, high and low switch it. **All outputs low** leaves inputs alone
- [ ] A service can be stopped and started, and its logs open
- [ ] An Interface switch such as I2C changes and shows the right state in `raspi-config`
- [ ] Restart brings the Pi back, and **Reconnect** works
- [ ] Shut down turns the Pi off
- [ ] With Tailscale: devices are listed, ping works, and sign-in with Tailscale SSH works

## Release

- [ ] The version in `package.json` and `CHANGELOG.md` match
- [ ] The installer is code signed, or the release notes explain the SmartScreen warning
