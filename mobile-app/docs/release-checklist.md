# Release checklist

Automatic tests can't cover a real phone or real hardware. Go through this list on a real Android phone with a Raspberry Pi on the same network.

## Phone

- [ ] The APK installs, and the app opens from the launcher with the right icon
- [ ] A vault without a PIN opens by itself after the app is restarted
- [ ] A vault with a PIN refuses a wrong PIN, and opens in under 3 seconds with the right one
- [ ] The vault with a PIN locks after 5 minutes out of the app
- [ ] The keyboard doesn't cover the terminal, and turning the phone keeps the session
- [ ] Autocorrect and swipe typing don't break what you type in the terminal
- [ ] A downloaded file is in **Download/PiPulse** and opens in another app
- [ ] A file over 100 MB uploads and downloads, and **Stop** ends it
- [ ] Installing over an older version keeps the vault

## Raspberry Pi

- [ ] The fingerprint matches `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the Pi
- [ ] Sign-in works with a password and with a private key
- [ ] Temperature, CPU, memory and disk match `vcgencmd measure_temp`, `top`, `free` and `df` on the Pi
- [ ] `htop` and `nano` work in the terminal, including the arrow keys and Ctrl
- [ ] A service can be stopped and started, and its logs open
- [ ] With an LED on a free pin, high and low switch it
- [ ] Turning Wi-Fi off shows that the connection was lost, and connecting again works
- [ ] With Tailscale: devices are listed, and ping works

## Release

- [ ] `versionCode` is higher than in the last release, and `versionName` matches `CHANGELOG.md`
- [ ] The APK is signed with the release key: `apksigner verify --print-certs PiPulse-3.0.1.apk`
- [ ] The signing key has a backup outside this computer
- [ ] For Google Play: `targetSdk` meets the [current requirement](https://developer.android.com/google/play/requirements/target-sdk)
