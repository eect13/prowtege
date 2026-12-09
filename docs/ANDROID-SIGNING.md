# Android Release Signing & Play Store AAB Guide

Prowtege signs Android release builds (`.apk` and Google Play `.aab`) using a permanent 2048-bit RSA PKCS12 keystore stored **outside git** at:

```text
%USERPROFILE%\.prowtege-signing\
├── prowtege-release.keystore
├── signing.json
└── README-BACKUP-THIS-KEYSTORE.txt
```

## 1. One-Time Setup

Run `deploy\android\setup-signing.bat` (or `node scripts/setup-android-signing.mjs`).

- If the keystore does not exist yet, it generates a 27-year (`10,000`-day) PKCS12 keystore with a cryptographically random password, restricts file permissions to your Windows user account, and prints the SHA-256 certificate fingerprint.
- If it already exists, it verifies and prints the fingerprint without overwriting anything.
- **Back up `%USERPROFILE%\.prowtege-signing\`** to an encrypted USB drive or password manager immediately. Never commit keystores or passwords to git.

## 2. Building Signed APK & Play Store AAB

Run `build-android.bat` (or `node scripts/pack-android.mjs`).

`pack-android.mjs` automatically loads `%USERPROFILE%\.prowtege-signing\signing.json` (or `PROWTEGE_KEYSTORE` / `PROWTEGE_KEYSTORE_PASS` / `PROWTEGE_KEY_ALIAS` / `PROWTEGE_KEY_PASS` env vars for CI) and produces:

- `builds/android/prowtege-v<version>-arm64-release.apk` — zipaligned & `apksigner`-signed APK (verified via `apksigner verify`)
- `builds/android/prowtege-v<version>-release.aab` — `jarsigner`-signed Android App Bundle ready for Google Play Console (verified via `jarsigner -verify`)

To fail the build if a release keystore is missing (recommended in CI), set `PROWTEGE_REQUIRE_RELEASE_SIGN=1`.

## 3. Upgrading from an Older Debug-Signed APK (`v5.8.9` or earlier)

Android does not allow installing a release-signed APK directly over an older debug-signed APK:

1. In your current Prowtege Android app, go to **Options → Backup, close & DB → Export company JSON** and save a backup.
2. Uninstall the old debug-signed Prowtege app.
3. Install `prowtege-v5.9.0-arm64-release.apk` and import your JSON backup.
4. Every future release-signed update (`v5.9.1+`, `v6.0.0+`) will now install smoothly in-place without uninstalling.
