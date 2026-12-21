# Deploy Launchers

Prowtege builds offline packages for **Windows (Tauri 2 NSIS & MSI)**, **Android (release-signed ARM64 APK & Play Store AAB)**, and **Static Web**.

| Target              | One-click Launcher                                                                    | Output (`builds/`)                                                         |
| ------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **Windows**         | `build-windows.bat` (root) or `deploy\windows\build-windows.bat`                      | `builds/windows/Prowtege_{ver}_x64-setup.exe` & `.msi`                     |
| **Windows Dev**     | `deploy\windows\setup-desktop.bat` / `run-desktop.bat`                                | Installs Rust if needed / launches compiled desktop `.exe`                 |
| **Android**         | `build-android.bat` (root) or `deploy\android\build-apk.bat`                          | `builds/android/prowtege-v{ver}-arm64-release.apk` & `.aab`                |
| **Android Signing** | `deploy\android\setup-signing.bat`                                                    | Generates permanent release keystore in `%USERPROFILE%\.prowtege-signing\` |
| **Static Web**      | `preview-web.bat` (1-click auto-build + browser launch) or `deploy\web\build-web.bat` | `builds/web/` (offline SPA with `serve.mjs`)                               |
