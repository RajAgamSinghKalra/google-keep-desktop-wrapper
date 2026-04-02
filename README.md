# Keeps Desktop

Keeps Desktop is a Windows app for people who want Google Keep to feel like a real desktop app instead of another browser tab.

It does not try to replace Keep, reimplement Keep, or sync your notes on its own. It simply wraps the official Google Keep web app in a desktop shell and adds the parts that make sense on Windows: profile isolation, tray behavior, launch-on-startup options, recovery tools, local settings, and packaged releases.

If all you want is "Google Keep, but with proper desktop behavior," that is the point of this project.

This is an unofficial project and is not affiliated with, endorsed by, or supported by Google.

Project links:

- Repository: https://github.com/RajAgamSinghKalra/google-keep-desktop-wrapper
- Releases: https://github.com/RajAgamSinghKalra/google-keep-desktop-wrapper/releases
- Issues: https://github.com/RajAgamSinghKalra/google-keep-desktop-wrapper/issues

## Download

The easiest way to get the app is from the repository's **Releases** page:

https://github.com/RajAgamSinghKalra/google-keep-desktop-wrapper/releases

You will usually see two Windows downloads:

- `Keeps Desktop Setup x.y.z.exe`
  This is the normal installer. Most people should use this one.
- `Keeps Desktop-x.y.z-win.zip`
  This is the portable package. Use it if you do not want to run the installer.

Example release files currently look like this:

- `Keeps Desktop Setup 0.1.0.exe`
- `Keeps Desktop-0.1.0-win.zip`

## What It Actually Does

Under the hood, this project is intentionally simple:

- Google Keep still handles your notes, checklists, labels, reminders, and account data.
- Keeps Desktop handles the wrapper around it.
- Each profile gets its own persistent Electron partition, so work and personal sessions can stay separate.
- The wrapper adds multi-window profile support, tray controls, startup behavior, update channels, onboarding, and recovery tools.

It does **not** use Google APIs, custom OAuth, or DOM injection hacks.

## Why This Exists

Google Keep works well, but the web version does not feel great if you keep it open every day on Windows. This project exists to solve that practical problem without turning into a fake "Keep clone."

The design goal is pretty strict:

- keep the app small
- keep the wrapper secure
- do not touch user note content
- do not invent unnecessary features

## What You Get

- Multiple profile windows at the same time
- One isolated session per profile
- Tray menu and quick window controls
- Launch at login, start minimized, and restore previous windows
- Local settings window served from `app://local`
- Recovery tools for sign-in trouble, network failures, cookie cleanup, and crashed renderer processes
- Stable and beta update channels
- Diagnostics export for wrapper issues

## Important Limitation

There is one thing worth being very direct about: Google can block sign-in inside embedded browsers.

That means this app can work perfectly for one account and still hit Google's embedded-browser restrictions for another account, network, or rollout. Keeps Desktop does not try to "work around" that with shady tricks. If Google blocks the embedded flow, the app surfaces recovery options and lets you fall back to the normal browser.

So if you install this, you should think of it as:

"A desktop shell around Keep, as long as Google allows the embedded session."

Not:

"A guaranteed permanent replacement for using Keep in a browser tab."

## Platform Support

Right now this project is aimed at:

- Windows 10
- Windows 11
- x64 builds

## Updates

Updates are distributed through GitHub Releases.

- `latest` is the normal stable channel
- `beta` is for preview builds

Development builds do not behave like production builds here, so if you are running from source, it is normal for updater behavior to be limited or disabled.

## Development

If you want to run the project locally:

```bash
npm install
npm run build
npm run dev
```

Useful commands:

- `npm run test`
  Build the app, run unit tests, and run the Playwright coverage.
- `npm run test:e2e:packaged`
  Build an unpacked Windows app and run packaged smoke tests against it.
- `npm run test:perf`
  Record a non-blocking startup benchmark into `test-results/perf/perf-results.json`.
- `npm run test:perf:strict`
  Turn that benchmark into a failing gate when you want a hard comparison.
- `npm run security:scan`
  Run Electronegativity against the project.
- `npm run validate:metadata`
  Check version, release channel, and release metadata consistency.

Helpful environment flags while developing:

- `KEEPS_KEEP_URL=about:blank`
  Useful when you want to test shell behavior without loading the live Keep site.
- `KEEPS_DISABLE_TRAY=1`
  Useful for smoke tests and automation.
- `KEEPS_OPEN_SETTINGS_ON_START=1`
  Starts directly in the local settings surface.
- `KEEPS_START_BLOCKED=1`
  Opens the recovery UI immediately for testing.

## Release Process

The release flow is meant to be GitHub-friendly and boring in the best possible way.

Before a tagged release is published, the workflow is supposed to:

- validate version and channel metadata
- run tests
- run audit and security scanning
- build the Windows artifacts
- smoke-test the packaged app
- publish the exact validated artifacts to GitHub Releases

Release metadata is injected at build time through:

- `KEEPS_GH_OWNER`
- `KEEPS_GH_REPO`
- `GH_TOKEN`

Signed Windows releases also depend on Azure Trusted Signing configuration in GitHub Actions.

The first public code push should happen before the first tagged release. In other words: the repository can go live before downloadable binaries do.

## Troubleshooting

- If embedded sign-in fails, open the recovery tools and try the browser fallback.
- If the app behaves differently in tests than it does locally, check whether `--user-data-dir` or one of the `KEEPS_*` flags is in play.
- If updates appear disabled while developing, that is expected.

## Reporting Bugs

If you open an issue, include:

- the app version
- your Windows version
- whether you used the installer or the ZIP build
- whether the problem only happens inside the embedded window or also in a normal browser
- a diagnostics bundle if the problem looks wrapper-related

That is usually enough to make a report actionable instead of guesswork.

## License

MIT
