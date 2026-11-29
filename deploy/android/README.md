# Prowtege - Android APK (solo setup)

Prowtege on Android is the same Tauri 2 app as the desktop window: a real APK with its own WebView (not a PWA). Books stay on the phone (IndexedDB).

`node_modules` and `src-tauri/gen` are not in git — the packer creates them automatically.

## One-click build

Double-click `apk.bat` at the repo root (or `deploy/android/apk.bat`). The pack script finds JDK 17 and Android SDK paths, runs `npm install` if needed, adds the Android Rust target, then builds. Developer Mode is optional because a file-copy fallback exists.

## What you need (once)

| Tool | Notes |
| --- | --- |
| **Node.js 22+** | https://nodejs.org - required for Vite UI pack and Tauri CLI |
| **Rust** | Installed by `desktop-setup.bat`. Android target `aarch64-linux-android` is added automatically. |
| **JDK 17** | Microsoft OpenJDK 17 or Eclipse Temurin 17 (not Android Studio JBR / JDK 25). |
| **Android Studio** | Install SDK + NDK under `%LOCALAPPDATA%\Android\Sdk`. |

## Where the APK lands

| Path | Role |
| --- | --- |
| `builds/android/prowtege-v{ver}-arm64-release.apk` | Versioned sideload APK (preferred) |
| `builds/android/prowtege-arm64-release.apk` | Same bytes, unversioned name |

Previous APKs are moved to `builds/android/archive/` when updated.

## How the solo packer builds

1. `npm install` if `@tauri-apps/cli` is missing
2. Vite UI into `dist/`
3. `cargo build --release --target aarch64-linux-android --features custom-protocol` (NDK clang)
4. Copy `libprowtege_lib.so` into `jniLibs/arm64-v8a`
5. Sync `dist/` assets + Prowtege launcher icons into `gen/android`
6. `gradlew assembleArm64Release -x rustBuildArm64Release -x rustBuildUniversalRelease`
7. `zipalign` + `apksigner` (`debug.keystore` unless `PROWTEGE_KEYSTORE` is set)
