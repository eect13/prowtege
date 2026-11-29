# Deploy packs

Prowtege is a **Tauri 2 desktop app** (plus Android APK and static web build).

A fresh unzip is enough — double-click the launcher at the repo root. `node_modules` is not in git; the scripts run `npm install`.

| Pack | One-click | Output |
| --- | --- | --- |
| **Windows (priority)** | `deploy.bat` at the repo root | **NSIS setup** and **MSI** in `builds/windows/`. Install that on this PC or another. WebView2 is bundled. `desktop-setup.bat` installs Rust once and opens the app. |
| **Android** | `apk.bat` or `deploy/android/apk.bat` | Real **Tauri APK** (not a PWA). Needs JDK 17 + Android Studio SDK + NDK. Output in `builds/android/`. |
| **Web** | `deploy/web/build.bat` then `serve.bat` | `builds/web/index.html` + one HTML file per route + `builds/web/assets/`. |

Root `deploy.bat` builds the Windows installers. `run.bat` launches the compiled desktop app after a local release build.
