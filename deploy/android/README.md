# Android APK & Play Store AAB

Double-click `build-android.bat` at the repo root (or `deploy\android\build-apk.bat`) to build a **release-signed ARM64 APK** and **Google Play App Bundle (`.aab`)** into `builds\android\`.

## Permanent Release Signing

Run `deploy\android\setup-signing.bat` (or `node scripts/setup-android-signing.mjs`) once to generate a permanent release keystore outside git:

- Keystore path: `%USERPROFILE%\.prowtege-signing\prowtege-release.keystore`
- Config file: `%USERPROFILE%\.prowtege-signing\signing.json`

`scripts/pack-android.mjs` automatically loads `%USERPROFILE%\.prowtege-signing\signing.json` (or `PROWTEGE_KEYSTORE` / `PROWTEGE_KEYSTORE_PASS` / `PROWTEGE_KEY_ALIAS` / `PROWTEGE_KEY_PASS` env vars) and signs both the `.apk` (via `apksigner`) and `.aab` (via `jarsigner`).

> **Upgrading from an older debug-signed APK:** Export a JSON backup in **Options → Backup**, uninstall the old debug-signed app once, install the release-signed APK, and restore your backup. Every future release-signed update installs in-place seamlessly.

See `docs/ANDROID-SIGNING.md` for full backup & Play Store upload instructions.
