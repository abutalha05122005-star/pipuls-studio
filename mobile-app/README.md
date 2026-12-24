# PiPulse for Android

Manage Raspberry Pi and other Linux machines from your phone over SSH: terminal, files, live health, services, network and GPIO pins.

PiPulse connects straight from your phone to the device. It has no account, no cloud service and no usage tracking. It is not affiliated with Raspberry Pi Ltd.

![Six screens: devices, terminal, files, services, network and GPIO](../docs/images/android.png)

## What it does

- **Devices.** Save machines with a password or a private key. While you are connected you see temperature, CPU, memory, disk and uptime.
- **Terminal.** A full terminal with a row for Ctrl, Tab, Esc, arrows and other keys, and saved quick commands.
- **Files.** Browse, upload, download, delete, create folders, and edit text files up to 512 KB.
- **Control.** Start, stop and restart services and read their logs. See network interfaces and Tailscale devices, and ping them. Set GPIO pins high or low.
- **Vault.** Devices, passwords and notes are encrypted on the phone, with an optional PIN.

## Install

Published versions are under [Releases](https://github.com/abutalha05122005-star/pipuls-studio/releases).

You need Android 10 or newer. Open `PiPulse-3.0.1.apk` on the phone and allow the installation when Android asks.

The device needs an SSH server. On Raspberry Pi OS, turn it on with `sudo raspi-config`, **Interface Options**, **SSH**. The phone must be on the same network, or both must be on the same Tailscale network.

This is a new app next to the older PiPulse Mobile (`com.pipulse.mobile`). Both can be installed at once, and devices from the older app have to be entered again.

## Good to know

- Without a PIN, anyone who can use your unlocked phone can open the vault. With a PIN, it locks 5 minutes after you leave the app. A forgotten PIN can't be reset.
- Nothing is backed up. If you lose the phone or uninstall the app, the vault is gone.
- Downloads are saved to **Download/PiPulse**.
- Android may stop a transfer or a terminal while PiPulse is in the background. Keep the app open during long transfers.

## Develop

You need JDK 17 or newer and the Android SDK with platform 37.1. Android Studio installs both.

```sh
./gradlew assembleDebug        # build app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # unit tests
```

The SSH tests are skipped unless a test server is running. In a disposable Linux container, start it with `PIPULSE_TEST_CONTAINER=1 sh test-server/server.sh`, and never on a machine you care about.

With that server running, this goes through the whole app on an emulator that runs in the same container:

```sh
./gradlew connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.key="$(base64 -w0 /tmp/pipulse-sshd/client_key)"
```

The debug build is a separate app (`com.pipulse.studio.debug`), because its tests delete its vaults.

The code is in `app/src/main/kotlin/com/pipulse/studio`: `ssh` holds the connection, `ops` everything the app does on a device, `vault` the encrypted storage, and `ui` the screens.

## Release

Every version has to be signed with the same key, or phones refuse the update. Create `keystore.properties` in this folder. Git ignores it.

```properties
storeFile=/path/to/pipulse-release.jks
storePassword=...
keyAlias=pipulse
keyPassword=...
```

Raise `versionCode` and `versionName` in `app/build.gradle.kts`, then:

```sh
./gradlew assembleRelease      # APK, to install directly
./gradlew bundleRelease        # AAB, for Google Play
```

Go through [docs/release-checklist.md](docs/release-checklist.md) before you publish.

## Licence

MIT. Bundled software is listed in [licenses.txt](app/src/main/assets/licenses.txt), which the app also shows in the vault menu.
