# Windows Build & Run

Double-click `build-windows.bat` at the repo root (or `deploy\windows\build-windows.bat`) to build the offline NSIS setup (`.exe`) and MSI (`.msi`) installers into `builds\windows\`.

| Launcher                           | What it does                                                              |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `build-windows.bat` (repo root)    | `npm install` + Vite UI bundle + Rust release build + NSIS/MSI installers |
| `deploy\windows\setup-desktop.bat` | Installs Rust if needed and runs `tauri dev`                              |
| `deploy\windows\run-desktop.bat`   | Launches the compiled `src-tauri\target\release\prowtege.exe`             |
