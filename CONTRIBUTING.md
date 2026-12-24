# Contributing

Bug reports and pull requests are welcome.

- **Desktop app:** the code is in the root folder. See [Develop](README.md#develop).
- **Android app:** the code is in `mobile-app`. See its [Develop](mobile-app/README.md#develop) section.

Before you open a pull request:

- Run `npm run typecheck` and `npm test` for the desktop app, or `./gradlew testDebugUnitTest lintRelease` in `mobile-app`.
- Run the tests that need an SSH server only in a disposable Linux container. The server script creates users and changes `sudo`.
- Add a test for a bug you fix.
- Leave passwords, keys and addresses of your own devices out of issues, logs and screenshots.
